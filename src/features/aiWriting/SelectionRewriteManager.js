/** 冻结 AI 写作的目标范围，并执行选区改写、选区翻译和逐段全文翻译。 */
import { t } from '../../i18n/index.js';
import { createLogger } from '../../core/diagnostics/Logger.js';
import { buildSelectionRewriteContext, requestSelectionRewrite } from './AiWritingService.js';
import { createSelectionRewritePlugin, selectionRewritePluginKey } from './SelectionRewritePlugin.js';
import { collectDocumentTranslationTargets } from './TranslationInsertion.js';
import { buildDocumentTranslationContext, rememberRecentTranslations } from './TranslationContext.js';
import { getTranslationLanguage } from '../../modules/translator/translationLanguages.js';
import { translate, translateBatch } from '../../modules/translator/translator.js';
import { takeTranslationBatch, TranslationBatchSizeError } from '../../modules/translator/translationBatch.js';

const logger = createLogger('selection-rewrite');
const RESULT_STATUS_DURATION_MS = 2200;

/**
 * AI 改写和翻译共用工具栏入口及编辑器状态提示。
 */
export class SelectionRewriteManager {
    /** 注入编辑器与文档读写动作，翻译结果继续使用原有的 Markdown 插入链路。 */
    constructor({
        editor,
        viewElement,
        getMarkdown,
        getSelectedMarkdown,
        getRangeMarkdown,
        replaceRangeWithMarkdown,
        insertTranslationAfterRange,
        insertDocumentTranslations,
        serializeMarkdown,
        canTranslateDocument = () => true,
        isDocumentLocked = () => false,
        acquireDocumentLock = () => () => {},
        onInspiration,
    }) {
        this.editor = editor;
        this.viewElement = viewElement;
        this.getMarkdown = getMarkdown;
        this.getSelectedMarkdown = getSelectedMarkdown;
        this.getRangeMarkdown = getRangeMarkdown;
        this.replaceRangeWithMarkdown = replaceRangeWithMarkdown;
        this.insertTranslationAfterRange = insertTranslationAfterRange;
        this.insertDocumentTranslations = insertDocumentTranslations;
        this.serializeMarkdown = serializeMarkdown;
        this.canTranslateDocument = canTranslateDocument;
        this.acquireDocumentLock = acquireDocumentLock;
        this.onInspiration = onInspiration;
        this.selectionRange = null;
        this.requestSeq = 0;
        this.statusTimer = null;
        this.isDocumentTranslationRunning = false;
        this.translationProgress = null;
        this.releaseDocumentLock = null;
        this.plugin = createSelectionRewritePlugin({ onCancel: () => this.cancel(), isDocumentLocked });
    }

    setup() {
        this.editor?.registerPlugin?.(this.plugin);
    }

    destroy() {
        this.cancel();
        try {
            this.editor?.unregisterPlugin?.(selectionRewritePluginKey);
        } catch (_) {}
    }

    getCurrentSelectionRange() {
        const state = this.editor?.state;
        const view = this.editor?.view;
        const selection = state?.selection;
        if (!state || !view || view.isDestroyed || !selection || selection.empty) return null;
        const selectedText = state.doc.textBetween(selection.from, selection.to, '\n', '\n').trim();
        if (!selectedText) return null;
        return { from: selection.from, to: selection.to };
    }

    executeForCurrentSelection(mode, targetLanguage = null) {
        const range = this.getCurrentSelectionRange();
        if (mode === 'translate' && this.editor?.state?.selection?.empty) return this.executeForDocument(targetLanguage);
        return this.executeForSelectionRange(mode, range, targetLanguage);
    }

    executeForSelectionRange(mode, range, targetLanguage = null) {
        if (!range) return false;
        const state = this.editor?.state;
        const view = this.editor?.view;
        if (!state || !view || view.isDestroyed) return false;
        const selectedText = state.doc.textBetween(range.from, range.to, '\n', '\n').trim();
        if (!selectedText) return false;
        if (this.isDocumentTranslationRunning || view.editable === false) return false;
        this.selectionRange = range;
        void this.execute(mode, getTranslationLanguage(targetLanguage)?.code ?? null);
        return true;
    }

    /**
     * 取消当前改写或翻译并清理编辑器内状态。
     * 后端请求可能仍会结束，但 requestSeq 会阻止旧结果写回文档。
     * @param {{discardDocumentProgress?:boolean}} options - 切换文件时清掉可继续的进度
     * @returns {void}
     */
    cancel({ discardDocumentProgress = false } = {}) {
        this.requestSeq += 1;
        this.selectionRange = null;
        this.isDocumentTranslationRunning = false;
        if (discardDocumentProgress) this.translationProgress = null;
        this.clearStatusTimer();
        this.dispatchStatus({ type: 'clear' });
        this.unlockDocument();
    }

    /** Releases this task's lock and allows editing in all bound views again. */
    unlockDocument() {
        const release = this.releaseDocumentLock;
        this.releaseDocumentLock = null;
        release?.();
    }

    /** 启动全文翻译。当前文档未修改时，可接着上次中断的位置继续。 */
    executeForDocument(targetLanguage = null) {
        const { state, view } = this.editor ?? {};
        if (!state || !view || view.isDestroyed || this.isDocumentTranslationRunning || !this.canTranslateDocument()) return false;
        const language = getTranslationLanguage(targetLanguage)?.code ?? null;
        const progress = this.translationProgress?.doc === state.doc && this.translationProgress.targetLanguage === language
            ? this.translationProgress
            : { doc: state.doc, targets: collectDocumentTranslationTargets(state.doc, this.serializeMarkdown),
                targetLanguage: language, completed: 0, offset: 0, recentTranslations: [] };
        this.translationProgress = progress;
        const requestId = ++this.requestSeq;
        this.selectionRange = null;
        this.clearStatusTimer();
        if (!progress.targets.length) {
            const position = state.selection.from;
            this.dispatchStatus({ scope: 'document', type: 'error', from: position, to: position, message: t('translator.error.empty') });
            this.scheduleStatusClear(requestId);
            return false;
        }
        const release = this.acquireDocumentLock();
        if (!release) return false;
        this.releaseDocumentLock = release;
        this.isDocumentTranslationRunning = true;
        void this.translateDocument(progress, requestId);
        view.focus();
        return true;
    }

    /** 分批请求与写入；容量或输出格式错误时，从已完成的位置缩小请求。 */
    async translateDocument(progress, requestId) {
        const total = progress.targets.length;
        let range;
        let inserted;
        logger.info('document-translation:start', { total, completed: progress.completed });
        try {
            while (progress.completed < total) {
                const batch = takeTranslationBatch(progress.targets, progress.completed, progress.paragraphLimit);
                const anchor = batch[0].from - 1 + progress.offset;
                range = { from: anchor, to: anchor };
                if (this.editor?.state?.doc !== progress.doc || !this.canTranslateDocument()) {
                    throw new Error(t('aiWriting.error.documentChanged'));
                }
                const first = progress.completed + 1;
                const last = progress.completed + batch.length;
                this.showDocumentTranslationStatus({
                    ...range,
                    type: 'loading',
                    message: t('aiWriting.translateDocumentProgress', { current: first === last ? first : `${first}–${last}`, total }),
                });
                let translations;
                try {
                    const context = buildDocumentTranslationContext(
                        progress.targets, progress.completed, batch.length, progress.recentTranslations,
                    );
                    translations = await translateBatch(batch.map(item => item.markdown), context, progress.targetLanguage);
                } catch (error) {
                    if (requestId !== this.requestSeq) return;
                    if (!(error instanceof TranslationBatchSizeError) || batch.length < 2) throw error;
                    progress.paragraphLimit = Math.ceil(batch.length / 2);
                    continue;
                }
                if (requestId !== this.requestSeq) return;
                if (this.editor?.state?.doc !== progress.doc || !this.canTranslateDocument()) {
                    throw new Error(t('aiWriting.error.documentChanged'));
                }
                inserted = this.insertDocumentTranslations?.(batch.map((item, index) => ({
                    insertAt: item.insertAt + progress.offset, translation: translations[index],
                    targetLanguage: progress.targetLanguage,
                    sourceTable: item.sourceTable,
                })));
                if (!inserted) throw new Error(t('aiWriting.error.translationInsert'));
                progress.doc = this.editor.state.doc;
                progress.offset += inserted.addedSize;
                progress.completed += batch.length;
                progress.recentTranslations = rememberRecentTranslations(progress.recentTranslations, translations);
            }
            this.translationProgress = null;
            this.showDocumentTranslationStatus({
                from: inserted.from,
                to: inserted.to,
                type: 'success',
                message: t('aiWriting.translateDocumentDone', { total }),
            });
            this.scheduleStatusClear(requestId);
            logger.info('document-translation:success', { total });
        } catch (error) {
            if (requestId !== this.requestSeq) return;
            const position = this.editor?.state?.selection?.from ?? 0;
            const sameDocument = this.editor?.state?.doc === progress.doc;
            if (!sameDocument) this.translationProgress = null;
            const failedRange = sameDocument ? range : { from: position, to: position };
            this.dispatchStatus({
                ...failedRange,
                scope: 'document',
                type: 'error',
                message: t('aiWriting.translateDocumentInterrupted', {
                    completed: progress.completed, total, reason: error?.message || t('translator.error.unknown'),
                }),
            });
            this.scheduleStatusClear(requestId);
            logger.warn('document-translation:failed', { completed: progress.completed, total, error });
        } finally {
            if (requestId === this.requestSeq) {
                this.isDocumentTranslationRunning = false;
                this.unlockDocument();
            }
        }
    }

    /** 在批次前显示独立进度提示，滚动时保留编辑器选区。 */
    showDocumentTranslationStatus(status) {
        this.dispatchStatus({ ...status, scope: 'document' });
        this.editor.view.dom?.querySelector('[data-selection-rewrite-widget]')
            ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    async execute(mode, targetLanguage = null) {
        if (!this.selectionRange || !this.editor?.state) return;
        if (mode === 'inspiration') {
            this.onInspiration?.({ ...this.selectionRange });
            this.selectionRange = null;
            return;
        }
        const requestId = ++this.requestSeq;
        const { from, to } = this.selectionRange;
        const sourceDoc = this.editor.state.doc;
        const sourceText = sourceDoc.textBetween(from, to, '\n', '\n');
        const selectedMarkdown = this.getRangeMarkdown?.(from, to)
            || this.getSelectedMarkdown?.()
            || this.editor.state.doc.textBetween(from, to, '\n', '\n');
        const context = buildSelectionRewriteContext(
            this.editor.state,
            selectedMarkdown,
            this.getMarkdown?.() || '',
            { from, to },
        );
        this.clearStatusTimer();
        this.dispatchStatus({
            type: 'loading',
            from,
            to,
            message: t(mode === 'translate' ? 'aiWriting.translating' : 'aiWriting.working'),
        });
        logger.info('request:start', { mode, selectionLength: sourceText.length });

        try {
            const result = mode === 'translate'
                ? await translate(context.selectedText, {
                    before: context.beforeSelection, after: context.afterSelection, outline: context.outline,
                }, targetLanguage)
                : await requestSelectionRewrite(mode, context);
            if (requestId !== this.requestSeq) return;
            const currentDoc = this.editor?.state?.doc;
            if (!currentDoc?.eq?.(sourceDoc)) {
                throw new Error(t('aiWriting.error.documentChanged'));
            }
            const insertedRange = mode === 'translate'
                ? this.insertTranslationAfterRange?.(from, to, result, targetLanguage)
                : this.replaceRangeWithMarkdown?.(from, to, result);
            if (mode === 'translate' && !insertedRange) {
                throw new Error(t('aiWriting.error.translationInsert'));
            }
            const resultFrom = insertedRange?.from ?? from;
            const resultTo = insertedRange?.to ?? Math.min(from + result.length, this.editor.state.doc.content.size);
            this.dispatchStatus({
                type: 'success',
                from: resultFrom,
                to: resultTo,
                message: t(mode === 'translate' ? 'aiWriting.translationDone' : 'aiWriting.done'),
            });
            this.scheduleStatusClear(requestId);
            logger.info('request:success', { mode, outputLength: result.length });
            this.selectionRange = null;
        } catch (error) {
            if (requestId !== this.requestSeq) return;
            const pluginState = selectionRewritePluginKey.getState(this.editor?.state);
            this.dispatchStatus({
                type: 'error',
                from: pluginState?.from ?? from,
                to: pluginState?.to ?? to,
                message: error?.message || t(mode === 'translate' ? 'translator.error.unknown' : 'aiWriting.error'),
            });
            this.scheduleStatusClear(requestId);
            logger.warn('request:failed', { mode, error });
        } finally {
            if (requestId === this.requestSeq) this.selectionRange = null;
        }
    }

    /**
     * 向选区状态插件派发 UI 状态。
     * @param {object} meta - selectionRewritePluginKey transaction meta
     * @returns {void}
     */
    dispatchStatus(meta) {
        const view = this.editor?.view;
        if (!view || view.isDestroyed) return;
        view.dispatch(view.state.tr.setMeta(selectionRewritePluginKey, meta));
    }

    /** 清理延迟隐藏计时器。 */
    clearStatusTimer() {
        if (this.statusTimer !== null) {
            clearTimeout(this.statusTimer);
            this.statusTimer = null;
        }
    }

    /**
     * 成功或失败提示短暂停留后自动清理。
     * @param {number} requestId - 当前请求序号
     */
    scheduleStatusClear(requestId) {
        this.clearStatusTimer();
        this.statusTimer = setTimeout(() => {
            this.statusTimer = null;
            if (requestId === this.requestSeq) this.dispatchStatus({ type: 'clear' });
        }, RESULT_STATUS_DURATION_MS);
    }
}
