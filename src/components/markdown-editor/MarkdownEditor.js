import { MarkdownSourceStep, createMarkdownSourceHistoryPlugin } from './MarkdownSourceHistory.js';
import { Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { createConfiguredLowlight } from '../../utils/highlightConfig.js';
import { isSpreadsheetFilePath } from '../../utils/fileTypeUtils.js';
import { createMarkdownParser, createMarkdownSerializer } from '../../modules/markdownPipeline.js';
import { CodeCopyManager } from '../../features/codeCopy.js';
import { InlineCompletionManager } from '../../features/inlineCompletion/InlineCompletionManager.js';
import { AiWritingEntryManager } from '../../features/aiWriting/AiWritingEntryManager.js';
import { acquireTranslationEditLock, isTranslationEditLocked, observeTranslationEditLock } from '../../features/aiWriting/TranslationEditLock.js';
import { SelectionRewriteManager } from '../../features/aiWriting/SelectionRewriteManager.js';
import { DocumentBeautifyManager } from '../../features/aiWriting/DocumentBeautifyManager.js';
import { SearchBoxManager } from '../../features/searchBox.js';
import { ClipboardEnhancer, sanitizePastedHtml } from '../../features/clipboardEnhancer.js';
import { renderMermaidIn } from '../../utils/mermaidRenderer.js';
import { ImageModal } from '../ImageModal.js';
import { listen } from '@tauri-apps/api/event';
import { addClickHandler } from '../../utils/PointerHelper.js';
import { extractFrontmatter, preprocessMarkdown } from './MarkdownPreprocessor.js';
import { createEditorExtensions } from './editorExtensions.js';
import { ContentLoader } from './ContentLoader.js';
import { TrailingParagraphManager } from './TrailingParagraphManager.js';
import { handleBlockDeletion } from './blockEditing.js';
import { FocusManager } from './FocusManager.js';
import { TableBubbleToolbar } from './TableBubbleToolbar.js';
import { AiStreamManager } from './AiStreamManager.js';
import { TabStateManager } from './TabStateManager.js';
import { SourceScrollManager } from './SourceScrollManager.js';
import { LinkHandler } from './LinkHandler.js';
import { ImagePasteHandler } from './ImagePasteHandler.js';
import { SaveManager } from './SaveManager.js';
import { SourcePreservingMarkdownSerializer } from './SourcePreservingMarkdownSerializer.js';
import { MarkdownWritingModeController } from '../../modules/writing-modes/MarkdownWritingModeController.js';
import {
    buildDocumentTranslationTransaction,
    buildTranslationBlock,
    isWholeTranslationSourceBlock,
    resolveTranslationInsertionPosition,
    writeTranslationBlock,
} from '../../features/aiWriting/TranslationInsertion.js';

let markdownEditorInstanceSequence = 0;

function extractCsvFromDoc(doc) {
    if (!doc) return null;
    let csv = null;
    doc.forEach(node => {
        if (node.type.name === 'csvBlock') {
            csv = node.attrs.csv ?? '';
        }
    });
    return csv;
}

function ensureMarkdownContentElement(viewElement) {
    if (!viewElement) throw new Error('[MarkdownEditor] 缺少有效的 view 容器');
    let container = viewElement.querySelector('.markdown-content');
    if (!container) {
        container = document.createElement('div');
        container.className = 'markdown-content';
        viewElement.appendChild(container);
    }
    let host = container.querySelector('[data-markdown-editor-host]');
    if (!host) {
        host = document.createElement('div');
        host.setAttribute('data-markdown-editor-host', 'true');
        container.appendChild(host);
    }
    return host;
}

export class MarkdownEditor {
    constructor(element, callbacks = {}, options = {}) {
        this.viewElement = element;
        this.element = ensureMarkdownContentElement(element);
        this.callbacks = callbacks;
        this.editor = null;
        this.suppressUpdateEvent = false;

        // 子模块（init 中初始化）
        this.contentLoader = null;
        this.focusManager = null;
        this.trailingParagraphManager = null;
        this.saveManager = null;
        this.codeCopyManager = null;
        this.inlineCompletionManager = null;
        this.aiWritingEntryManager = null;
        this.selectionRewriteManager = null;
        this.documentBeautifyManager = null;
        this.searchBoxManager = null;
        this.clipboardEnhancer = null;
        this.imageModal = null;
        this.tableToolbar = null;
        this.aiStreamManager = null;
        this.tabStateManager = null;
        this.sourceScrollManager = null;
        this.linkHandler = null;
        this.imagePasteHandler = null;
        this.writingModeController = null;

        this._pendingMermaidRender = null;
        this._mermaidRenderFrame = null;
        this._plainPasteUnlisten = null;
        this._lowlight = createConfiguredLowlight();
        this._currentDocument = null;
        this._docUnsub = null;
        this._translationLockUnsub = null;
        this._documentChangeSource = options.documentChangeSource
            || `markdown-editor:${++markdownEditorInstanceSequence}`;
        this._documentSessions = options?.documentSessions ?? null;
        this._autoSaveDelayMs = options.autoSaveDelayMs;
        this._getDocumentFilePath = typeof options?.getCurrentFile === 'function'
            ? options.getCurrentFile
            : null;

        this.init();
    }

    // ─── 初始化 ────────────────────────────────────────────────────────────────

    init() {
        // 延迟引用：parser 在 Editor 创建后才能实例化（依赖 schema），
        // 但 clipboardTextParser 需要在 editorProps 中提前声明，所以用闭包桥接。
        let mdParser = null;

        this.editor = new Editor({
            element: this.element,
            extensions: createEditorExtensions(this._lowlight),
            content: '',
            editable: false,
            autofocus: false,
            parseOptions: { preserveWhitespace: 'full' },
            editorProps: {
                attributes: { class: 'tiptap-editor', 'data-markdown-editor-host': 'true' },
                handleKeyDown: (view, event) => handleBlockDeletion(view, event, this.editor),
                // 外部富文本先清除字体、字号、颜色和行距等展示属性，再交给
                // ProseMirror 解析其标题、列表、链接、强调等语义结构。
                transformPastedHTML: html => sanitizePastedHtml(html),
                clipboardTextParser: (text, context, plain) => {
                    if (plain || !mdParser) return null;
                    let bodyText = text;
                    // 仅当粘贴到空文档开头、且当前无 frontmatter 时剥离粘贴文本的 frontmatter，
                    // 避免被解析成 hr / setext heading；其他场景按普通 markdown 渲染。
                    const editor = this.editor;
                    const docSize = editor?.state?.doc?.content?.size ?? 0;
                    const pastePos = context?.pos ?? -1;
                    const isAtDocStart = pastePos >= 0 && pastePos <= 1 && docSize <= 2;
                    const hasExistingFrontmatter = !!this.contentLoader?._frontmatterRaw;
                    if (isAtDocStart && !hasExistingFrontmatter) {
                        const { body, raw } = extractFrontmatter(text);
                        if (raw && this.contentLoader) {
                            this.contentLoader._frontmatterRaw = raw;
                            bodyText = body;
                        }
                    }
                    const doc = mdParser.parse(bodyText);
                    return doc?.content ?? null;
                },
            },
            onCreate: () => this.codeCopyManager?.scheduleCodeBlockCopyUpdate(),
            // 只修改不可见源码（如 frontmatter）时，TipTap 不派发 onUpdate；undo/redo 仍须同步模型。
            onTransaction: ({ transaction }) => {
                if (this.suppressUpdateEvent || !transaction.before.eq(transaction.doc)
                    || !transaction.steps.some(step => step instanceof MarkdownSourceStep)) return;
                this.contentLoader.contentChanged = true;
                this._currentDocument?.applyEditorChange?.(this.getMarkdown(), { source: this._documentChangeSource });
                this.callbacks.onContentChange?.();
                this.saveManager?.scheduleAutoSave();
            },
            onUpdate: ({ transaction }) => {
                if (this.suppressUpdateEvent) return;
                // 明确声明不进历史的 transaction（TrailingParagraph / IME \u200B / 图片异步解析等内部变更）
                // 不应污染 undo 历史，否则会错误重置合并窗口
                if (transaction?.getMeta?.('addToHistory') === false) return;
                this.contentLoader.contentChanged = true;
                this._currentDocument?.applyEditorChange?.(this.contentLoader.getMarkdown(), {
                    source: this._documentChangeSource,
                });
                this.callbacks.onContentChange?.();
                this.searchBoxManager?.handleContentMutated('markdown');
                this.saveManager?.scheduleAutoSave();
                this.trailingParagraphManager?.schedule();
            },
        });

        this.writingModeController = new MarkdownWritingModeController({
            getEditor: () => this.editor,
            getViewElement: () => this.viewElement,
            getScrollContainer: () => this.getScrollContainer(),
            isLoading: () => this.isLoading(),
        });

        this.editor.registerPlugin(createMarkdownSourceHistoryPlugin());
        const markdownParser = createMarkdownParser(this.editor.schema);
        mdParser = markdownParser;
        const markdownSerializer = createMarkdownSerializer(this.editor.schema);
        this.sourcePreservingSerializer = new SourcePreservingMarkdownSerializer({ markdownSerializer });

        // ── Feature managers ──
        this.codeCopyManager = new CodeCopyManager(this.element);
        this.inlineCompletionManager = new InlineCompletionManager({
            editor: this.editor,
            getMarkdown: () => this.contentLoader?.getMarkdown?.() || '',
            markdownSerializer,
            insertInlineAtCursor: (markdown) => this.insertInlineAIContent(markdown),
            insertMarkdownAtCursor: (markdown) => this.insertAIContent(markdown),
        });
        this.selectionRewriteManager = new SelectionRewriteManager({
            editor: this.editor,
            viewElement: this.viewElement,
            getMarkdown: () => this.contentLoader?.getMarkdown?.() || '',
            getSelectedMarkdown: () => this.getSelectedMarkdown(),
            getRangeMarkdown: (from, to) => this.getRangeMarkdown(from, to),
            replaceRangeWithMarkdown: (from, to, markdown) => this.replaceRangeWithMarkdown(from, to, markdown),
            insertTranslationAfterRange: (from, to, translation, targetLanguage) =>
                this.insertTranslationAfterRange(from, to, translation, targetLanguage),
            insertDocumentTranslations: entries => this.insertDocumentTranslations(entries),
            serializeMarkdown: doc => markdownSerializer.serialize(doc),
            canTranslateDocument: () => this.viewElement.classList.contains('is-active') && !this.isLoading(),
            isDocumentLocked: () => isTranslationEditLocked(this._currentDocument),
            acquireDocumentLock: () => acquireTranslationEditLock(this._currentDocument),
            onInspiration: range => this.aiWritingEntryManager?.openInspiration({ range }),
        });
        this.selectionRewriteManager.setup();
        this.aiWritingEntryManager = new AiWritingEntryManager({
            editor: this.editor,
            getMarkdown: () => this.contentLoader?.getMarkdown?.() || '',
            getSelectedMarkdown: () => this.getSelectedMarkdown(),
            getRangeMarkdown: (from, to) => this.getRangeMarkdown(from, to),
            markdownSerializer,
            inlineCompletionManager: this.inlineCompletionManager,
            insertTextAtCursor: (text) => this.insertTextAtCursor(text),
            insertMarkdownAtCursor: (markdown) => this.insertAIContent(markdown),
            insertMarkdownAtPosition: (markdown, position) => this.replaceRangeWithMarkdown(position, position, markdown),
        });
        // AI 入口统一放到 toolbar；这里只保留 Ideas 结果面板，不再监听光标显示左侧图标。
        this.aiWritingEntryManager.setup({ cursorEntry: false });
        this.documentBeautifyManager = new DocumentBeautifyManager({
            markdownEditor: this,
            getMarkdown: () => this.contentLoader?.getMarkdown?.() || '',
            replaceDocumentWithMarkdown: markdown => this.replaceDocumentWithMarkdown(markdown),
        });
        this.searchBoxManager = new SearchBoxManager(
            this.editor,
            null,
            this.viewElement.closest('.document-pane'),
        );
        this.clipboardEnhancer = new ClipboardEnhancer(this.element);
        this.imageModal = new ImageModal();
        this.tableToolbar = new TableBubbleToolbar(this.editor, this.viewElement);
        this.tableToolbar.setup();

        this.tabStateManager = new TabStateManager({
            getEditor: () => this.editor,
            getScrollContainer: () => this.getScrollContainer(),
            getCurrentMarkdown: () => this.contentLoader.getMarkdown(),
            getOriginalMarkdown: () => this.contentLoader.originalMarkdown,
            getContentChanged: () => this.contentLoader.contentChanged,
            setOriginalMarkdown: (v) => { this.contentLoader.originalMarkdown = v; },
            setContentChanged: (v) => { this.contentLoader.contentChanged = v; },
            getSourcePreservationState: () => this.contentLoader?.getSourcePreservationState?.() ?? null,
            setSourcePreservationState: state => this.contentLoader?.restoreSourcePreservationState?.(state),
        });

        this.sourceScrollManager = new SourceScrollManager(
            () => this.editor,
            () => this.getScrollContainer(),
        );

        // ── Focused sub-systems ──
        this.trailingParagraphManager = new TrailingParagraphManager({
            getEditor: () => this.editor,
            isUpdateSuppressed: () => this.suppressUpdateEvent,
            setUpdateSuppressed: (v) => { this.suppressUpdateEvent = v; },
        });

        this.focusManager = new FocusManager({
            getEditor: () => this.editor,
            getViewElement: () => this.viewElement,
            getCurrentFile: () => this.contentLoader.loadedFilePath,
            onEmptyAreaClick: (isEmpty) => {
                if (isEmpty) this.trailingParagraphManager.ensure();
                const docSize = Math.max(0, this.editor.state?.doc?.content?.size ?? 0);
                const clamp = (v) => Math.max(0, Math.min(v, docSize));
                this.focusManager.scheduleEditorFocus({
                    position: 'start',
                    selection: isEmpty ? { from: clamp(1), to: clamp(1) } : null,
                });
            },
        });
        this.focusManager.setup();

        this.contentLoader = new ContentLoader({
            getEditor: () => this.editor,
            markdownParser,
            markdownSerializer,
            sourcePreservingSerializer: this.sourcePreservingSerializer,
            isUpdateSuppressed: () => this.suppressUpdateEvent,
            setUpdateSuppressed: (v) => { this.suppressUpdateEvent = v; },
            getTabStateManager: () => this.tabStateManager,
            getSearchBoxManager: () => this.searchBoxManager,
            getCodeCopyManager: () => this.codeCopyManager,
            getTrailingParagraphManager: () => this.trailingParagraphManager,
            getScrollContainer: () => this.getScrollContainer(),
            getSaveManager: () => this.saveManager,
            getFocusManager: () => this.focusManager,
            documentSessions: this._documentSessions,
            onContentChange: () => this.callbacks.onContentChange?.(),
            onAfterLoad: () => {
                this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
                this.scheduleMermaidRender();
            },
            applyDocumentMeta: (meta) => this._applyDocumentMeta(meta),
        });

        this.saveManager = new SaveManager({
            getMarkdown: () => {
                const currentFile = this.getDocumentFilePath() ?? this.contentLoader.loadedFilePath ?? '';
                if (isSpreadsheetFilePath(currentFile)) {
                    return extractCsvFromDoc(this.editor?.state?.doc) ?? '';
                }
                return this.contentLoader.getMarkdown();
            },
            getCurrentFile: () => this.getDocumentFilePath() === this.currentFile ? this.currentFile : null,
            getDocument: () => this._currentDocument,
            getCurrentSessionId: () => this.contentLoader.currentSessionId,
            isSessionActive: (id) => this.contentLoader._isSessionActive(id),
            isLoadingFile: () => this.contentLoader.isLoadingFile,
            isContentChanged: () => this.contentLoader.contentChanged,
            setContentChanged: (v) => { this.contentLoader.contentChanged = v; },
            getOriginalMarkdown: () => this.contentLoader.originalMarkdown,
            setOriginalMarkdown: (v) => { this.contentLoader.originalMarkdown = v; },
            documentSessions: this._documentSessions,
            callbacks: this.callbacks,
            autoSaveDelayMs: this._autoSaveDelayMs,
        });

        this.aiStreamManager = new AiStreamManager({
            getEditor: () => this.editor,
            getMarkdownParser: () => markdownParser,
            preprocessMarkdown: (content) => preprocessMarkdown(content),
            onStreamFinalized: () => {
                this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
                this.scheduleMermaidRender();
            },
        });

        // ── Event handlers ──
        this.linkHandler = new LinkHandler(this.element, {
            getViewElement: () => this.viewElement,
            getCurrentFile: () => this.contentLoader.loadedFilePath,
            getPaneId: () => this.viewElement?.closest?.('.document-pane')?.dataset?.paneId ?? null,
        });
        this.linkHandler.setup();

        this.setupImageClickHandler();


        this.imagePasteHandler = new ImagePasteHandler(
            () => this.editor,
            () => this.contentLoader.loadedFilePath
        );
        this.imagePasteHandler.setup();

        this._setupPlainPasteListener();
        this._setupMouseDownEnableHandler();
    }

    _setupPlainPasteListener() {
        if (typeof listen !== 'function' || typeof window === 'undefined' || !window.__TAURI__) return;
        listen('plain-paste', (event) => {
            const payload = event?.payload;
            const text = typeof payload === 'string' ? payload : (payload?.text ?? '');
            if (!text || !this.editor?.isEditable) return;
            if (typeof this.editor.isFocused === 'function' && !this.editor.isFocused()) return;
            this.insertTextAtCursor(text);
        }).then(unlisten => {
            this._plainPasteUnlisten = unlisten;
        }).catch(error => {
            console.warn('[MarkdownEditor] 无法监听 plain-paste 事件', error);
        });
    }

    _setupMouseDownEnableHandler() {
        const editorDom = this.editor.view?.dom;
        if (!editorDom) return;
        editorDom.addEventListener('mousedown', () => {
            if (!this.contentLoader.loadedFilePath || this.editor.isEditable || this.isTranslationEditLocked()) return;
            this.suppressUpdateEvent = true;
            this.editor.setEditable(true);
            this.suppressUpdateEvent = false;
        }, true);
    }

    _applyDocumentMeta(meta) {
        const container = this.element?.parentElement;
        if (!container) return;
        const PROPS = [
            ['font-size',       '--editor-font-size',       v => `${parseFloat(v)}px`],
            ['line-height',     '--editor-line-height',     v => v],
            ['letter-spacing',  '--editor-letter-spacing',  v => v],
        ];
        for (const [key, cssVar, transform] of PROPS) {
            const val = meta[key];
            if (val !== undefined && val !== '') {
                container.style.setProperty(cssVar, transform(val));
            } else {
                container.style.removeProperty(cssVar);
            }
        }
    }

    setupImageClickHandler() {
        this._imageClickCleanup = addClickHandler(this.element, (e) => {
            const img = e.target.closest('img');
            const src = img?.getAttribute('src');
            if (src) {
                const hints = img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : {};
                this.imageModal?.show(src, img.getAttribute('alt') || '', hints);
            }
        }, {
            shouldHandle: (e) => e.target.closest('img') !== null,
            preventDefault: false,
        });
    }

    // ─── 公开 API ──────────────────────────────────────────────────────────────

    // 内容加载
    /** 开始加载前清除上一文档尚未执行的打字机滚动和 AI 写回。 */
    prepareForDocument(session, filePath, tabId) {
        if (this._currentDocument && this._currentDocument.uri !== filePath) this.detachDocument();
        this.writingModeController?.cancelCursorCentering();
        this.selectionRewriteManager?.cancel({ discardDocumentProgress: true });
        return this.contentLoader.prepareForDocument(session, filePath, tabId);
    }
    loadFile(...args)                            {
        this.viewElement.classList.remove('csv-table-mode');
        return this.contentLoader.loadFile(...args);
    }

    /**
     * 统一视图入口:基于 DocumentModel 绑定当前编辑器。
     * 内部仍复用 prepareForDocument + loadFile,只是把 filePath/content/dirty 基线
     * 集中从 doc 读取,顺带订阅 reload/rename 事件。
     */
    async attachDocument(doc, options = {}) {
        if (!doc) return false;
        const {
            session = null,
            tabId = null,
            autoFocus = true,
            onReady = null,
            discardViewState = false,
        } = options;
        const filePath = doc.uri;
        const content = doc.getContent();

        this.prepareForDocument(session, filePath, tabId);
        // 从源码模式返回时，CodeMirror 文本才是唯一可信输入。prepareForDocument
        // 会先保存隐藏的旧 TipTap 状态，因此必须在其后清除，避免 restore 把用户
        // 已删除的 list/bold/italic 等 Markdown 结构重新带回编辑器。
        if (discardViewState && tabId) {
            this.tabStateManager?.forget(tabId);
        }
        const result = await this.loadFile(session, filePath, content, { autoFocus, tabId, onReady });
        if (this.currentFile !== filePath || (session && !this.contentLoader._isSessionActive(session.id))) return false;

        // 跨 tab 保留的 dirty:恢复编辑器侧 originalMarkdown 基线，并同步到 DM
        if (doc.dirty && this.contentLoader) {
            const origFromDoc = doc.getOriginalContent();
            if (typeof origFromDoc === 'string') {
                this.contentLoader.originalMarkdown = origFromDoc;
            }
            this.contentLoader.contentChanged = true;
            this.callbacks.onContentChange?.();
        }

        this._bindDocument(doc);
        return result;
    }

    detachDocument() {
        this.selectionRewriteManager?.cancel({ discardDocumentProgress: true });
        this._docUnsub?.();
        this._translationLockUnsub?.();
        this._docUnsub = null;
        this._translationLockUnsub = null;
        this._currentDocument = null;
    }

    _bindDocument(doc) {
        this._docUnsub?.();
        this._translationLockUnsub?.();
        this._currentDocument = doc;
        this._docUnsub = doc.subscribe((event) => this._handleDocumentEvent(event));
        const refreshEditability = () => {
            const view = this.editor?.view;
            if (view && !view.isDestroyed) view.updateState(view.state);
        };
        this._translationLockUnsub = observeTranslationEditLock(doc, refreshEditability);
        refreshEditability();
    }

    /** Checks both the local translation job and a lock held by another pane. */
    isTranslationEditLocked() {
        return Boolean(this.selectionRewriteManager?.isDocumentTranslationRunning || isTranslationEditLocked(this._currentDocument));
    }

    _handleDocumentEvent(event) {
        if (!event || !this._currentDocument) return;
        if (event.type === 'content' && event.source !== this._documentChangeSource) {
            void this._applyDocumentContentFromModel(event.revision, false);
        } else if (event.type === 'reload') {
            if (this.selectionRewriteManager?.isDocumentTranslationRunning) {
                this.selectionRewriteManager.cancel({ discardDocumentProgress: true });
            }
            void this._applyDocumentContentFromModel(event.revision, true);
        } else if (event.type === 'dirty') {
            this.contentLoader.contentChanged = Boolean(event.dirty);
        } else if (event.type === 'saved') {
            this.contentLoader.originalMarkdown = this._currentDocument.getOriginalContent();
            this.contentLoader.contentChanged = Boolean(event.pendingChanges);
        } else if (event.type === 'rename') {
            this.renameDocumentPath(event.oldUri, event.newUri);
        }
    }

    /**
     * 将共享 DocumentModel 的最新内容应用到当前 TipTap 视图。
     * 同步事务不进入本地历史，也不会再次回写模型；revision 守卫防止异步收尾覆盖较新状态。
     * @param {number} revision - 触发同步的模型版本。
     * @param {boolean} resetHistory - 是否按磁盘重载语义重置选区。
     * @returns {Promise<boolean>} 是否完成同步。
     */
    async _applyDocumentContentFromModel(revision, resetHistory) {
        const doc = this._currentDocument;
        const nextContent = doc?.getContent?.();
        if (!doc || typeof nextContent !== 'string' || !this.contentLoader) {
            return false;
        }

        const applied = await this.contentLoader.setContent(nextContent, false, { resetHistory });
        if (!applied || this._currentDocument !== doc) {
            return false;
        }
        if (Number.isFinite(revision) && doc.getRevision?.() !== revision) {
            return this._applyDocumentContentFromModel(doc.getRevision(), resetHistory);
        }
        this.contentLoader.originalMarkdown = doc.getOriginalContent();
        this.contentLoader.contentChanged = doc.dirty;
        return true;
    }
    setContent(markdown, focus, opts)           {
        return this.contentLoader.setContent(markdown, focus, opts);
    }
    /** 把 AI 提案作为单次正文编辑应用，保留保存基线和原生撤销历史。 */
    applyMarkdownChange(content, expectedContent) {
        if (this.isLoading() || this.isTranslationEditLocked() || this.getMarkdown() !== expectedContent) return false;
        if (!this.contentLoader.applyMarkdownChange(content)) return false;
        this._currentDocument?.applyEditorChange?.(this.getMarkdown(), { source: this._documentChangeSource });
        this.callbacks.onContentChange?.();
        this.searchBoxManager?.handleContentMutated('markdown');
        this.saveManager?.scheduleAutoSave();
        return true;
    }
    getMarkdown()                               { return this.contentLoader.getMarkdown(); }
    /** 是否正在加载中（任何阶段没收尾），saveCache 等读取路径用它过滤 in-flight 状态 */
    isLoading()                                 { return !!this.contentLoader?.isLoadingFile; }

    // 保存
    save(options)                               { return this.saveManager?.save(options) ?? Promise.resolve(false); }
    /** 返回保存模块捕获的错误，供命令层显示失败原因。 */
    getLastSaveError()                          { return this.saveManager?.lastSaveError ?? null; }
    /** 按文件判断，避免上一份文稿的权限错误阻止当前文稿自动保存。 */
    hasPermissionSaveFailure(path)              { return this.saveManager?.lastPermissionFailurePath === path; }
    hasUnsavedChanges()                         {
        return this._currentDocument?.dirty ?? Boolean(this.contentLoader.contentChanged);
    }
    markSaved()                                 {
        this._currentDocument?.markSaved?.();
        if (this.contentLoader) this.contentLoader.contentChanged = false;
    }
    get currentFile()                           { return this.contentLoader?.loadedFilePath ?? null; }
    renameDocumentPath(oldPath, newPath)        { return this.contentLoader?.renameLoadedFilePath?.(oldPath, newPath); }

    // CSV 文件直接编辑模式：加载 CSV 内容为单个 csvBlock 节点
    async loadCsvFile(session, filePath, csvContent, options = {}) {
        const { autoFocus = false } = options;

        this.viewElement.classList.add('csv-table-mode');
        this.contentLoader.loadedFilePath = filePath;
        this.contentLoader.currentSessionId = session?.id ?? null;
        this.contentLoader.isLoadingFile = true;

        this.suppressUpdateEvent = true;
        this.editor.commands.setContent({
            type: 'doc',
            content: [{ type: 'csvBlock', attrs: { csv: csvContent } }],
        });
        this.editor.setEditable(true);
        this.suppressUpdateEvent = false;

        this.contentLoader.originalMarkdown = csvContent;
        this.contentLoader.contentChanged = false;
        this.contentLoader.isLoadingFile = false;

        if (autoFocus) {
            this.editor.commands.focus();
        }
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
    }

    getDocumentFilePath() {
        return this._getDocumentFilePath?.() ?? this.contentLoader?.loadedFilePath ?? null;
    }

    // 导出当前编辑器正文的渲染 HTML，过滤 ghost text / AI 菜单等编辑辅助 UI。
    getRenderedHtml() {
        const contentRoot = this.editor?.view?.dom
            || this.element?.querySelector?.('.tiptap-editor, [contenteditable="true"]')
            || this.element;
        if (!contentRoot) return '';

        const clone = contentRoot.cloneNode(true);
        clone.querySelectorAll([
            '[data-inline-completion-widget]',
            '[data-selection-rewrite-widget]',
            '.ai-writing-cursor-hint',
            '.ai-writing-menu',
            '.ai-writing-inspiration-panel',
        ].join(', ')).forEach(node => node.remove());
        clone.querySelectorAll('.selection-rewrite-range').forEach(node => node.replaceWith(...node.childNodes));
        clone.removeAttribute('contenteditable');
        clone.querySelectorAll('[contenteditable]').forEach(node => node.removeAttribute('contenteditable'));
        return clone.innerHTML.trim();
    }

    // 焦点
    focus()                                     { this.editor?.commands?.focus?.(); }
    blur()                                      { this.editor?.commands?.blur?.() ?? this.editor?.view?.dom?.blur?.(); }

    // 编辑
    undo()                                      { return !this.isTranslationEditLocked() && (this.editor?.commands?.undo?.() ?? false); }
    redo()                                      { return !this.isTranslationEditLocked() && (this.editor?.commands?.redo?.() ?? false); }

    insertTextAtCursor(text) {
        if (!this.editor || !text) return;
        this.editor.commands.focus();
        const { state, view } = this.editor;
        const { from, to } = state.selection;
        view.dispatch(state.tr.insertText(text, from, to));
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
    }

    getSelectedMarkdown() {
        if (!this.editor) return '';
        const { state } = this.editor;
        if (!state || state.selection.empty) return '';
        const { from, to } = state.selection;
        return this.getRangeMarkdown(from, to);
    }

    /**
     * 序列化指定 ProseMirror 范围，供 Toolbar 冻结选区后复用。
     * @param {number} from - 起始位置。
     * @param {number} to - 结束位置。
     * @returns {string} Markdown 片段。
     */
    getRangeMarkdown(from, to) {
        if (!this.editor || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) return '';
        const { state } = this.editor;
        const serializer = this.contentLoader?.markdownSerializer;
        if (serializer) {
            try {
                const slice = state.doc.slice(from, to);
                const doc = state.schema.nodes.doc.create(null, slice.content);
                return serializer.serialize(doc).replace(/​/g, '').trim();
            } catch {
                // 选区跨越块边界序列化失败时，退回纯文本
            }
        }
        return state.doc.textBetween(from, to, '\n');
    }

    /**
     * 在当前文本块内插入 AI Markdown，不创建新的顶层段落。
     * 代码块保留模型原始文本；其他文本块解析行内 marks，并把意外多行收敛到当前行。
     * @param {string} markdown - AI 返回的行内 Markdown
     * @returns {void}
     */
    insertInlineAIContent(markdown) {
        if (!this.editor || typeof markdown !== 'string' || !markdown) return;
        const { state, view } = this.editor;
        const { from, to, $from } = state.selection;
        if ($from.parent.type?.name === 'codeBlock') {
            this.insertTextAtCursor(markdown);
            return;
        }

        const normalizedMarkdown = markdown.replace(/[ \t]*\n+[ \t]*/g, ' ');
        const coreMarkdown = normalizedMarkdown.trim();
        if (!coreMarkdown) return;
        const leadingWhitespace = normalizedMarkdown.match(/^[ \t]+/)?.[0] || '';
        const trailingWhitespace = normalizedMarkdown.match(/[ \t]+$/)?.[0] || '';
        const processed = preprocessMarkdown(coreMarkdown);
        const parsed = this.contentLoader.markdownParser?.parse(processed) ?? null;
        let inlineContent = parsed?.firstChild?.isTextblock ? parsed.firstChild.content : null;
        if (!inlineContent) {
            this.insertTextAtCursor(normalizedMarkdown);
            return;
        }
        if (leadingWhitespace) {
            inlineContent = Fragment.from(state.schema.text(leadingWhitespace)).append(inlineContent);
        }
        if (trailingWhitespace) {
            inlineContent = inlineContent.append(Fragment.from(state.schema.text(trailingWhitespace)));
        }

        const transaction = state.tr.replaceWith(from, to, inlineContent);
        transaction.setSelection(TextSelection.create(transaction.doc, from + inlineContent.size));
        view.dispatch(transaction);
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
    }

    // AI 内容插入
    insertAIContent(markdown) {
        if (!this.editor) return;
        const processed = preprocessMarkdown(typeof markdown === 'string' ? markdown : '');
        const parsed = this.contentLoader.markdownParser?.parse(processed) ?? null;
        const { state } = this.editor;
        const selection = state?.selection;
        const chain = this.editor.chain().focus();
        if (selection && !selection.empty) chain.deleteSelection();
        chain.insertContent(parsed ? parsed.content : markdown).run();
        if (selection && !selection.empty) {
            const docSize = this.editor.state.doc?.content?.size ?? 0;
            const insertSize = parsed?.content?.size ?? 0;
            const pos = Math.min(selection.from + insertSize, docSize);
            this.editor.commands.setTextSelection({ from: pos, to: pos });
        }
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
    }

    replaceSelectionWithAIContent(markdown) { this.insertAIContent(markdown); }

    showAiWriting() {
        this.aiWritingEntryManager?.openInspiration();
    }

    /** Runs the selection action with the language chosen in the translation menu. */
    runSelectionAiAction(mode, range = null, targetLanguage = null) {
        if (range) return this.selectionRewriteManager?.executeForSelectionRange(mode, range, targetLanguage) ?? false;
        return this.selectionRewriteManager?.executeForCurrentSelection(mode, targetLanguage) ?? false;
    }

    /**
     * 执行 toolbar 发出的统一 AI 写作动作。
     * @param {string} action - AI 动作名。
     * @param {{range?:object|null,anchor?:HTMLElement|null,targetLanguage?:string|null}} options - 点击时冻结的上下文。
     * @returns {boolean} 是否已接收动作。
     */
    runAiWritingAction(action, { range = null, anchor = null, targetLanguage = null } = {}) {
        if (!this.editor?.state || this.isTranslationEditLocked()) return false;
        if (action === 'continue') {
            const position = Number.isFinite(range?.to) ? range.to : this.editor.state.selection.from;
            this.editor.commands.setTextSelection({ from: position, to: position });
            void this.inlineCompletionManager?.request(this.editor.view);
            return true;
        }
        if (action === 'inspiration') {
            void this.aiWritingEntryManager?.openInspiration({ range, anchor });
            return true;
        }
        if (action === 'beautifyDocument') {
            void this.documentBeautifyManager?.execute();
            return true;
        }
        if (action === 'translate' && !range) {
            return this.selectionRewriteManager?.executeForDocument(targetLanguage) ?? false;
        }
        if (['polish', 'shorten', 'expand', 'translate'].includes(action)) {
            return this.runSelectionAiAction(action, range, targetLanguage);
        }
        return false;
    }

    /**
     * 把译文插到选区所属顶层块之后，保留原文和原始选区。
     * @param {number} from - 冻结选区起点。
     * @param {number} to - 冻结选区终点。
     * @param {string} translation - AI 返回的译文。
     * @param {string|null} targetLanguage - 目标语言代码。
     * @returns {{from:number,to:number}|null} 新译文块范围。
     */
    insertTranslationAfterRange(from, to, translation, targetLanguage = null) {
        const parser = this.contentLoader?.markdownParser;
        if (!this.editor?.state || !parser || typeof translation !== 'string') return null;
        const { state, view } = this.editor;
        const block = buildTranslationBlock(state, translation, markdown => parser.parse(markdown), targetLanguage);
        if (!block) return null;
        const position = resolveTranslationInsertionPosition(state.doc, to);
        const transaction = state.tr;
        const insertion = writeTranslationBlock(transaction, position, block, {
            replaceLanguage: isWholeTranslationSourceBlock(state.doc, from, to),
        });
        if (!insertion) return null;
        view.dispatch(transaction.scrollIntoView());
        view.focus();
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
        return insertion;
    }

    /** 一次写入已验证的整批译文，保持原段落顺序与编辑焦点。 */
    insertDocumentTranslations(entries) {
        const parser = this.contentLoader?.markdownParser;
        if (!this.editor?.state || !parser) return null;
        const result = buildDocumentTranslationTransaction(this.editor.state, entries, markdown => parser.parse(markdown));
        if (!result) return null;
        const { transaction, ...insertion } = result;
        this.editor.view.dispatch(transaction);
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
        return insertion;
    }

    replaceRangeWithMarkdown(from, to, markdown) {
        if (!this.editor || typeof markdown !== 'string') return null;
        const processed = preprocessMarkdown(markdown);
        const parsed = this.contentLoader.markdownParser?.parse(processed) ?? null;
        this.editor.chain().focus()
            .setTextSelection({ from, to })
            .deleteSelection()
            .insertContent(parsed ? parsed.content : markdown)
            .run();
        const insertedTo = this.editor.state.selection?.to ?? from;
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
        return { from, to: Math.max(from, insertedTo) };
    }

    /**
     * 以一次可撤销 transaction 替换整篇正文，保留 ContentLoader 管理的 frontmatter。
     * @param {string} markdown - 美化后的正文 Markdown。
     * @returns {boolean} 是否替换成功。
     */
    replaceDocumentWithMarkdown(markdown) {
        if (!this.editor || typeof markdown !== 'string') return false;
        const processed = preprocessMarkdown(markdown);
        const parsed = this.contentLoader.markdownParser?.parse(processed) ?? null;
        if (!parsed) return false;
        const { state, view } = this.editor;
        const transaction = state.tr.replaceWith(0, state.doc.content.size, parsed.content);
        transaction.setSelection(TextSelection.atStart(transaction.doc));
        view.dispatch(transaction.scrollIntoView());
        view.focus();
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
        return true;
    }

    insertAfterSelectionWithAIContent(markdown) {
        if (!this.editor) return;
        const withSep = '\n\n### 🤖 生成内容\n\n' + (markdown ?? '') + '\n\n---\n\n';
        const processed = preprocessMarkdown(withSep);
        const parsed = this.contentLoader.markdownParser?.parse(processed) ?? null;
        const { selection } = this.editor.state;
        const insertContent = parsed ? parsed.content : withSep;
        if (!selection || selection.empty) {
            this.editor.chain().focus().insertContent(insertContent).run();
        } else {
            this.editor.chain().focus()
                .setTextSelection(selection.to)
                .insertContent('<p></p>')
                .insertContent(insertContent)
                .run();
        }
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.scheduleMermaidRender();
    }

    // 搜索
    showSearch()                                { this.searchBoxManager?.showSearch(); }
    selectAllSearchMatches()                    { this.searchBoxManager?.selectAllMatches(); }
    setCodeEditor(codeEditor)                   { this.searchBoxManager?.setCodeEditor(codeEditor); }
    refreshSearch()                             { this.searchBoxManager?.refreshSearchOnDocumentChange(); }

    // AI 流
    beginAiStreamSession(id)                    { return this.aiStreamManager.beginSession(id); }
    appendAiStreamContent(id, delta)            { return this.aiStreamManager.appendContent(id, delta); }
    finalizeAiStreamSession(id, markdown)       { return this.aiStreamManager.finalizeSession(id, markdown); }
    abortAiStreamSession(id)                    { return this.aiStreamManager.abortSession(id); }
    hasAiStreamSession(id)                      { return this.aiStreamManager.hasSession(id); }

    // 标签页状态
    hasViewStateForTab(tabId)                   { return this.tabStateManager.has(tabId); }
    /** 离开编辑视图前清理临时 AI 状态，避免源码视图和译文同时修改文稿。 */
    saveViewStateForTab(tabId) {
        this.selectionRewriteManager?.cancel({ discardDocumentProgress: true });
        return this.tabStateManager.save(tabId);
    }
    restoreViewStateForTab(tabId, md)           { return this.tabStateManager.restore(tabId, md); }
    forgetViewStateForTab(tabId)                { return this.tabStateManager.forget(tabId); }
    renameViewStateForTab(oldId, newId)         { return this.tabStateManager.rename(oldId, newId); }
    getCurrentTabId()                           { return this.contentLoader.currentTabId; }
    trimStaleViewStates(maxAge)                 { return this.tabStateManager.trimStaleEditorStates(maxAge, this.getCurrentTabId()); }

    // 源码滚动同步
    getSelectionSourcepos()                     { return this.sourceScrollManager.getSelectionSourcepos(); }
    getCurrentSourceLine()                      { return this.sourceScrollManager.getCurrentSourceLine(); }
    getCurrentSourcePosition()                  { return this.sourceScrollManager.getCurrentSourcePosition(); }
    getVisibleCenterSourceLine()                { return this.sourceScrollManager.getVisibleCenterSourceLine(); }
    scrollToSourceLine(n)                       { return this.sourceScrollManager.scrollToSourceLine(n); }
    setSourcePositionOnly(l, c)                 { return this.sourceScrollManager.setSourcePositionOnly(l, c); }
    getCursorViewportRatio()                    { return this.sourceScrollManager.getCursorViewportRatio(); }
    setSourcePositionAtRatio(l, c, r)           { return this.sourceScrollManager.setSourcePositionAtRatio(l, c, r); }
    scrollToSourcePosition(l, c)                { return this.sourceScrollManager.scrollToSourcePosition(l, c); }
    highlightSourceMatch(l, c, text)            { return this.sourceScrollManager.highlightSourceMatch(l, c, text); }
    clearNavigationHighlight()                  { return this.sourceScrollManager.clearNavigationHighlight(); }
    scrollToSourceLineInCenter(n)               { return this.sourceScrollManager.scrollToSourceLineInCenter(n); }

    // ─── 渲染调度 ──────────────────────────────────────────────────────────────

    /** 合并图表渲染请求，旧批次完成后继续处理切换进来的新文档。 */
    scheduleMermaidRender() {
        if (!this.element || this._pendingMermaidRender || this._mermaidRenderFrame !== null) return;
        const run = () => {
            this._mermaidRenderFrame = null;
            this._pendingMermaidRender = renderMermaidIn(this.element)
                .catch(e => console.warn('[MarkdownEditor] Mermaid 渲染失败', e))
                .finally(() => {
                    this._pendingMermaidRender = null;
                    // 切换文件时旧批次可能仍在收尾，不能丢掉新文档的图表请求。
                    if (this.element?.isConnected && this.element.querySelector('.mermaid:not([data-processed="true"]):not([data-mermaid-deferred])')) {
                        this.scheduleMermaidRender();
                    }
                });
        };
        if (typeof requestAnimationFrame === 'function') {
            this._mermaidRenderFrame = requestAnimationFrame(run);
        } else {
            run();
        }
    }

    getScrollContainer() {
        const editorDom = this.editor?.view?.dom ?? null;
        const scrollContainer = this._findScrollableAncestor(editorDom);
        if (scrollContainer) return scrollContainer;
        if (this.editor?.view?.scrollDOM) return this.editor.view.scrollDOM;
        if (editorDom?.parentElement) return editorDom.parentElement;
        return this.element?.parentElement ?? this.element;
    }

    /**
     * 从编辑器 DOM 向上查找真实滚动容器。
     * TipTap 的 scrollDOM 在当前布局中是 overflow: visible 的内部节点，真正滚动发生在 view-pane。
     */
    _findScrollableAncestor(startElement) {
        let element = startElement;
        while (element && element !== document?.body && element !== document?.documentElement) {
            const style = typeof window !== 'undefined' && window.getComputedStyle
                ? window.getComputedStyle(element)
                : null;
            const overflowY = style?.overflowY ?? '';
            const canScroll = /(auto|scroll|overlay)/.test(overflowY);
            if (canScroll) {
                return element;
            }
            element = element.parentElement;
        }
        return null;
    }

    // ─── 生命周期 ──────────────────────────────────────────────────────────────

    clear() {
        this.detachDocument();
        this.contentLoader.reset();
        if (!this.editor) return;
        this.focusManager.forceBlur();
        this.suppressUpdateEvent = true;
        try {
            this.editor.commands.setContent('');
            this.editor.setEditable(false);
        } finally {
            this.suppressUpdateEvent = false;
        }
        this.codeCopyManager?.hideCodeCopyButton({ immediate: true });
        this.codeCopyManager?.scheduleCodeBlockCopyUpdate();
        this.callbacks.onContentChange?.();
        this.blur();
    }

    destroy() {
        this.detachDocument();
        this.writingModeController?.destroy();
        this.writingModeController = null;
        this.trailingParagraphManager?.destroy();
        this.trailingParagraphManager = null;

        this.focusManager?.destroy();
        this.focusManager = null;

        this.saveManager?.destroy();
        this.saveManager = null;

        this.codeCopyManager?.destroy();
        this.inlineCompletionManager?.destroy();
        this.inlineCompletionManager = null;
        this.aiWritingEntryManager?.destroy();
        this.aiWritingEntryManager = null;
        this.selectionRewriteManager?.destroy();
        this.selectionRewriteManager = null;
        this.documentBeautifyManager?.destroy();
        this.documentBeautifyManager = null;
        this.searchBoxManager?.destroy();
        this.clipboardEnhancer?.destroy();
        this.imageModal?.destroy();
        this.tableToolbar?.destroy();
        this.tableToolbar = null;
        this.aiStreamManager?.destroy();
        this.tabStateManager?.destroy();

        this.contentLoader?.releaseImages();
        this.contentLoader = null;

        this.linkHandler?.destroy();
        this.linkHandler = null;
        this._imageClickCleanup?.();
        this._imageClickCleanup = null;
        this.imagePasteHandler?.destroy();
        this.imagePasteHandler = null;

        if (typeof this._plainPasteUnlisten === 'function') {
            try { this._plainPasteUnlisten(); } catch (_) {}
            this._plainPasteUnlisten = null;
        }

        if (this._mermaidRenderFrame !== null) {
            cancelAnimationFrame(this._mermaidRenderFrame);
            this._mermaidRenderFrame = null;
        }

        this.editor?.destroy();
    }
}
