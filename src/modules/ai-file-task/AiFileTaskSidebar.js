/** 按文档隔离的 AI 对话侧栏，消息操作绑定各自回复，输入区固定在底部。 */
import { basename } from '../../utils/pathUtils.js';
import { addClickHandler } from '../../utils/PointerHelper.js';
import { createStore } from '../../services/storage.js';
import { t } from '../../i18n/index.js';
import { copyButtonIcon, sendIcon, stopIcon } from '../../icons/uiIcons.js';
import { AiFileTaskService } from './AiFileTaskService.js';
import { DocumentTaskResultStore } from './DocumentTaskResultStore.js';
import { DocumentTaskSession } from './DocumentTaskSession.js';
import { DocumentTaskTimer, formatTaskDuration } from './DocumentTaskTimer.js';
import { restoreDocumentEdits } from './DocumentEdits.js';
import { isRecoverableDocumentTaskError } from './DocumentTaskRecovery.js';
import { normalizeConversation, restoreConversation } from './DocumentTaskConversation.js';
import { DocumentTaskModelPicker } from './DocumentTaskModelPicker.js';
import { isChatConfigured } from '../setupPrompt.js';
import { aiService } from '../ai-assistant/aiService.js';
import { isEmbedFilePath, isImageFilePath, isPdfFilePath } from '../../utils/fileTypeUtils.js';
import { withHttpStatus, providerErrorKeys } from '../ai-assistant/providerErrors.js';
import { getDocumentTaskErrorKey } from './DocumentTaskErrors.js';
import { readDocumentTaskInput } from './DocumentTaskInput.js';
import { canCaptureHtmlPreview } from './PreviewTaskSource.js';
import { MAX_VISUAL_PDF_PAGES } from './PdfTaskSource.js';
import MarkdownIt from 'markdown-it';

const layoutStore = createStore('ai-file-task-sidebar');
const DEFAULT_WIDTH = 340;
const MIN_WIDTH = 280;
const MAX_WIDTH = 560;
const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });

/**
 * 转义界面文本，避免路径和模型内容污染组件 DOM。
 * @param {string} value - 原始文本
 * @returns {string} 安全 HTML 文本
 */
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[character]));
}

/**
 * 渲染受限 Markdown 预览，不允许模型输出内嵌 HTML。
 * @param {string} value - Markdown 原文
 * @returns {string} 渲染后的 HTML
 */
function renderBasicMarkdown(value) {
    return markdown.render(String(value || '').trim());
}

/**
 * 统一渲染消息气泡，每条消息可复制，AI 回复附带独立操作，最新回复支持编辑与撤销。
 * @param {'user'|'assistant'} role - 消息角色
 * @param {string} content - 消息正文
 * @param {{editable?:boolean,isEditing?:boolean,previousContent?:string}} [options] - 最新回复的编辑状态
 * @returns {string} 消息内部 HTML
 */
function renderMessageContents(role, content, { editable = false, isEditing = false, previousContent = '', edits = [], durationMs, canEditSource = true } = {}) {
    const isUser = role === 'user';
    const author = isUser ? escapeHtml(t('aiFileTask.you')) : 'AI';
    const avatar = isUser ? '' : `<span class="ai-file-task-sidebar__message-avatar" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z"/></svg>
    </span>`;
    const actions = editable ? `<div class="ai-file-task-sidebar__message-actions">
        <button type="button" data-action="undo-result" ${previousContent ? '' : 'disabled'}>${escapeHtml(t('common.undo'))}</button>
        <button type="button" data-action="toggle-edit">${escapeHtml(t(isEditing ? 'aiFileTask.previewResult' : 'aiFileTask.editResult'))}</button>
    </div>` : '';
    const duration = !isUser && Number.isFinite(durationMs) ? `<span class="ai-file-task-sidebar__duration">${escapeHtml(t('aiFileTask.elapsed', { duration: formatTaskDuration(durationMs) }))}</span>` : '';
    const body = isUser
        ? `<div class="ai-file-task-sidebar__user-text">${escapeHtml(content)}</div>`
        : (isEditing
            ? `<textarea class="ai-file-task-sidebar__draft-editor" data-ref="draft-editor" spellcheck="true">${escapeHtml(content)}</textarea>`
            : `<div class="ai-file-task__answer ai-file-task-sidebar__preview">${renderBasicMarkdown(content)}</div>`);
    const replyActions = isUser ? `<div class="ai-file-task-sidebar__reply-actions">
        <button type="button" class="code-copy-button is-visible ai-file-task-sidebar__copy" data-action="copy-message" title="${escapeHtml(t('aiFileTask.copyMessage'))}" aria-label="${escapeHtml(t('aiFileTask.copyMessage'))}">${copyButtonIcon()}</button>
    </div>` : `<div class="ai-file-task-sidebar__reply-actions">
        ${canEditSource ? `<button type="button" class="ai-file-task-sidebar__text-button" data-action="${edits.length ? 'apply-edits' : 'replace-result'}">${escapeHtml(t(edits.length ? 'aiFileTask.applyEdits' : 'aiFileTask.replaceDocument'))}</button>
        <button type="button" class="ai-file-task-sidebar__text-button" data-action="insert-result">${escapeHtml(t('aiFileTask.insertResult'))}</button>` : ''}
        <button type="button" class="ai-file-task-sidebar__text-button" data-action="open-result">${escapeHtml(t('aiFileTask.openResult'))}</button>
        <button type="button" class="code-copy-button is-visible ai-file-task-sidebar__copy" data-action="copy-result" title="${escapeHtml(t('aiFileTask.copyResult'))}" aria-label="${escapeHtml(t('aiFileTask.copyResult'))}">${copyButtonIcon()}</button>
    </div>`;
    const editPreview = !isUser && edits.length ? `<details class="ai-file-task-sidebar__edits">
        <summary>${escapeHtml(t('aiFileTask.previewEdits').replace('{count}', edits.length))}</summary>
        ${edits.map(edit => `<section><div>${escapeHtml(t('aiFileTask.originalText'))}</div><pre class="is-original">${escapeHtml(edit.old_text)}</pre><div>${escapeHtml(t('aiFileTask.replacementText'))}</div><pre>${escapeHtml(edit.new_text || t('aiFileTask.deletedText'))}</pre></section>`).join('')}
    </details>` : '';
    return `<div class="ai-file-task-sidebar__message-header">
        <span class="ai-file-task-sidebar__message-author">${avatar}<span>${author}</span>${duration}</span>
        ${actions}
    </div><div class="ai-file-task-sidebar__message-bubble">${body}${editPreview}</div>${replyActions}`;
}

/**
 * 基于源文档名生成不带意图猜测的工作稿文件名。
 * @param {string} sourcePath - 源文档路径
 * @returns {string} 建议文件名
 */
function createFallbackFilename(sourcePath) {
    const sourceName = basename(sourcePath) || 'document.md';
    const dotIndex = sourceName.lastIndexOf('.');
    const base = dotIndex > 0 ? sourceName.slice(0, dotIndex) : sourceName;
    return `${base}-ai.md`;
}

/**
 * 清理模型建议的新文档名，禁止路径片段进入 untitled 虚拟路径。
 * @param {string} value - 模型建议文件名
 * @param {string} sourcePath - 当前源文档路径
 * @returns {string} 安全的 Markdown 文件名
 */
function normalizeAgentFilename(value, sourcePath) {
    const rawName = basename(String(value || '').trim())
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim();
    const fallback = createFallbackFilename(sourcePath);
    const name = rawName || fallback;
    return /\.md$/i.test(name) ? name : `${name}.md`;
}

/**
 * 当前文档的 AI 工作稿侧栏。
 * 问答历史按文档隔离，输入区固定在底部，每条回答保留独立的内容操作。
 */
export class AiFileTaskSidebar {
    /**
     * @param {object} options - 依赖注入
     * @param {object} options.fileService - 文件服务
     * @param {(path:string, options?:object)=>Promise<{content:string}>} [options.getFileContent] - 文档快照读取器
     * @param {{isUntitledPath?:(path:string)=>boolean,getContent?:(path:string)=>string}} [options.untitledFileManager] - 临时文档管理器
     * @param {()=>void} [options.saveCurrentEditorContentToCache] - 同步当前编辑器快照
     * @param {(args:{content:string,filename:string})=>Promise<string>} [options.openResultAsUntitled] - 打开工作稿文档
     * @param {(content:string)=>boolean|void} [options.insertResult] - 把工作稿插入当前编辑器
     * @param {(args:object)=>boolean} [options.applyDocumentEdits] - 校验源文档后应用修改
     * @param {(path:string)=>void} [options.pinDocument] - 将 AI 任务源文档固定为独立 file tab
     * @param {(path:string,state:'working'|'done'|'error'|'idle')=>void} [options.onTaskStateChange] - 通知源文档 tab 的 AI 工作状态
     * @param {()=>Promise<void>} [options.openAiSettings] - 从错误提示直达 AI 设置
     * @param {(tab:string)=>Promise<void>} [options.promptSetup] - 引导打开 AI 设置
     * @param {()=>object|null} [options.getStatusBarController] - 状态栏访问器
     */
    constructor(options = {}) {
        this.promptSetup = options.promptSetup;
        this.openAiSettings = options.openAiSettings;
        this.fileService = options.fileService;
        this.getFileContent = options.getFileContent || null;
        this.readPreview = options.readPreview || null;
        this.getCurrentViewMode = options.getCurrentViewMode || (() => null);
        this.previewOptionsPath = null;
        this.untitledFileManager = options.untitledFileManager || null;
        this.saveCurrentEditorContentToCache = options.saveCurrentEditorContentToCache || null;
        this.openResultAsUntitled = options.openResultAsUntitled || null;
        this.insertResult = options.insertResult || null;
        this.applyDocumentEdits = options.applyDocumentEdits || null;
        this.pinDocument = options.pinDocument || null;
        this.onTaskStateChange = options.onTaskStateChange || null;
        this.getStatusBarController = options.getStatusBarController || (() => null);
        this.service = options.service || new AiFileTaskService();
        this.resultStore = options.resultStore || new DocumentTaskResultStore();
        this.session = new DocumentTaskSession();
        this.taskTimer = new DocumentTaskTimer({ onTick: durationMs => {
            const label = this.root?.querySelector('[data-ref="elapsed"]');
            if (label) label.textContent = formatTaskDuration(durationMs);
        } });
        this.root = null;
        this.modelPicker = null;
        this.currentPath = '';
        this.currentDocumentId = '';
        this.result = null;
        this.messages = [];
        this.inputInstruction = '';
        this.pendingInstruction = '';
        this.inputDrafts = new Map();
        this.initialInstruction = '';
        this.lastInstruction = '';
        this.previousContent = '';
        this.filename = '';
        this.pendingPath = '';
        this.pendingVisibility = false;
        this.cleanups = [];
        this.isVisible = false;
        this.isRunning = false;
        this.isEditing = false;
        this.copyFeedbackTimer = null;
        this.copyFeedbackButton = null;
        this.persistTimer = null;
        this.resizeCleanup = null;
    }

    /**
     * 打开侧栏并绑定当前文档。
     * @param {{path:string}} params - 当前文件
     */
    open({ path }) {
        if (!path) return;
        this.ensureElement();
        if (this.isRunning && path !== this.currentPath) {
            this.pendingPath = path;
            this.pendingVisibility = true;
            this.hideForTabSwitch();
            return;
        }
        if (path !== this.currentPath || this.getDocumentId(path) !== this.currentDocumentId) this.loadDocument(path);
        this.showForTab(true);
    }

    /**
     * 在当前文档的 AI 工作稿侧栏打开与关闭之间切换。
     * @param {{path:string}} params - 当前文件。
     * @returns {boolean} 切换后侧栏是否可见。
     */
    toggle({ path } = {}) {
        if (this.isVisible) {
            this.close();
            return false;
        }
        if (path && !this.isRunning && !isChatConfigured(aiService)) {
            this.promptSetup('ai').catch(error => console.error('[ai-file-task] 无法打开设置', error));
            return false;
        }
        this.open({ path });
        return this.isVisible;
    }

    /**
     * 跟随活动文档 tab 切换侧栏上下文；运行中的任务继续绑定原文档并在后台完成。
     * @param {string|null} path - 活动文档路径
     * @param {boolean} visible - 目标文档的 AI 侧栏是否打开
     */
    setTabContext(path, visible) {
        if (!path) {
            this.pendingPath = '';
            this.pendingVisibility = false;
            this.hideForTabSwitch();
            return;
        }

        if (this.isRunning && path !== this.currentPath) {
            this.pendingPath = path;
            this.pendingVisibility = Boolean(visible);
            this.hideForTabSwitch();
            return;
        }

        if (path === this.currentPath && this.getDocumentId(path) === this.currentDocumentId) {
            this.pendingPath = '';
            this.pendingVisibility = false;
        } else {
            this.loadDocument(path);
        }

        if (visible) {
            this.showForTab(false);
        } else {
            this.hideForTabSwitch();
        }
    }

    /**
     * 查询指定 tab 的 AI 侧栏逻辑状态，也覆盖运行中尚待恢复的 tab。
     * @param {string} path - 文档路径
     * @returns {boolean} 对应 tab 的 AI 侧栏是否打开
     */
    isOpenForTab(path) {
        if (!path) return false;
        if (this.isRunning && this.pendingPath === path) {
            return this.pendingVisibility;
        }
        return this.currentPath === path && this.isVisible;
    }

    /** 显示当前 tab 的 AI 侧栏，不改变文档任务会话。 */
    showForTab(focusInput = false) {
        if (!this.root) return;
        this.root.style.display = 'flex';
        this.root.classList.add('is-visible');
        this.isVisible = true;
        document.getElementById('statusBarAiTask')?.classList.add('is-active');
        this.syncView();
        if (focusInput) this.root.querySelector('[name="instruction"]')?.focus();
    }

    /** 隐藏侧栏但不取消 AI 请求，用于切换到其他文档 tab。 */
    hideForTabSwitch() {
        if (!this.root) {
            this.isVisible = false;
            return;
        }
        this.root.classList.remove('is-visible');
        this.modelPicker?.close();
        this.root.style.display = 'none';
        this.isVisible = false;
        document.getElementById('statusBarAiTask')?.classList.remove('is-active');
    }

    /** 创建并挂载侧栏 DOM。 */
    ensureElement() {
        if (this.root) return;
        const workspace = document.querySelector('.content-wrapper');
        if (!workspace) throw new Error('AiFileTaskSidebar requires .content-wrapper');

        const root = document.createElement('aside');
        root.className = 'ai-file-task-sidebar';
        root.style.display = 'none';
        root.innerHTML = `
            <div class="ai-file-task-sidebar__resizer" aria-hidden="true"></div>
            <header class="ai-file-task-sidebar__header">
                <div class="ai-file-task-sidebar__identity">
                    <span class="ai-file-task__badge">AI</span>
                    <div class="ai-file-task-sidebar__heading">
                        <strong>${escapeHtml(t('aiFileTask.workspaceTitle'))}</strong>
                        <span data-ref="path"></span>
                    </div>
                </div>
                <div class="ai-file-task-sidebar__header-actions">
                    <button type="button" class="ai-file-task-sidebar__text-button" data-action="new-task" hidden>${escapeHtml(t('aiFileTask.newTask'))}</button>
                    <button type="button" class="ai-file-task-sidebar__icon-button" data-action="close" aria-label="${escapeHtml(t('common.cancel'))}">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
                    </button>
                </div>
            </header>
            <div class="ai-file-task-sidebar__body">
                <section class="ai-file-task-sidebar__conversation" data-ref="conversation" role="log" aria-label="${escapeHtml(t('aiFileTask.workspaceTitle'))}">
                    <div class="ai-file-task-sidebar__messages" data-ref="messages"></div>
                    <section class="ai-file-task-sidebar__draft" data-ref="draft">
                        <div class="ai-file-task-sidebar__empty">${escapeHtml(t('aiFileTask.workspacePlaceholder'))}</div>
                    </section>
                    <div class="ai-file-task-sidebar__status" data-ref="status" role="status" aria-live="polite" hidden></div>
                </section>
            </div>
            <section class="ai-file-task-sidebar__request">
                <div class="ai-file-task-sidebar__processing" data-ref="processing" hidden role="status" aria-live="polite">
                    <div><span class="ai-file-task-sidebar__elapsed" data-ref="elapsed" aria-live="off">00:00</span><span data-ref="processing-label">${escapeHtml(t('aiFileTask.processingLabel'))}</span><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i></div>
                </div>
                <div class="ai-file-task-sidebar__preview-controls" data-ref="pdf-options" hidden>
                    <select data-ref="pdf-range" aria-label="${escapeHtml(t('aiFileTask.preview.pdfRange'))}">
                        <option value="first">${escapeHtml(t('aiFileTask.preview.firstPages'))}</option>
                        <option value="current">${escapeHtml(t('aiFileTask.preview.currentPage'))}</option>
                    </select>
                    <input type="number" data-ref="pdf-page-count" min="1" step="1" value="5"
                        aria-label="${escapeHtml(t('aiFileTask.preview.pageCount'))}" hidden>
                    <label><input type="checkbox" data-ref="pdf-visual"> ${escapeHtml(t('aiFileTask.preview.includeImages'))}</label>
                </div>
                <div class="ai-file-task-sidebar__preview-controls" data-ref="html-options" hidden>
                    <select data-ref="html-mode" aria-label="${escapeHtml(t('aiFileTask.preview.htmlMode'))}">
                        <option value="text">${escapeHtml(t('aiFileTask.preview.htmlText'))}</option>
                        <option value="source">${escapeHtml(t('aiFileTask.preview.htmlSource'))}</option>
                        ${canCaptureHtmlPreview ? `<option value="visual">${escapeHtml(t('aiFileTask.preview.htmlVisual'))}</option>` : ''}
                    </select>
                </div>
                <div class="ai-file-task-sidebar__composer">
                    <textarea id="aiFileTaskInstruction" name="instruction" rows="3" placeholder="${escapeHtml(t('aiFileTask.instruction'))}" aria-label="${escapeHtml(t('aiFileTask.instruction'))}" aria-describedby="aiFileTaskRequestHint"></textarea>
                    <div class="ai-file-task-sidebar__composer-actions">
                        <select class="ai-file-task-sidebar__model" data-ref="model"></select>
                        <button type="button" class="ai-file-task-sidebar__run" data-action="run" aria-label="${escapeHtml(t('aiFileTask.run'))}">${sendIcon()}</button>
                    </div>
                </div>
                <span class="ai-file-task-sidebar__request-hint" id="aiFileTaskRequestHint" data-ref="request-hint"></span>
            </section>
        `;
        // 侧栏与文档区域同级，从工具栏顶部开始；不占用文档内容区内部的高度。
        workspace.appendChild(root);
        this.root = root;
        this.modelPicker = new DocumentTaskModelPicker(root.querySelector('[data-ref="model"]'), {
            aiService,
            translate: t,
        });

        const savedWidth = Number(layoutStore.get('width', DEFAULT_WIDTH));
        root.style.width = `${Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, savedWidth))}px`;
        this.bindEvents();
        this.resizeCleanup = this.setupResize();
        this.root.querySelector('[data-ref="pdf-options"]').addEventListener('change', () => this.syncComposer());
        this.root.querySelector('[data-ref="html-mode"]').addEventListener('change', () => this.syncComposer());
    }

    /** 绑定组件级交互。 */
    bindEvents() {
        this.cleanups.push(addClickHandler(this.root, (event) => {
            const button = event.target?.closest?.('[data-action]');
            const action = button?.dataset?.action;
            if (!action || button.disabled) return;
            const message = button.closest('.ai-file-task-sidebar__message');
            if (action === 'close') this.close();
            if (action === 'run') void this.run();
            if (action === 'stop') this.stopTask();
            if (action === 'retry') void this.run();
            if (action === 'ai-settings') {
                this.openAiSettings?.().catch(error => console.error('[ai-file-task] 无法打开设置', error));
            }
            if (action === 'copy-result' || action === 'copy-message') void this.copyResult(message, button);
            if (action === 'open-result') void this.openResult(message);
            if (action === 'insert-result') this.insertCurrentResult(message);
            if (action === 'apply-edits' || action === 'replace-result') this.applyReplyToDocument(message, action === 'replace-result');
            if (action === 'toggle-edit') this.toggleEdit();
            if (action === 'undo-result') this.undoResult();
            if (action === 'new-task') this.startNewTask();
        }, {
            shouldHandle: event => Boolean(event.target?.closest?.('[data-action]')),
            preventDefault: true,
        }));

        const onInput = (event) => {
            if (event.target?.matches?.('[name="instruction"]')) {
                this.inputInstruction = event.target.value;
                this.inputDrafts.set(this.currentDocumentId || this.currentPath, this.inputInstruction);
                return;
            }
            if (!event.target?.matches?.('[data-ref="draft-editor"]')) return;
            this.result = { ...(this.result || {}), content: event.target.value };
            this.schedulePersist();
        };
        this.root.addEventListener('input', onInput);
        this.cleanups.push(() => this.root?.removeEventListener('input', onInput));

        const onKeydown = (event) => {
            if (!this.isVisible || !this.root?.contains(event.target)) return;
            if (event.key === 'Escape' && !this.isRunning) this.close();
            // Enter 发送，Shift+Enter 换行；WebKit 的输入法确认可能只通过 keyCode 229 标记。
            if (event.key === 'Enter' && !event.shiftKey && !event.altKey
                && !event.isComposing && event.keyCode !== 229
                && event.target?.matches?.('[name="instruction"]')) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) void this.run();
            }
        };
        document.addEventListener('keydown', onKeydown, true);
        this.cleanups.push(() => document.removeEventListener('keydown', onKeydown, true));
    }

    /** 绑定侧栏宽度拖动，并持久化用户选择。 */
    setupResize() {
        const resizer = this.root?.querySelector('.ai-file-task-sidebar__resizer');
        if (!resizer) return null;
        let pointerId = null;
        let startX = 0;
        let startWidth = 0;

        const stop = event => {
            if (pointerId === null || event.pointerId !== pointerId) return;
            if (resizer.hasPointerCapture(pointerId)) resizer.releasePointerCapture(pointerId);
            pointerId = null;
            document.body.classList.remove('ai-file-task-resizing');
            document.body.style.userSelect = '';
            layoutStore.set('width', this.root.getBoundingClientRect().width);
        };
        const onDown = event => {
            if (pointerId !== null) return;
            pointerId = event.pointerId;
            startX = event.clientX;
            startWidth = this.root.getBoundingClientRect().width;
            resizer.setPointerCapture(pointerId);
            document.body.classList.add('ai-file-task-resizing');
            document.body.style.userSelect = 'none';
            event.preventDefault();
        };
        const onMove = event => {
            if (pointerId === null || event.pointerId !== pointerId) return;
            const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth - (event.clientX - startX)));
            this.root.style.width = `${width}px`;
        };
        resizer.addEventListener('pointerdown', onDown);
        resizer.addEventListener('pointermove', onMove);
        resizer.addEventListener('pointerup', stop);
        resizer.addEventListener('pointercancel', stop);
        return () => {
            resizer.removeEventListener('pointerdown', onDown);
            resizer.removeEventListener('pointermove', onMove);
            resizer.removeEventListener('pointerup', stop);
            resizer.removeEventListener('pointercancel', stop);
        };
    }

    /** 获取临时文档生命周期身份；磁盘文档继续按完整路径隔离。 */
    getDocumentId(path) {
        return this.untitledFileManager?.getDocumentId?.(path) || '';
    }

    /** 从持久层载入指定文档的 AI 工作稿。 */
    loadDocument(path) {
        this.flushPersist();
        const documentId = this.getDocumentId(path);
        const saved = this.resultStore.get(path, documentId);
        this.currentPath = path;
        this.currentDocumentId = documentId;
        this.pendingPath = '';
        this.result = saved?.content ? { content: saved.content } : null;
        this.messages = restoreConversation(saved);
        this.inputInstruction = this.inputDrafts.get(documentId || path) || '';
        this.pendingInstruction = '';
        this.initialInstruction = saved?.initialInstruction || '';
        this.lastInstruction = saved?.lastInstruction || '';
        this.previousContent = saved?.previousContent || '';
        this.filename = saved?.filename || '';
        this.isEditing = false;
    }

    /** 同步当前文档、输入区、工作稿和操作状态。 */
    syncView() {
        if (!this.root) return;
        const path = this.root.querySelector('[data-ref="path"]');
        if (path) {
            path.textContent = basename(this.currentPath);
            path.title = this.currentPath;
        }
        const instruction = this.root.querySelector('[name="instruction"]');
        if (instruction) instruction.value = this.inputInstruction;
        this.syncComposer();
        this.renderConversation();
        this.syncActions();
        this.setStatus(this.isRunning ? t('aiFileTask.running') : (this.result ? t('aiFileTask.draftReady') : ''));
    }

    /** 渲染完整问答；最新回答由工作稿区域承接，先前消息保持只读。 */
    renderConversation() {
        const container = this.root?.querySelector('[data-ref="messages"]');
        if (!container) return;
        this.root.querySelector('[data-ref="pending-message"]')?.remove();
        // 最后一条助手回复显示为可编辑工作稿，避免在时间线中重复展示。
        const visibleMessages = this.result && this.messages.at(-1)?.role === 'assistant'
            ? this.messages.slice(0, -1) : this.messages;
        container.innerHTML = visibleMessages.map((message, index) => `
            <article class="ai-file-task-sidebar__message" data-role="${message.role}" data-message-index="${index}">
                ${renderMessageContents(message.role, message.content, {
                    edits: restoreDocumentEdits(message.edits),
                    durationMs: message.durationMs,
                    canEditSource: this.canEditSource(),
                })}
            </article>
        `).join('');
        this.renderDraft();
        if (this.pendingInstruction) {
            const pending = document.createElement('article');
            pending.className = 'ai-file-task-sidebar__message';
            pending.dataset.role = 'user';
            pending.dataset.ref = 'pending-message';
            pending.innerHTML = renderMessageContents('user', this.pendingInstruction);
            container.parentElement.insertBefore(pending, this.root.querySelector('[data-ref="status"]'));
        }
        this.scrollConversationToBottom();
    }

    /** 将新问答滚入可见区域，不影响底部输入框的位置。 */
    scrollConversationToBottom() {
        const conversation = this.root?.querySelector('[data-ref="conversation"]');
        if (conversation) conversation.scrollTop = conversation.scrollHeight;
    }

    /** 渲染工作稿预览或 Markdown 编辑器。 */
    renderDraft() {
        const draft = this.root?.querySelector('[data-ref="draft"]');
        if (!draft) return;
        const hasResult = Boolean(this.result?.content);
        draft.classList.toggle('ai-file-task-sidebar__message', hasResult);
        if (hasResult) draft.dataset.role = 'assistant';
        else delete draft.dataset.role;
        if (!hasResult) {
            draft.innerHTML = this.pendingInstruction ? '' : `<div class="ai-file-task-sidebar__empty">${escapeHtml(t('aiFileTask.workspacePlaceholder'))}</div>`;
            return;
        }
        draft.innerHTML = renderMessageContents('assistant', this.result.content, {
            editable: true,
            isEditing: this.isEditing,
            previousContent: this.previousContent,
            edits: restoreDocumentEdits(this.messages.at(-1)?.edits),
            durationMs: this.messages.at(-1)?.durationMs,
            canEditSource: this.canEditSource(),
        });
    }

    /** 新对话属于对话头部；各条回复的操作随生成状态统一启用或禁用。 */
    syncActions() {
        const hasResult = Boolean(this.result?.content?.trim());
        const newChat = this.root?.querySelector('[data-action="new-task"]');
        if (newChat) newChat.hidden = !hasResult && this.messages.length === 0;
        this.root?.querySelectorAll('button, textarea').forEach(element => {
            if (['close', 'stop', 'copy-result', 'copy-message'].includes(element.dataset.action)) return;
            element.disabled = this.isRunning
                || (element.dataset.action === 'undo-result' && !this.previousContent);
        });
        this.modelPicker?.setBusy(this.isRunning);
    }

    /** 提交当前提问与已完成的问答，失败或取消时保留此前工作稿和历史。 */
    async run() {
        if (!this.root || !this.currentPath || this.isRunning) return;
        this.captureDraftEditor();
        const input = this.root.querySelector('[name="instruction"]');
        const instruction = String(input?.value || '').trim();
        if (!instruction) {
            this.setStatus(t('aiFileTask.error.emptyInstruction'), 'error');
            return;
        }

        // 侧栏可能早于设置变更打开。缺少配置时保留输入，不读取或发送文稿。
        if (!isChatConfigured(aiService)) {
            await this.promptSetup('ai');
            return;
        }
        const pageCount = this.root.querySelector('[data-ref="pdf-page-count"]');
        const first = isPdfFilePath(this.currentPath) && this.root.querySelector('[data-ref="pdf-range"]').value === 'first';
        if (first && (!pageCount.value || !pageCount.reportValidity())) {
            pageCount.focus();
            return;
        }
        const preview = {
            mode: isEmbedFilePath(this.currentPath) && this.getCurrentViewMode() === 'embed'
                ? this.root.querySelector('[data-ref="html-mode"]').value : 'source',
            visual: this.root.querySelector('[data-ref="pdf-visual"]').checked,
            firstPages: first ? pageCount.valueAsNumber : 0,
            viewMode: this.getCurrentViewMode(),
        };
        const modelSlot = aiService.getModelSlot('documentTask');
        const task = this.session.begin(this.currentPath);
        task.documentId = this.currentDocumentId;
        // shared 预览槽会在用户打开其他文件时被复用；固定源文档后，AI 任务期间仍可从独立 tab 返回。
        this.pinDocument?.(task.sourcePath);
        this.onTaskStateChange?.(task.sourcePath, 'working');
        const oldContent = this.result?.content || '';
        this.flushPersist();
        const history = normalizeConversation(this.messages);
        this.pendingInstruction = instruction;
        // 点击发送即提交输入；处理中仅在时间线保留本轮提问，不在输入框重复显示。
        this.inputInstruction = '';
        this.inputDrafts.delete(this.currentDocumentId || this.currentPath);
        if (input) input.value = '';
        this.isEditing = false;
        this.renderConversation();
        this.syncActions();
        this.setBusy(true);
        try {
            const source = await this.readCurrentInput(task.sourcePath, { ...preview, signal: task.signal });
            if (!this.session.isCurrent(task) || this.getDocumentId(task.sourcePath) !== task.documentId) return;
            const result = await this.service.runTask({
                filePath: task.sourcePath,
                ...source,
                currentResult: oldContent,
                initialInstruction: this.initialInstruction,
                messages: history,
                instruction,
                modelSlot,
                isActive: () => this.session.isCurrent(task) && this.getDocumentId(task.sourcePath) === task.documentId,
                signal: task.signal,
                onProgress: state => {
                    if (!this.session.isCurrent(task)) return;
                    const label = this.root?.querySelector('[data-ref="processing-label"]');
                    if (label) label.textContent = t(state === 'recovering' ? 'aiFileTask.recovering' : 'aiFileTask.processingLabel');
                },
                createDocument: async ({ filename, content }) => {
                    if (!this.session.isCurrent(task) || this.getDocumentId(task.sourcePath) !== task.documentId) {
                        throw new Error('当前文档任务已经失效');
                    }
                    if (typeof this.openResultAsUntitled !== 'function') {
                        throw new Error('当前界面无法创建新文档');
                    }
                    const safeFilename = normalizeAgentFilename(filename, task.sourcePath);
                    const path = await this.openResultAsUntitled({
                        content: String(content || ''),
                        filename: safeFilename,
                    });
                    return { path, filename: safeFilename };
                },
            });
            if (!this.session.isCurrent(task) || this.getDocumentId(task.sourcePath) !== task.documentId) return;
            if (!this.initialInstruction) this.initialInstruction = instruction;
            if (!this.filename) this.filename = createFallbackFilename(task.sourcePath);
            this.previousContent = oldContent;
            this.lastInstruction = instruction;
            this.result = { content: result.content };
            this.messages = normalizeConversation([
                ...history,
                { role: 'user', content: instruction },
                { role: 'assistant', content: result.content, edits: result.edits, durationMs: this.taskTimer.elapsed() },
            ]);
            this.pendingInstruction = '';
            this.inputInstruction = '';
            this.inputDrafts.delete(task.documentId || task.sourcePath);
            if (input) input.value = '';
            this.isEditing = false;
            this.persistCurrentResult();
            this.onTaskStateChange?.(task.sourcePath, 'done');
            this.renderConversation();
            this.syncActions();
            this.setStatus(t('aiFileTask.done'), 'success');
        } catch (error) {
            if (!this.session.isCurrent(task)) return;
            this.restorePendingInstruction();
            this.pendingInstruction = '';
            this.renderConversation();
            if (error?.code === 'AI_TASK_CANCELLED') return;
            if (isRecoverableDocumentTaskError(error)) {
                this.onTaskStateChange?.(task.sourcePath, 'idle');
                this.showRecoverableFailure(error);
                return;
            }
            this.onTaskStateChange?.(task.sourcePath, 'error');
            const canConfigure = this.openAiSettings && Object.hasOwn(providerErrorKeys, error?.code);
            this.setStatus(withHttpStatus(t(getDocumentTaskErrorKey(error)), error?.status), 'error',
                canConfigure ? { action: 'ai-settings', label: t('setup.openAiSettings') } : null);
        } finally {
            if (!this.session.isCurrent(task)) return;
            this.setBusy(false);
            this.syncActions();
            this.syncComposer(true);
            if (this.pendingPath) {
                const nextPath = this.pendingPath;
                const shouldShow = this.pendingVisibility;
                this.pendingPath = '';
                this.pendingVisibility = false;
                this.loadDocument(nextPath);
                if (shouldShow) this.showForTab(false);
                else this.hideForTabSwitch();
            }
        }
    }

    /** 失败或取消时恢复尚未完成的提问，确保用户可以直接重试。 */
    restorePendingInstruction() {
        if (!this.pendingInstruction) return;
        this.inputInstruction = this.pendingInstruction;
        this.inputDrafts.set(this.currentDocumentId || this.currentPath, this.inputInstruction);
        const input = this.root?.querySelector('[name="instruction"]');
        if (input) input.value = this.inputInstruction;
    }

    /** 模型没有完成时保留正文和提问，提供轻提示及可操作的重试入口。 */
    showRecoverableFailure(error) {
        const refused = error?.code === 'AI_RESPONSE_REFUSED';
        const messageKey = refused ? 'aiFileTask.modelStopped' : error?.code === 'AI_IDLE_TIMEOUT' ? 'aiFileTask.idleTimeout' : 'aiFileTask.retryHint';
        this.setStatus(t(messageKey), 'info', refused ? null : { action: 'retry', label: t('aiFileTask.retry') });
    }

    /** 用输入框占位文字与无障碍名称提示续聊，不额外占用一行标题。 */
    syncComposer(focusInput = false) {
        const input = this.root?.querySelector('[name="instruction"]');
        if (input) {
            const label = this.result ? t('aiFileTask.refineInstruction') : t('aiFileTask.instruction');
            input.placeholder = label;
            input.setAttribute('aria-label', label);
        }
        const hint = this.root?.querySelector('[data-ref="request-hint"]');
        if (hint) {
            const shortcuts = t(this.result ? 'aiFileTask.refineHint' : 'aiFileTask.firstRunHint');
            hint.textContent = isImageFilePath(this.currentPath) ? `${t('aiFileTask.imageHint')} · ${shortcuts}` : shortcuts;
        }
        this.syncPreviewOptions();
        if (focusInput && this.isVisible && !this.pendingPath) input?.focus();
    }

    /** Refreshes HTML controls when the current pane changes between preview and source. */
    refreshPreviewMode(path) {
        if (!this.isVisible || path !== this.currentPath || !isEmbedFilePath(path)) return;
        this.syncComposer();
        this.renderConversation();
        this.syncActions();
    }

    /** Documents with extracted or visual content only support copying or opening the reply. */
    canEditSource() {
        return !isImageFilePath(this.currentPath) && !isPdfFilePath(this.currentPath)
            && (!isEmbedFilePath(this.currentPath) || this.getCurrentViewMode() === 'code');
    }

    /** Shows only the source controls that apply to the current preview. */
    syncPreviewOptions() {
        if (!this.root) return;
        const pdfOptions = this.root.querySelector('[data-ref="pdf-options"]');
        const htmlOptions = this.root.querySelector('[data-ref="html-options"]');
        const range = this.root.querySelector('[data-ref="pdf-range"]');
        const count = this.root.querySelector('[data-ref="pdf-page-count"]');
        const visual = this.root.querySelector('[data-ref="pdf-visual"]');
        const htmlMode = this.root.querySelector('[data-ref="html-mode"]');
        const path = this.currentPath;
        if (path !== this.previewOptionsPath) {
            this.previewOptionsPath = path;
            range.value = 'first';
            visual.checked = false;
            htmlMode.value = 'text';
            count.value = '5';
        }

        pdfOptions.hidden = !path || !isPdfFilePath(path);
        htmlOptions.hidden = !path || !isEmbedFilePath(path) || this.getCurrentViewMode() === 'code';
        count.hidden = range.value !== 'first';
        if (visual.checked) count.max = String(MAX_VISUAL_PDF_PAGES);
        else count.removeAttribute('max');

        pdfOptions.querySelectorAll('select, input').forEach(el => { el.disabled = this.isRunning; });
        htmlMode.disabled = this.isRunning;
        const hint = this.root.querySelector('[data-ref="request-hint"]');
        if ((!pdfOptions.hidden && visual.checked) || (!htmlOptions.hidden && htmlMode.value === 'visual')) {
            hint.textContent = t('aiFileTask.preview.visualHint');
        }
    }

    /** 读取当前选中的文稿或图片，文字文稿优先使用未保存的编辑器内容。 */
    async readCurrentInput(path = this.currentPath, preview = {}) {
        if (!isImageFilePath(path)) this.saveCurrentEditorContentToCache?.();
        if (this.untitledFileManager?.isUntitledPath?.(path)) {
            return { fileContent: this.untitledFileManager.getContent?.(path) || '' };
        }
        return readDocumentTaskInput(path, {
            fileService: this.fileService, getFileContent: this.getFileContent, readPreview: this.readPreview, preview,
        });
    }

    /** 把正在编辑的 Markdown 同步到组件状态。 */
    captureDraftEditor() {
        const editor = this.root?.querySelector('[data-ref="draft-editor"]');
        if (editor && this.result) this.result.content = editor.value;
    }

    /** 在预览和 Markdown 源文编辑之间切换。 */
    toggleEdit() {
        if (!this.result?.content || this.isRunning) return;
        this.captureDraftEditor();
        this.isEditing = !this.isEditing;
        this.persistCurrentResult();
        this.renderDraft();
        if (this.isEditing) this.root?.querySelector('[data-ref="draft-editor"]')?.focus();
    }

    /** 恢复模型生成前的上一版工作稿。 */
    undoResult() {
        if (!this.previousContent || !this.result || this.isRunning) return;
        const currentContent = this.result.content;
        this.result.content = this.previousContent;
        // 撤销的是聊天工作稿，不把另一稿的修改清单套到恢复后的正文上。
        if (this.messages.at(-1)) delete this.messages.at(-1).edits;
        this.previousContent = currentContent;
        this.persistCurrentResult();
        this.renderDraft();
        this.setStatus(t('aiFileTask.undoDone'), 'success');
    }

    /** 清空当前文档的工作稿与问答历史，开始一次新对话。 */
    startNewTask() {
        if (this.isRunning) return;
        if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
        this.persistTimer = null;
        this.resultStore.remove(this.currentPath);
        this.result = null;
        this.messages = [];
        this.inputInstruction = '';
        this.pendingInstruction = '';
        this.inputDrafts.delete(this.currentDocumentId || this.currentPath);
        this.initialInstruction = '';
        this.lastInstruction = '';
        this.previousContent = '';
        this.filename = '';
        this.isEditing = false;
        this.syncView();
        this.root?.querySelector('[name="instruction"]')?.focus();
    }

    /** 读取指定回复正文；最新回复优先同步编辑器，历史回复按消息索引读取。 */
    getReplyContent(message) {
        if (!message || message.dataset.ref === 'draft') {
            this.captureDraftEditor();
            return this.result?.content?.trim() || '';
        }
        const index = Number(message.dataset.messageIndex);
        const reply = Number.isInteger(index) ? this.messages[index] : null;
        return reply?.role === 'assistant' ? reply.content.trim() : '';
    }

    /** 复制消息原文；已提交但仍等待回答的提问也可复制，不读取气泡标签或按钮文字。 */
    getChatContent(message) {
        if (message?.dataset.role !== 'user') return this.getReplyContent(message);
        if (message.dataset.ref === 'pending-message') return this.pendingInstruction;
        const index = Number(message.dataset.messageIndex);
        const chat = Number.isInteger(index) ? this.messages[index] : null;
        return chat?.role === 'user' ? chat.content : '';
    }

    /** 将选中的回复插入当前活动编辑器。 */
    insertCurrentResult(message) {
        const content = this.getReplyContent(message);
        if (!content || typeof this.insertResult !== 'function') return;
        const inserted = this.insertResult(content);
        this.setStatus(
            inserted === false ? t('aiFileTask.error.insertUnavailable') : t('aiFileTask.inserted'),
            inserted === false ? 'error' : 'success',
        );
    }

    /** 将当前回复的局部提案或完整稿应用到源文档，任何匹配失败都不修改正文。 */
    applyReplyToDocument(message, replaceAll = false) {
        if (this.isRunning || typeof this.applyDocumentEdits !== 'function') return;
        const reply = (!message || message.dataset.ref === 'draft')
            ? this.messages.at(-1) : this.messages[Number(message.dataset.messageIndex)];
        try {
            const applied = this.applyDocumentEdits({
                path: this.currentPath,
                documentId: this.currentDocumentId,
                ...(replaceAll ? { replacement: this.getReplyContent(message) } : { edits: restoreDocumentEdits(reply?.edits) }),
            });
            this.setStatus(t(applied ? 'aiFileTask.editsApplied' : 'aiFileTask.editsUnchanged'), 'success');
        } catch (error) {
            const key = ['missing', 'ambiguous', 'overlap', 'differentDocument', 'unavailable', 'invalid'].includes(error.message)
                ? error.message : 'unavailable';
            this.setStatus(t('aiFileTask.editError.' + key), 'error');
        }
    }

    /** 将选中的回复打开为临时 Markdown 文档。 */
    async openResult(message) {
        const content = this.getReplyContent(message);
        if (!content || typeof this.openResultAsUntitled !== 'function') return;
        try {
            await this.openResultAsUntitled({
                content,
                filename: this.filename || createFallbackFilename(this.currentPath),
            });
        } catch {
            this.setStatus(t('aiFileTask.error.openResultFailed'), 'error');
        }
    }

    /** 复制选中的消息，反馈只显示在本条消息的复制按钮上。 */
    async copyResult(message, button = message?.querySelector('[data-action="copy-result"]')) {
        const content = this.getChatContent(message);
        if (!content) return;
        const sourcePath = this.currentPath;
        try {
            await navigator.clipboard.writeText(content);
            if (this.currentPath !== sourcePath) return;
            this.restoreCopyButton();
            if (button && this.root?.contains(button)) {
                this.copyFeedbackButton = button;
                button.classList.add('copy-success');
                button.innerHTML = copyButtonIcon({ success: true });
                this.copyFeedbackTimer = window.setTimeout(() => this.restoreCopyButton(), 1600);
            }
            this.setStatus(t('aiFileTask.copied'), 'success');
        } catch {
            if (this.currentPath === sourcePath) this.setStatus(t('aiFileTask.error.copyFailed'), 'error');
        }
    }

    /** 清理复制反馈定时器。 */
    clearCopyFeedback() {
        if (this.copyFeedbackTimer !== null) window.clearTimeout(this.copyFeedbackTimer);
        this.copyFeedbackTimer = null;
    }

    /** 恢复复制按钮默认图标。 */
    restoreCopyButton() {
        this.clearCopyFeedback();
        const button = this.copyFeedbackButton;
        this.copyFeedbackButton = null;
        if (!button) return;
        button.classList.remove('copy-success');
        button.innerHTML = copyButtonIcon();
    }

    /** 延迟持久化用户正在编辑的工作稿，减少连续输入的存储写入。 */
    schedulePersist() {
        if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
        this.persistTimer = window.setTimeout(() => {
            this.persistTimer = null;
            this.persistCurrentResult();
        }, 300);
    }

    /** 立即提交尚未落盘的工作稿编辑。 */
    flushPersist() {
        if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
        this.persistTimer = null;
        this.captureDraftEditor();
        this.persistCurrentResult();
    }

    /** 持久化当前文档的工作稿与完整问答历史。 */
    persistCurrentResult() {
        const content = this.result?.content?.trim();
        if (!this.currentPath || !content) return;
        // 已关闭文档的延迟持久化不得覆盖复用同一路径的新文档。
        if (this.getDocumentId(this.currentPath) !== this.currentDocumentId) return;
        // 工作稿允许用户编辑或撤销，下一轮历史与界面上的最新回答保持一致。
        const latest = this.messages.at(-1);
        if (latest?.role === 'assistant') latest.content = content;
        this.resultStore.set(this.currentPath, {
            documentId: this.currentDocumentId,
            content,
            initialInstruction: this.initialInstruction,
            lastInstruction: this.lastInstruction,
            previousContent: this.previousContent,
            filename: this.filename,
            messages: this.messages,
        });
    }

    /** 设置运行状态并锁定会与生成流程冲突的操作。 */
    setBusy(busy) {
        this.isRunning = busy;
        this.root?.classList.toggle('is-busy', busy);
        const processing = this.root?.querySelector('[data-ref="processing"]');
        if (processing) processing.hidden = !busy;
        if (busy) this.taskTimer.start();
        else this.taskTimer.stop();
        const runButton = this.root?.querySelector('[data-action="run"], [data-action="stop"]');
        if (runButton) {
            runButton.dataset.action = busy ? 'stop' : 'run';
            runButton.setAttribute('aria-label', t(busy ? 'aiFileTask.stop' : 'aiFileTask.run'));
            runButton.innerHTML = busy ? stopIcon() : sendIcon();
        }
        if (busy) {
            const label = processing?.querySelector('[data-ref="processing-label"]');
            if (label) label.textContent = t('aiFileTask.processingLabel');
        }
        this.root?.querySelectorAll('button, textarea').forEach(element => {
            if (['close', 'stop', 'copy-result', 'copy-message'].includes(element.dataset.action)) return;
            element.disabled = busy;
        });
        this.modelPicker?.setBusy(busy);
        this.syncPreviewOptions();
        if (busy) {
            this.setStatus('');
            this.getStatusBarController()?.setTask?.(t('aiFileTask.running'), () => this.stopTask());
        } else {
            this.getStatusBarController()?.setTask?.(null, null);
        }
    }

    /** 立即停止本轮生成，恢复提问和已有对话，保留侧栏以便继续发送。 */
    stopTask() {
        if (!this.isRunning) return;
        this.session.cancel();
        this.restorePendingInstruction();
        this.pendingInstruction = '';
        this.pendingPath = '';
        this.pendingVisibility = false;
        this.setBusy(false);
        this.onTaskStateChange?.(this.currentPath, 'idle');
        this.renderConversation();
        this.syncActions();
        this.syncComposer(true);
        this.setStatus(t('aiFileTask.stopped', { duration: formatTaskDuration(this.taskTimer.elapsed()) }));
    }

    /** 将操作状态显示在对话末尾，随消息滚动，不占用固定输入区域。 */
    setStatus(message, state = 'info', button = null) {
        const status = this.root?.querySelector('[data-ref="status"]');
        if (!status) return;
        const conversation = this.root.querySelector('[data-ref="conversation"]');
        const isAtBottom = conversation
            && conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight <= 2;
        status.textContent = message || '';
        status.dataset.state = state;
        status.hidden = !message;
        if (button) {
            const action = document.createElement('button');
            action.type = 'button';
            action.className = 'ai-file-task-sidebar__text-button';
            action.dataset.action = button.action;
            action.textContent = button.label;
            status.appendChild(action);
        }
        // 状态出现会增加时间线高度；只在用户已位于底部时继续跟随，保留历史阅读位置。
        if (isAtBottom) this.scrollConversationToBottom();
    }

    /** 关闭侧栏并停止接收当前请求结果。 */
    close() {
        this.flushPersist();
        if (this.isRunning && this.currentPath) {
            this.onTaskStateChange?.(this.currentPath, 'idle');
        }
        this.session.cancel();
        this.restorePendingInstruction();
        this.pendingInstruction = '';
        this.renderConversation();
        this.pendingPath = '';
        this.pendingVisibility = false;
        this.setBusy(false);
        this.modelPicker?.close();
        this.root?.classList.remove('is-visible');
        if (this.root) this.root.style.display = 'none';
        this.isVisible = false;
        document.getElementById('statusBarAiTask')?.classList.remove('is-active');
    }

    /** 销毁侧栏和全部事件监听。 */
    destroy() {
        this.flushPersist();
        this.session.cancel();
        this.taskTimer.stop();
        this.clearCopyFeedback();
        this.resizeCleanup?.();
        this.resizeCleanup = null;
        this.cleanups.forEach(cleanup => cleanup?.());
        this.cleanups = [];
        this.modelPicker?.destroy();
        this.modelPicker = null;
        this.root?.remove();
        this.root = null;
    }
}
