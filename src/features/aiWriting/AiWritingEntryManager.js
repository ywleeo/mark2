import { t } from '../../i18n/index.js';
import { addClickHandler } from '../../utils/PointerHelper.js';
import { createAiWritingBadge } from './AiWritingBadge.js';
import { createLineGutterAnchor } from './AiWritingPositioning.js';
import { buildWritingIdeaContext, requestIdeaExpansion, requestWritingIdeas } from './AiWritingService.js';
import { trackWritingIdeasActivity } from './WritingIdeasActivity.js';
import { createAiWorkStatus, updateAiWorkStatus } from '../../components/AiWorkStatus.js';

/**
 * AI 写作入口管理器。
 * 负责光标行内提示、灵感面板，以及工具栏入口的上下文分流。
 */
export class AiWritingEntryManager {
    constructor({
        editor,
        getMarkdown,
        getSelectedMarkdown,
        getRangeMarkdown,
        markdownSerializer,
        inlineCompletionManager,
        insertTextAtCursor,
        insertMarkdownAtCursor,
        insertMarkdownAtPosition,
    }) {
        this.editor = editor;
        this.getMarkdown = getMarkdown;
        this.getSelectedMarkdown = getSelectedMarkdown;
        this.getRangeMarkdown = getRangeMarkdown;
        this.markdownSerializer = markdownSerializer;
        this.inlineCompletionManager = inlineCompletionManager;
        this.insertTextAtCursor = insertTextAtCursor;
        this.insertMarkdownAtCursor = insertMarkdownAtCursor;
        this.insertMarkdownAtPosition = insertMarkdownAtPosition;
        this.hintEl = null;
        this.panelEl = null;
        this.hintCleanups = [];
        this.panelCleanups = [];
        this.hintTimer = null;
        this.hintShowFrame = null;
        this.hintPositionFrame = null;
        this.scrollContainer = null;
        this.viewportResizeObserver = null;
        this.lastCompactHintPosition = null;
        this.requestSeq = 0;
        this.ideasRequest = null;
        this.expandedHintOpenedAt = 0;
        this.suppressedUntilSelectionChange = false;
        this.lastSelectionKey = '';
        this.cursorEntryEnabled = false;
        this.panelAnchor = null;
        this.panelInsertPosition = null;
        this.selectionUpdateHandler = () => this.handleEditorActivity();
        this.transactionHandler = ({ transaction }) => this.handleTransaction(transaction);
        this.keydownHandler = () => this.handleTyping();
        this.viewportChangeHandler = () => this.scheduleHintPositionUpdate();
        // 捕获 Esc，即使用户已把焦点移出编辑器或浮层也能取消。
        this.documentEscapeHandler = event => {
            if (event.key !== 'Escape' || !this.panelEl) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            this.hidePanel();
        };
        this.documentPointerHandler = (event) => {
            if (!this.ideasRequest && this.panelEl && !this.panelEl.contains(event.target) && !this.hintEl?.contains(event.target)) {
                this.hidePanel();
            }
            if (this.hintEl?.classList.contains('ai-writing-cursor-hint--expanded')
                && !this.hintEl.contains(event.target)) {
                if (Date.now() - this.expandedHintOpenedAt < 180) return;
                this.hideHint();
            }
        };
    }

    setup({ cursorEntry = false } = {}) {
        this.cursorEntryEnabled = Boolean(cursorEntry);
        if (this.cursorEntryEnabled) {
            this.editor?.on?.('selectionUpdate', this.selectionUpdateHandler);
            this.editor?.view?.dom?.addEventListener('keydown', this.keydownHandler, true);
        }
        this.editor?.on?.('transaction', this.transactionHandler);
        this.scrollContainer = this.getScrollContainer();
        this.scrollContainer?.addEventListener('scroll', this.viewportChangeHandler, { passive: true });
        if (this.scrollContainer && typeof ResizeObserver === 'function') {
            // sidebar 显隐、拖动及双栏切换都会改变编辑视口，统一由视口尺寸变化驱动重定位。
            this.viewportResizeObserver = new ResizeObserver(this.viewportChangeHandler);
            this.viewportResizeObserver.observe(this.scrollContainer);
        }
        document.addEventListener('scroll', this.viewportChangeHandler, true);
        window.addEventListener('resize', this.viewportChangeHandler);
        document.addEventListener('mousedown', this.documentPointerHandler, true);
        document.addEventListener('keydown', this.documentEscapeHandler, true);
    }

    destroy() {
        this.requestSeq += 1;
        this.clearHintTimer();
        if (this.cursorEntryEnabled) {
            this.editor?.off?.('selectionUpdate', this.selectionUpdateHandler);
            this.editor?.view?.dom?.removeEventListener('keydown', this.keydownHandler, true);
        }
        this.editor?.off?.('transaction', this.transactionHandler);
        this.scrollContainer?.removeEventListener('scroll', this.viewportChangeHandler);
        this.viewportResizeObserver?.disconnect();
        this.viewportResizeObserver = null;
        this.scrollContainer = null;
        document.removeEventListener('scroll', this.viewportChangeHandler, true);
        window.removeEventListener('resize', this.viewportChangeHandler);
        document.removeEventListener('mousedown', this.documentPointerHandler, true);
        document.removeEventListener('keydown', this.documentEscapeHandler, true);
        this.clearHintPositionFrame();
        this.hideHint({ immediate: true });
        this.hidePanel();
    }

    handleEditorActivity() {
        const key = this.getSelectionKey();
        if (key !== this.lastSelectionKey) {
            this.lastSelectionKey = key;
            this.suppressedUntilSelectionChange = false;
        }
        this.hideHintForEditorActivity();
        this.scheduleCursorHint();
    }

    handleTransaction(transaction) {
        if (transaction?.docChanged) {
            this.hideHintForEditorActivity();
            if (!this.ideasRequest) this.hidePanel();
            this.suppressedUntilSelectionChange = false;
        }
        if (this.cursorEntryEnabled) this.scheduleCursorHint();
    }

    handleTyping() {
        this.hideHintForEditorActivity();
        this.scheduleCursorHint();
    }

    getSelectionKey() {
        const selection = this.editor?.state?.selection;
        if (!selection) return '';
        return `${selection.from}:${selection.to}`;
    }

    clearHintTimer() {
        if (this.hintTimer) {
            clearTimeout(this.hintTimer);
            this.hintTimer = null;
        }
    }

    clearHintAnimationState() {
        if (this.hintShowFrame) {
            cancelAnimationFrame(this.hintShowFrame);
            this.hintShowFrame = null;
        }
    }

    /**
     * 清理滚动/窗口变化触发的定位帧。
     */
    clearHintPositionFrame() {
        if (this.hintPositionFrame) {
            cancelAnimationFrame(this.hintPositionFrame);
            this.hintPositionFrame = null;
        }
    }

    /**
     * 在滚动或窗口尺寸变化时刷新 AI 入口位置。
     */
    scheduleHintPositionUpdate() {
        if (!this.hintEl) return;
        this.clearHintPositionFrame();
        this.hintPositionFrame = requestAnimationFrame(() => {
            this.hintPositionFrame = null;
            if (this.hintEl) {
                this.positionHintElement(this.hintEl);
            }
        });
    }

    scheduleCursorHint() {
        if (!this.cursorEntryEnabled) return;
        this.clearHintTimer();
        const view = this.editor?.view;
        const selection = this.editor?.state?.selection;
        if (!view || view.isDestroyed || !view.hasFocus?.() || !selection?.empty || this.suppressedUntilSelectionChange) {
            if (this.hintEl?.classList.contains('ai-writing-cursor-hint--compact')) {
                this.hideHint();
            }
            return;
        }
        this.hintTimer = setTimeout(() => {
            this.hintTimer = null;
            this.showHintIfUseful();
        }, 0);
    }

    showHintIfUseful() {
        const view = this.editor?.view;
        const selection = this.editor?.state?.selection;
        if (!view || view.isDestroyed || !view.hasFocus?.() || !selection?.empty || this.panelEl) return;
        if (this.hintEl?.classList.contains('ai-writing-cursor-hint--expanded')) return;
        this.showHint();
    }

    showHint() {
        if (this.hintEl) {
            if (this.hintEl.classList.contains('ai-writing-cursor-hint--expanded')) return;
            this.positionHintElement(this.hintEl);
            return;
        }

        const hint = document.createElement('div');
        hint.className = 'ai-writing-cursor-hint ai-writing-cursor-hint--compact';
        const openActions = event => {
            event.preventDefault();
            event.stopPropagation();
            this.showActionHint();
        };
        hint.addEventListener('pointerdown', openActions);
        hint.addEventListener('mousedown', openActions);
        this.hintCleanups.push(() => {
            hint.removeEventListener('pointerdown', openActions);
            hint.removeEventListener('mousedown', openActions);
        });

        const trigger = createAiWritingBadge({
            tagName: 'button',
            className: 'ai-writing-cursor-hint__trigger',
            ariaLabel: t('toolbar.aiWriting'),
        });

        hint.append(trigger);
        document.body.appendChild(hint);
        this.hintEl = hint;
        this.positionHintElement(hint);
        this.revealCompactHint(hint);
    }

    showActionHint() {
        if (this.hintEl?.classList.contains('ai-writing-cursor-hint--expanded')) return;
        this.hideHint({ immediate: true });

        const hint = document.createElement('div');
        hint.className = 'ai-writing-menu ai-writing-cursor-hint--expanded';
        this.expandedHintOpenedAt = Date.now();
        this.bindHintPointerGuards(hint);

        const title = createAiWritingBadge({
            className: 'ai-writing-menu__title ai-writing-cursor-hint__title',
            text: t('aiWriting.title'),
        });

        const continueBtn = document.createElement('button');
        continueBtn.type = 'button';
        continueBtn.className = 'ai-writing-menu__button';
        continueBtn.textContent = t('aiWriting.continue');
        this.bindMenuButtonHover(continueBtn);
        this.hintCleanups.push(addClickHandler(continueBtn, () => {
            this.suppressedUntilSelectionChange = true;
            this.hideHint();
            this.inlineCompletionManager?.request(this.editor.view);
        }, { preventDefault: true }));

        const inspirationBtn = document.createElement('button');
        inspirationBtn.type = 'button';
        inspirationBtn.className = 'ai-writing-menu__button';
        inspirationBtn.textContent = t('aiWriting.inspiration');
        this.bindMenuButtonHover(inspirationBtn);
        this.hintCleanups.push(addClickHandler(inspirationBtn, () => {
            this.hideHint();
            this.openInspiration();
        }, { preventDefault: true }));

        hint.append(title, continueBtn, inspirationBtn);
        document.body.appendChild(hint);
        this.hintEl = hint;
        this.positionHintElement(hint);
        this.syncMenuButtonHoverState(hint);
    }

    hideHint({ immediate = false } = {}) {
        const hint = this.hintEl;
        const shouldAnimate = !immediate && hint?.classList.contains('ai-writing-cursor-hint--compact');
        this.clearHintAnimationState();
        this.hintCleanups.forEach(cleanup => cleanup?.());
        this.hintCleanups = [];
        this.hintEl = null;
        this.lastCompactHintPosition = null;

        if (!hint) return;
        if (shouldAnimate) {
            hint.classList.remove('is-visible');
            hint.classList.add('is-leaving');
            setTimeout(() => hint.remove(), 220);
            return;
        }
        hint.remove();
    }

    bindMenuButtonHover(button) {
        const show = () => button.classList.add('is-hovered');
        const hide = () => button.classList.remove('is-hovered');
        button.addEventListener('pointerenter', show);
        button.addEventListener('pointerleave', hide);
        button.addEventListener('blur', hide);
        this.hintCleanups.push(() => {
            button.removeEventListener('pointerenter', show);
            button.removeEventListener('pointerleave', hide);
            button.removeEventListener('blur', hide);
        });
    }

    syncMenuButtonHoverState(menu) {
        requestAnimationFrame(() => {
            if (this.hintEl !== menu) return;
            const hovered = document.querySelectorAll(':hover');
            const top = hovered[hovered.length - 1];
            menu.querySelectorAll('.ai-writing-menu__button').forEach(button => {
                button.classList.toggle('is-hovered', button === top || button.contains(top));
            });
        });
    }

    hideHintForEditorActivity() {
        if (this.hintEl?.classList.contains('ai-writing-cursor-hint--expanded')
            && Date.now() - this.expandedHintOpenedAt < 180) {
            return;
        }
        if (this.hintEl?.classList.contains('ai-writing-cursor-hint--expanded')) {
            this.hideHint();
        }
    }

    bindHintPointerGuards(hint) {
        const guard = event => {
            event.stopPropagation();
        };
        hint.addEventListener('mousedown', guard);
        hint.addEventListener('pointerdown', guard);
        hint.addEventListener('click', guard);
        this.hintCleanups.push(() => {
            hint.removeEventListener('mousedown', guard);
            hint.removeEventListener('pointerdown', guard);
            hint.removeEventListener('click', guard);
        });
    }

    positionElementAtCursor(element, { offsetY = 0, position = null, anchor = null } = {}) {
        if (!element || !this.editor?.view) return;
        try {
            if (anchor?.isConnected) {
                const anchorRect = anchor.getBoundingClientRect();
                const elementRect = element.getBoundingClientRect();
                const left = Math.max(10, Math.min(anchorRect.right - elementRect.width, window.innerWidth - elementRect.width - 10));
                const top = Math.max(10, Math.min(anchorRect.bottom + offsetY, window.innerHeight - elementRect.height - 10));
                element.style.left = `${left}px`;
                element.style.top = `${top}px`;
                return;
            }
            const pos = Number.isFinite(position) ? position : this.editor.state.selection.from;
            const coords = this.editor.view.coordsAtPos(pos, 1);
            const rect = element.getBoundingClientRect();
            const left = Math.max(10, Math.min(coords.left, window.innerWidth - rect.width - 10));
            const top = Math.max(10, Math.min(coords.bottom + offsetY, window.innerHeight - rect.height - 10));
            element.style.left = `${left}px`;
            element.style.top = `${top}px`;
        } catch {
            this.hideHint();
        }
    }

    positionHintElement(element) {
        if (!element) return;
        if (element.classList.contains('ai-writing-cursor-hint--compact')) {
            this.positionElementAtLineGutter(element);
            return;
        }
        this.positionElementAtLineGutter(element, { alignMenu: true });
    }

    positionElementAtLineGutter(element, { alignMenu = false } = {}) {
        if (!element || !this.editor?.view) return;
        try {
            const pos = this.editor.state.selection.from;
            const anchor = this.getLineGutterAnchor(pos);
            const rect = element.getBoundingClientRect();
            const viewportRect = this.getEditorViewportRect();
            if (!alignMenu && viewportRect && (anchor.bottom < viewportRect.top || anchor.top > viewportRect.bottom)) {
                element.style.visibility = 'hidden';
                return;
            }
            element.style.visibility = '';
            const left = alignMenu
                ? Math.max(10, Math.min(anchor.left + 24, window.innerWidth - rect.width - 10))
                : Math.max(10, Math.min(anchor.left, window.innerWidth - rect.width - 10));
            const lineMiddle = (anchor.top + anchor.bottom) / 2;
            const rawTop = alignMenu ? anchor.bottom + 6 : lineMiddle - rect.height / 2;
            const top = alignMenu
                ? Math.max(10, Math.min(rawTop, window.innerHeight - rect.height - 10))
                : rawTop;
            element.style.left = `${left}px`;
            element.style.top = `${top}px`;
            if (element.classList.contains('ai-writing-cursor-hint--compact')) {
                this.lastCompactHintPosition = { left, top };
            }
        } catch {
            this.hideHint();
        }
    }

    revealCompactHint(hint) {
        this.clearHintAnimationState();
        hint.classList.remove('is-visible', 'is-leaving');
        // 先让浏览器提交透明初始态，再切到可见态，避免插入 DOM 时直接显示。
        this.hintShowFrame = requestAnimationFrame(() => {
            this.hintShowFrame = requestAnimationFrame(() => {
                this.hintShowFrame = null;
                if (this.hintEl === hint) {
                    hint.classList.add('is-visible');
                }
            });
        });
    }

    getLineGutterAnchor(pos) {
        const lineCoords = this.getCaretLineCoords(pos);
        return createLineGutterAnchor(this.getEditorViewportRect(), lineCoords);
    }

    /**
     * 获取编辑器滚动视口，用于判断光标行是否还可见。
     */
    getEditorViewportRect() {
        return this.getScrollContainer()?.getBoundingClientRect?.() || null;
    }

    /**
     * 获取 Markdown 编辑区滚动容器。
     */
    getScrollContainer() {
        const dom = this.editor?.view?.dom;
        return dom?.closest?.('.view-pane.markdown-pane') || dom?.closest?.('.markdown-content') || dom?.parentElement || null;
    }

    getCaretLineCoords(pos) {
        const view = this.editor.view;
        const coords = view.coordsAtPos(pos, 1);
        const nextRect = this.getCharacterRect(pos);
        if (!nextRect) return coords;

        const nextIsBlockStart = this.isAtTextblockStart(pos)
            && nextRect.top > coords.top + 2;
        const nextIsVisualLineStart = nextRect.top > coords.top + 2
            && nextRect.left < coords.left - 8;
        if (!nextIsBlockStart && !nextIsVisualLineStart) return coords;

        return {
            top: nextRect.top,
            bottom: nextRect.bottom,
            left: nextRect.left,
            right: nextRect.right,
        };
    }

    isAtTextblockStart(pos) {
        const state = this.editor?.state;
        if (!state) return false;
        try {
            const $pos = state.doc.resolve(pos);
            if ($pos.parent?.isTextblock && $pos.parentOffset === 0) return true;

            let foundTextblockStart = false;
            state.doc.nodesBetween(pos, Math.min(state.doc.content.size, pos + 6), (node, nodePos) => {
                if (foundTextblockStart) return false;
                if (node.isTextblock && pos <= nodePos + 1) {
                    foundTextblockStart = true;
                    return false;
                }
                return true;
            });
            return foundTextblockStart;
        } catch {
            return false;
        }
    }

    getCharacterRect(pos) {
        const view = this.editor?.view;
        const state = this.editor?.state;
        if (!view || !state) return null;
        const textPosition = this.findNextDocumentTextPosition(pos);
        if (textPosition != null) {
            const rect = this.getDocumentTextRect(textPosition);
            if (rect) return rect;
        }

        let domPos;
        try {
            domPos = view.domAtPos(pos);
        } catch {
            return null;
        }
        const target = this.findNextTextPosition(domPos.node, domPos.offset);
        if (!target) return null;

        const range = document.createRange();
        range.setStart(target.node, target.offset);
        range.setEnd(target.node, target.offset + 1);
        const rect = Array.from(range.getClientRects()).find(item => item.width > 0 && item.height > 0);
        range.detach?.();
        return rect || null;
    }

    findNextDocumentTextPosition(pos) {
        const state = this.editor?.state;
        if (!state) return null;
        const from = Math.max(0, pos);
        const to = Math.min(state.doc.content.size, pos + 240);
        let result = null;

        state.doc.nodesBetween(from, to, (node, nodePos) => {
            if (result != null) return false;
            if (!node.isText || !node.text?.length) return true;
            const offset = Math.max(0, from - nodePos);
            if (offset >= node.text.length) return true;
            result = nodePos + offset;
            return false;
        });

        return result;
    }

    getDocumentTextRect(pos) {
        const view = this.editor?.view;
        if (!view) return null;
        let domPos;
        try {
            domPos = view.domAtPos(pos);
        } catch {
            return null;
        }
        const node = domPos.node;
        const offset = domPos.offset;
        if (node?.nodeType !== Node.TEXT_NODE || offset >= node.nodeValue.length) return null;

        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        const rect = Array.from(range.getClientRects()).find(item => item.width > 0 && item.height > 0);
        range.detach?.();
        return rect || null;
    }

    findNextTextPosition(node, offset) {
        if (!node) return null;
        if (node.nodeType === Node.TEXT_NODE && offset < node.nodeValue.length) {
            return { node, offset };
        }

        const root = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        if (!root) return null;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let textNode = null;
        while ((textNode = walker.nextNode())) {
            if (textNode.nodeValue) return { node: textNode, offset: 0 };
        }
        return null;
    }

    openForCurrentContext() {
        const selection = this.editor?.state?.selection;
        if (!selection) return;
        if (selection.empty) {
            this.showHint();
        } else {
            this.openInspiration();
        }
    }

    /** 打开灵感面板并跟踪本次请求，完成前只显示活动状态。 */
    async openInspiration({ range = null, anchor = null } = {}) {
        const state = this.editor?.state;
        if (!state || this.ideasRequest) return;
        const normalizedRange = Number.isFinite(range?.from) && Number.isFinite(range?.to)
            ? { from: range.from, to: range.to }
            : null;
        this.panelAnchor = anchor;
        this.panelInsertPosition = normalizedRange?.to ?? state.selection?.from ?? null;
        const requestId = ++this.requestSeq;
        const request = new AbortController();
        this.ideasRequest = request;
        this.hideHint();
        const panel = this.showPanel({ loading: true, trackIdeas: true });
        const status = panel.querySelector('.ai-work-status');
        const activity = trackWritingIdeasActivity(next => {
            if (requestId !== this.requestSeq || this.panelEl !== panel) return;
            updateAiWorkStatus(status, next, t(next === 'streaming' ? 'aiWriting.ideasStreaming' : 'aiWriting.ideasQuiet'));
            this.positionElementAtCursor(panel, {
                offsetY: 10, position: this.panelInsertPosition, anchor: this.panelAnchor,
            });
        });
        this.panelCleanups.push(() => activity.stop());
        try {
            const selected = normalizedRange
                ? this.getRangeMarkdown?.(normalizedRange.from, normalizedRange.to)
                : (state.selection.empty ? '' : this.getSelectedMarkdown?.());
            const context = buildWritingIdeaContext(state, selected || '', this.getMarkdown?.() || '', this.markdownSerializer, normalizedRange);
            const ideas = await requestWritingIdeas(context, { signal: request.signal, onActivity: () => activity.receive() });
            if (requestId !== this.requestSeq) return;
            if (!this.editor.state.doc.eq(state.doc)) throw new Error(t('aiWriting.error.documentChanged'));
            this.showPanel({ ideas, context });
        } catch (error) {
            if (requestId !== this.requestSeq) return;
            console.warn('[AiWriting] ideas failed', error);
            this.showPanel({ error: error?.message || t('aiWriting.error') });
        } finally {
            activity.stop();
            if (this.ideasRequest === request) this.ideasRequest = null;
        }
    }

    /** 渲染等待、失败或完整灵感列表。 */
    showPanel({ loading = false, trackIdeas = false, ideas = [], context = null, error = '' } = {}) {
        this.hidePanel(false);

        const panel = document.createElement('div');
        panel.className = 'ai-writing-inspiration-panel';
        panel.classList.toggle('ai-writing-inspiration-panel--pending', loading);
        panel.addEventListener('mousedown', event => {
            event.stopPropagation();
        });

        const header = document.createElement('div');
        header.className = 'ai-writing-inspiration-panel__header';

        const title = createAiWritingBadge({
            className: 'ai-writing-menu__title ai-writing-inspiration-panel__ai-label',
            text: t('aiWriting.title'),
        });

        const label = document.createElement('span');
        label.textContent = t('aiWriting.inspirationTitle');

        header.append(title, label);
        panel.appendChild(header);

        if (loading) {
            const loadingEl = createAiWorkStatus(t(trackIdeas ? 'aiWriting.ideasWaiting' : 'aiWriting.thinking'), {
                activity: trackIdeas ? 'waiting' : 'working',
            });
            panel.appendChild(loadingEl);
        } else if (error) {
            const errorEl = document.createElement('div');
            errorEl.className = 'ai-writing-inspiration-panel__status ai-writing-inspiration-panel__status--error';
            errorEl.textContent = error;
            panel.appendChild(errorEl);
        } else {
            ideas.forEach(idea => panel.appendChild(this.createIdeaItem(idea, context)));
        }

        document.body.appendChild(panel);
        this.panelEl = panel;
        this.positionElementAtCursor(panel, {
            offsetY: 10,
            position: this.panelInsertPosition,
            anchor: this.panelAnchor,
        });
        return panel;
    }

    createIdeaItem(idea, context) {
        const item = document.createElement('div');
        item.className = 'ai-writing-idea';

        const type = document.createElement('div');
        type.className = 'ai-writing-idea__type';
        type.textContent = t(`aiWriting.ideaType.${idea.type}`);

        const text = document.createElement('div');
        text.className = 'ai-writing-idea__text';
        text.textContent = idea.text;

        const actions = document.createElement('div');
        actions.className = 'ai-writing-idea__actions';

        const expand = document.createElement('button');
        expand.type = 'button';
        expand.textContent = t('aiWriting.expandIdea');
        this.panelCleanups.push(addClickHandler(expand, () => this.expandIdea(idea, context), { preventDefault: true }));

        const insert = document.createElement('button');
        insert.type = 'button';
        insert.textContent = t('aiWriting.insertIdea');
        this.panelCleanups.push(addClickHandler(insert, () => this.insertIdea(idea), { preventDefault: true }));

        actions.append(expand, insert);
        item.append(type, text, actions);
        return item;
    }

    /** 关闭面板时取消请求，替换面板时保留本轮请求的生命周期。 */
    hidePanel(cancelRequest = true) {
        if (cancelRequest) {
            this.requestSeq += 1;
            this.ideasRequest?.abort();
            this.ideasRequest = null;
        }
        this.panelCleanups.forEach(cleanup => cleanup?.());
        this.panelCleanups = [];
        this.panelEl?.remove();
        this.panelEl = null;
        if (cancelRequest) {
            this.panelAnchor = null;
            this.panelInsertPosition = null;
        }
    }

    /** 按选中的灵感续写，并沿用浮层的 Esc 取消行为。 */
    async expandIdea(idea, context) {
        if (this.ideasRequest) return;
        const requestId = ++this.requestSeq;
        const request = new AbortController();
        const doc = this.editor.state.doc;
        this.ideasRequest = request;
        this.showPanel({ loading: true });
        try {
            const text = await requestIdeaExpansion(idea.text, context, { signal: request.signal });
            if (requestId !== this.requestSeq) return;
            if (!this.editor.state.doc.eq(doc)) throw new Error(t('aiWriting.error.documentChanged'));
            this.inlineCompletionManager?.showSuggestion(
                text,
                this.panelInsertPosition ?? this.editor?.state?.selection?.from,
                context.currentFormat?.insertionMode || 'inline',
            );
            this.hidePanel(false);
        } catch (error) {
            if (requestId !== this.requestSeq) return;
            console.warn('[AiWriting] expand idea failed', error);
            this.showPanel({ error: error?.message || t('aiWriting.error') });
        } finally {
            if (this.ideasRequest === request) this.ideasRequest = null;
        }
    }

    insertIdea(idea) {
        const markdown = `\n\n> ${t('aiWriting.ideaPrefix')}${idea.text}\n\n`;
        if (Number.isFinite(this.panelInsertPosition) && typeof this.insertMarkdownAtPosition === 'function') {
            this.insertMarkdownAtPosition(markdown, this.panelInsertPosition);
        } else if (typeof this.insertMarkdownAtCursor === 'function') {
            this.insertMarkdownAtCursor(markdown);
        } else {
            this.insertTextAtCursor?.(markdown);
        }
        this.hidePanel();
    }
}
