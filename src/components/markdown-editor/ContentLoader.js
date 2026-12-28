import { getEditorViewStateKey } from '../../core/documents/editorViewStateKey.js';
import { allowTranslationWrite } from '../../features/aiWriting/TranslationEditLock.js';
import { upgradeTranslationMarkdownSource } from '../../features/aiWriting/TranslationMarkdown.js';
import { closeHistory } from '@tiptap/pm/history';
import { createImageDisplayTransaction } from '../../modules/markdownImageDisplay.js';
import { MarkdownSourceStep, markdownSourceHistoryKey, createMarkdownSourceReplacement } from './MarkdownSourceHistory.js';
import { EditorState, Selection, TextSelection } from '@tiptap/pm/state';
import {
    createImageObjectUrl,
    drainImageObjectUrls,
    isExternalImageSrc,
    readBinaryFromFs,
    registerImageObjectUrl,
    releaseImageObjectUrls,
    resolveImagePath,
    revokeUrls,
} from '../../utils/imageResolver.js';
import { ensureMarkdownTrailingEmptyLine } from '../../utils/markdownFormatting.js';
import { extractFrontmatter, preprocessMarkdown } from './MarkdownPreprocessor.js';

/**
 * 创建安全的 ProseMirror selection。
 * 历史里保存的位置可能因为 Markdown 重新解析后落到非文本节点边界，失败时退回到最近合法位置。
 */
function createSafeTextSelection(doc, from, to) {
    try {
        return TextSelection.create(doc, from, to);
    } catch (_) {
        const safePos = Math.max(0, Math.min(Number.isFinite(from) ? from : 0, doc.content.size));
        return Selection.near(doc.resolve(safePos));
    }
}

/**
 * 归一化 ContentLoader.loadFile 的两种兼容调用签名。
 * `session` 可以为 null；此时仍必须把第二、三个参数解释为路径和正文。
 *
 * @param {object|string|null|undefined} sessionOrPath - 文档会话或直接文件路径
 * @param {string} maybeFilePath - 会话签名中的路径，或直接签名中的正文
 * @param {string} maybeContent - 会话签名中的正文
 * @returns {{session:object|null,filePath:string,content:string}}
 */
export function normalizeContentLoadArguments(sessionOrPath, maybeFilePath, maybeContent) {
    const usesSessionSignature = sessionOrPath == null || (
        typeof sessionOrPath === 'object' && 'id' in sessionOrPath
    );
    if (usesSessionSignature) {
        return {
            session: sessionOrPath ?? null,
            filePath: maybeFilePath,
            content: maybeContent,
        };
    }
    return {
        session: null,
        filePath: sessionOrPath,
        content: maybeFilePath,
    };
}

/**
 * 管理文档内容的加载、解析和序列化。
 *
 * 持有文档相关状态：
 *   loadedFilePath, originalMarkdown, contentChanged,
 *   currentSessionId, loadingSessionId, isLoadingFile, currentTabId
 *
 * 依赖注入（getters，避免初始化顺序问题）：
 *   getEditor()            — TipTap editor 实例
 *   markdownParser         — Markdown → ProseMirror doc
 *   markdownSerializer     — ProseMirror doc → Markdown
 *   sourcePreservingSerializer — 原始源码保留与局部序列化器
 *   isUpdateSuppressed()   — 当前是否抑制 update 事件
 *   setUpdateSuppressed(v) — 设置 update 事件抑制状态
 *   getTabStateManager()   — TabStateManager 实例
 *   getSearchBoxManager()  — SearchBoxManager 实例
 *   getCodeCopyManager()   — CodeCopyManager 实例
 *   getTrailingParagraphManager() — TrailingParagraphManager 实例
 *   getScrollContainer()   — Markdown 真实滚动容器
 *   getSaveManager()       — SaveManager 实例
 *   getFocusManager()      — FocusManager 实例
 *   documentSessions       — 文档会话管理对象（可选）
 *   onContentChange()      — 内容变更通知回调
 *   onAfterLoad()          — 内容加载完成通知（触发 codeCopy/mermaid 渲染等）
 */
export class ContentLoader {
    constructor({
        getEditor,
        markdownParser,
        markdownSerializer,
        sourcePreservingSerializer = null,
        isUpdateSuppressed,
        setUpdateSuppressed,
        getTabStateManager,
        getSearchBoxManager,
        getCodeCopyManager,
        getTrailingParagraphManager,
        getScrollContainer,
        getSaveManager,
        getFocusManager,
        documentSessions = null,
        onContentChange,
        onAfterLoad,
        applyDocumentMeta = null,
    }) {
        this.getEditor = getEditor;
        this.markdownParser = markdownParser;
        this.markdownSerializer = markdownSerializer;
        this.sourcePreservingSerializer = sourcePreservingSerializer;
        this.isUpdateSuppressed = isUpdateSuppressed;
        this.setUpdateSuppressed = setUpdateSuppressed;
        this.getTabStateManager = getTabStateManager;
        this.getSearchBoxManager = getSearchBoxManager;
        this.getCodeCopyManager = getCodeCopyManager;
        this.getTrailingParagraphManager = getTrailingParagraphManager;
        this.getScrollContainer = getScrollContainer;
        this.getSaveManager = getSaveManager;
        this.getFocusManager = getFocusManager;
        this.documentSessions = documentSessions;
        this.onContentChange = onContentChange ?? (() => {});
        this.onAfterLoad = onAfterLoad ?? (() => {});
        this.applyDocumentMeta = applyDocumentMeta;

        // 文档状态（由本模块拥有）
        this.loadedFilePath = null;
        this.originalMarkdown = '';
        this.contentChanged = false;
        this.currentSessionId = null;
        this.loadingSessionId = null;
        this.isLoadingFile = false;
        this.currentTabId = null;
        this._frontmatterRaw = '';
        this.sourceHistorySnapshot = null;
    }

    // ─── 公开 API ──────────────────────────────────────────────────────────────

    /**
     * 准备加载新文档：保存当前标签页状态、重置编辑器内容和状态。
     * 在 loadFile 之前调用。
     */
    prepareForDocument(session, filePath, tabId = null) {
        const sessionId = session?.id ?? null;
        const isFileSwitching = this.loadedFilePath !== filePath;
        const previousTabId = this.currentTabId;
        const nextTabId = getEditorViewStateKey(filePath, tabId);
        // An unpinned preview starts without a tab ID. Save a same-file refresh
        // under the key its next load will use, including all undo/redo steps.
        const snapshotKey = isFileSwitching ? previousTabId : nextTabId;
        if (snapshotKey && !this.isLoadingFile) {
            this.getTabStateManager()?.save(snapshotKey);
        }

        this.currentSessionId = sessionId;
        this.loadingSessionId = sessionId;
        this.loadedFilePath = filePath;
        this.currentTabId = nextTabId;
        this.isLoadingFile = true;
        this.getSaveManager()?.clearAutoSaveTimer();
        this.contentChanged = false;
        if (isFileSwitching) {
            this.originalMarkdown = '';
        }

        const editor = this.getEditor();
        if (!editor) return;

        this.setUpdateSuppressed(true);
        try {
            if (isFileSwitching) {
                this.getFocusManager()?.forceBlur();
                editor.setEditable(false);
                // 切文件时用 fresh EditorState 替换：清空内容、重置 history plugin、清空所有 plugin 状态
                // 避免任何加载阶段的 transaction 污染 undo 栈
                const freshState = EditorState.create({
                    schema: editor.state.schema,
                    plugins: editor.state.plugins,
                });
                editor.view.updateState(freshState);
            }
        } finally {
            this.setUpdateSuppressed(false);
        }

        this.getCodeCopyManager()?.hideCodeCopyButton({ immediate: true });
        // 不在此处调用 onContentChange：prepareForDocument 只是重置编辑器状态，
        // 不应把 contentChanged=false 传播到 DM 清掉 dirty 标记。
        // dirty 同步由 loadPipeline/attachDocument 加载完成后负责。
    }

    /** 加载文件内容，支持标签页状态恢复。 */
    async loadFile(sessionOrPath, maybeFilePath, maybeContent, options = {}) {
        const { autoFocus = true, tabId = null, onReady = null } = options;
        const { session, filePath, content } = normalizeContentLoadArguments(
            sessionOrPath,
            maybeFilePath,
            maybeContent
        );

        const sessionId = session?.id ?? this.currentSessionId ?? null;
        if (session && !this._isSessionActive(sessionId)) return;

        const isNewFile = this.loadedFilePath !== filePath;
        this.currentSessionId = sessionId;
        this.loadedFilePath = filePath;
        this.loadingSessionId = sessionId;
        this.isLoadingFile = true;
        const nextTabId = getEditorViewStateKey(filePath, tabId || this.currentTabId);
        this.currentTabId = nextTabId;

        /** 核对文档身份，避免异步收尾改变后来打开的页面。 */
        const isCurrentLoad = () => filePath === this.loadedFilePath
            && sessionId === this.currentSessionId
            && this._isSessionActive(sessionId);

        let installed = false;
        try {
            const normalizedContent = ensureMarkdownTrailingEmptyLine(
                typeof content === 'string' ? content : ''
            );

            // 提取并应用 frontmatter 排版配置（两条路径都需要）
            const { meta: fmMeta, raw: fmRaw } = extractFrontmatter(normalizedContent);
            this._frontmatterRaw = fmRaw;
            this.applyDocumentMeta?.(fmMeta);

            // 优先尝试恢复标签页保存的状态（含撤销历史）
            if (nextTabId && this.getTabStateManager()?.restore(nextTabId, normalizedContent)) {
                this.setUpdateSuppressed(true);
                try {
                    this.getEditor().setEditable(true);
                } finally {
                    this.setUpdateSuppressed(false);
                }
                // 恢复的 EditorState 中 blob URL 可能已失效，异步重新解析（不阻塞 pipeline）
                this._resolveImageNodes(sessionId).catch((err) => {
                    console.warn('[ContentLoader] tab 恢复后图片解析失败:', err);
                });
                this.onAfterLoad();
                // tab 状态恢复后同步 dirty 到 DM（prepareForDocument 不再调用 onContentChange）
                this.onContentChange();

                // 同步 focus 放在最后——不用 commands.focus()（内部 rAF 延迟）
                if (autoFocus) this.getEditor().view.focus();

                const searchBoxVisible = this.getSearchBoxManager()?.searchBox?.classList.contains('is-visible');
                if (!searchBoxVisible && this.getEditor()?.commands?.clearSearch) {
                    this.getEditor().commands.clearSearch();
                } else if (isNewFile && this._isSessionActive(sessionId)) {
                    this.getSearchBoxManager()?.refreshSearchOnDocumentChange();
                }
                installed = true;
                return;
            }

            // 没有缓存状态或内容已变更，正常加载，始终重置 undo 历史（避免跨 tab 污染）
            const applied = await this.setContent(content, autoFocus, { resetHistory: true });
            if (!applied || !isCurrentLoad()) return;
            installed = true;

            // Markdown 编辑器复用外层滚动容器，新内容加载后从顶部开始。
            const scrollContainer = this.getScrollContainer?.();
            if (scrollContainer) scrollContainer.scrollTop = 0;

            if (isNewFile) {
                this.getSearchBoxManager()?.refreshSearchOnDocumentChange();
            }
        } finally {
            // 旧请求收尾时不能解除下一篇文档的加载保护。
            if (this.loadingSessionId === sessionId && filePath === this.loadedFilePath) {
                this.loadingSessionId = null;
                this.isLoadingFile = false;
                // 恢复缓存直接更换 EditorState，不一定有 update 事件。
                if (installed && isCurrentLoad()) this.getEditor()?.emit?.('mark2:document-ready');
            }
            if (typeof onReady === 'function') {
                requestAnimationFrame(() => {
                    if (isCurrentLoad()) onReady();
                });
            }
        }
    }

    /**
     * 将 Markdown 文本加载到编辑器。
     * 文档替换始终不进入 undo 历史，避免 undo 撤回到加载前的空文档。
     * resetHistory 标记重新加载，使用新文档开头作为初始选区。
     */
    async setContent(markdown, shouldFocusStart = true, { resetHistory = false } = {}) {
        const sessionId = this.currentSessionId;
        const normalizedMarkdown = ensureMarkdownTrailingEmptyLine(
            typeof markdown === 'string' ? markdown : ''
        );
        this.originalMarkdown = normalizedMarkdown;
        this.contentChanged = false;
        this.getSaveManager()?.clearAutoSaveTimer();

        const staleUrls = drainImageObjectUrls();
        const previousSelection = (!shouldFocusStart && !resetHistory && this.getEditor()?.state?.selection)
            ? { from: this.getEditor().state.selection.from, to: this.getEditor().state.selection.to }
            : null;

        const { body: bodyForParse } = extractFrontmatter(normalizedMarkdown);
        const processed = preprocessMarkdown(bodyForParse);
        const parsedDoc = this.markdownParser?.parse(processed) ?? null;

        if (sessionId && sessionId !== this.currentSessionId) return false;
        if (sessionId && !this._isSessionActive(sessionId)) return false;

        const editor = this.getEditor();
        this.getCodeCopyManager()?.hideCodeCopyButton({ immediate: true });
        this.setUpdateSuppressed(true);
        try {
            editor.setEditable(true);
            const { state, view } = editor;
            const replacement = parsedDoc?.content ?? null;
            const tr = state.tr;
            if (replacement) {
                tr.replaceWith(0, state.doc.content.size, replacement);
            } else {
                tr.delete(0, state.doc.content.size);
            }
            if (previousSelection) {
                const nextDocSize = tr.doc.content.size;
                const clamp = (v) => Math.max(0, Math.min(Number.isFinite(v) ? v : 0, nextDocSize));
                tr.setSelection(createSafeTextSelection(tr.doc, clamp(previousSelection.from), clamp(previousSelection.to)));
            } else if (resetHistory) {
                // 替换全文会把旧选区映射到文末，写作模式会跟随该位置滚动。
                tr.setSelection(Selection.atStart(tr.doc));
            }
            tr.step(new MarkdownSourceStep('', normalizedMarkdown));
            tr.setMeta('addToHistory', false);
            view.dispatch(allowTranslationWrite(tr));

            this.getTrailingParagraphManager()?.ensure();
            this.sourcePreservingSerializer?.reset(upgradeTranslationMarkdownSource(bodyForParse, editor.state.doc), editor.state.doc);
            // 加载已建立源码基线，首次普通输入无需再次读取历史快照重置它。
            this.sourceHistorySnapshot = markdownSourceHistoryKey.getState(editor.state);
        } finally {
            this.setUpdateSuppressed(false);
        }

        this.onContentChange();
        this.onAfterLoad();

        // 图片解析移到关键路径之外，不阻塞 loadPipeline
        this._resolveImageNodes(sessionId)
            .then(() => revokeUrls(staleUrls))
            .catch((err) => {
                revokeUrls(staleUrls);
                console.warn('[ContentLoader] 图片解析失败:', err);
            });

        // 不用 TipTap 的 commands.focus('start')——它内部用 requestAnimationFrame
        // 延迟执行 view.focus()，导致 focus 不是同步的最后一步。
        // 直接用 ProseMirror 底层 API 同步 focus，与 CodeMirror 的 editor.focus() 对齐。
        if (shouldFocusStart) {
            editor.view.focus();
        }

        return true;
    }

    /** 以用户编辑语义应用新源码，不修改 originalMarkdown 或重置撤销历史。 */
    applyMarkdownChange(markdown) {
        const editor = this.getEditor();
        if (!editor || this.isLoadingFile || typeof markdown !== 'string') return false;
        const before = this.getMarkdown();
        const after = ensureMarkdownTrailingEmptyLine(markdown);
        const { body } = extractFrontmatter(after);
        const parsed = this.markdownParser.parse(preprocessMarkdown(body));
        const transaction = createMarkdownSourceReplacement(editor.state, parsed, before, after);
        this.setUpdateSuppressed(true);
        try {
            editor.view.dispatch(transaction);
            // 独立的历史边界不进入 undo；后一轮手动输入不会与本次修改合并。
            editor.view.dispatch(closeHistory(editor.state.tr).setMeta('addToHistory', false));
        } finally {
            this.setUpdateSuppressed(false);
        }
        this.contentChanged = true;
        this.syncSourceHistory();
        this.onAfterLoad();
        editor.view.focus();
        return true;
    }

    /** 显式应用及其 undo/redo 恢复对应源码布局，普通输入不会重置布局。 */
    syncSourceHistory() {
        const state = this.getEditor()?.state;
        if (!state) return;
        const snapshot = markdownSourceHistoryKey.getState(state);
        if (!snapshot || snapshot === this.sourceHistorySnapshot) return;
        this.sourceHistorySnapshot = snapshot;
        const { body, raw, meta } = extractFrontmatter(snapshot.source);
        this._frontmatterRaw = raw;
        this.applyDocumentMeta?.(meta);
        this.sourcePreservingSerializer?.reset(upgradeTranslationMarkdownSource(body, snapshot.documentNode), snapshot.documentNode);
    }

    /** 获取当前 Markdown 内容（未变更时返回原文，变更后仅重建受影响块） */
    getMarkdown() {
        if (!this.contentChanged) return this.originalMarkdown;
        this.syncSourceHistory();
        const editor = this.getEditor();
        const body = this.sourcePreservingSerializer?.serialize(editor?.state?.doc)
            ?? this.markdownSerializer?.serialize(editor?.state?.doc)
            ?? '';
        if (this.contentChanged && this._frontmatterRaw) {
            return this._frontmatterRaw + '\n' + body;
        }
        return body;
    }

    /**
     * 返回当前标签页的源码布局快照。
     * @returns {object|null} 源码保留状态。
     */
    getSourcePreservationState() {
        return this.sourcePreservingSerializer?.snapshot?.() ?? null;
    }

    /**
     * 恢复标签页的源码布局快照。
     * @param {object|null} state - 之前保存的源码保留状态。
     */
    restoreSourcePreservationState(state) {
        this.sourcePreservingSerializer?.restore?.(state);
    }

    /** 释放图片资源 */
    releaseImages() {
        releaseImageObjectUrls();
    }

    /** 重置文档状态（用于 clear） */
    reset() {
        this.loadedFilePath = null;
        this.currentSessionId = null;
        this.loadingSessionId = null;
        this.originalMarkdown = '';
        this.contentChanged = false;
        this.isLoadingFile = false;
        this._frontmatterRaw = '';
        this.sourcePreservingSerializer?.reset('', null);
        this.applyDocumentMeta?.({});
        this.getSaveManager()?.clearAutoSaveTimer();
    }

    // ─── 内部方法 ───────────────────────────────────────────────────────────────

    _isSessionActive(sessionId) {
        if (!sessionId) return true;
        if (!this.documentSessions || typeof this.documentSessions.isSessionActive !== 'function') return true;
        return this.documentSessions.isSessionActive(sessionId);
    }

    async _resolveImageNodes(sessionId = null) {
        const editor = this.getEditor();
        if (!editor || !this.loadedFilePath) return;

        const { doc } = editor.state;
        if (!doc) return;

        const imageEntries = [];
        doc.descendants((node, pos) => {
            if (node.type?.name === 'image') {
                imageEntries.push({
                    pos,
                    originalSrc: node.attrs?.dataOriginalSrc || node.attrs?.src || '',
                });
            }
        });
        if (imageEntries.length === 0) return;

        const loadedFilePath = this.loadedFilePath;
        const isSessionStale = () => sessionId && sessionId !== this.currentSessionId;

        // 并行读取、每张读完立即 dispatch：一张慢图不会拖住其它图的显示。
        // image 是 leaf 节点，setNodeMarkup 不改变 doc.size，所以多次 dispatch 互不影响彼此的 pos。
        await Promise.all(imageEntries.map(async ({ pos, originalSrc }) => {
            if (!originalSrc || isSessionStale()) return;

            let objectUrl = null;
            if (!isExternalImageSrc(originalSrc)) {
                const resolvedPath = resolveImagePath(originalSrc, loadedFilePath);
                if (!resolvedPath) return;
                try {
                    const binary = await readBinaryFromFs(resolvedPath, { requestAccessOnError: true });
                    if (isSessionStale()) return;
                    objectUrl = createImageObjectUrl(binary, resolvedPath);
                    if (!objectUrl) return;
                    registerImageObjectUrl(objectUrl);
                } catch (error) {
                    console.error('读取图片失败:', { resolvedPath, error });
                    return;
                }
            }

            if (isSessionStale()) {
                if (objectUrl) revokeUrls([objectUrl]);
                return;
            }

            // 用户可能在读图期间编辑了文档，dispatch 前校验 pos 处仍是原图片节点
            const currentDoc = editor.state.doc;
            const currentNode = pos <= currentDoc.content.size ? currentDoc.nodeAt(pos) : null;
            const currentOriginal = currentNode?.attrs?.dataOriginalSrc || currentNode?.attrs?.src;
            if (currentNode?.type?.name !== 'image' || currentOriginal !== originalSrc) {
                if (objectUrl) revokeUrls([objectUrl]);
                return;
            }

            const nextAttrs = { ...currentNode.attrs, dataOriginalSrc: originalSrc };
            if (objectUrl) nextAttrs.src = objectUrl;

            const srcChanged = nextAttrs.src !== currentNode.attrs.src;
            const originalChanged = currentNode.attrs?.dataOriginalSrc !== originalSrc;
            if (!srcChanged && !originalChanged) {
                if (objectUrl) revokeUrls([objectUrl]);
                return;
            }

            // 图片显示事务保留 Markdown 原始路径，不进入用户撤销历史。
            const tr = createImageDisplayTransaction(editor.state, pos, objectUrl);
            editor.view.dispatch(tr);
        }));
    }

    /**
     * 重命名已加载文档路径，保持编辑器内部上下文与磁盘路径迁移一致。
     */
    renameLoadedFilePath(oldPath, newPath) {
        if (!oldPath || !newPath || oldPath === newPath) {
            return;
        }
        if (this.loadedFilePath === oldPath) {
            this.loadedFilePath = newPath;
        }
    }
}
