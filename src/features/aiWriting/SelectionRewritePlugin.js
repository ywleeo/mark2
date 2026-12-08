import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isAllowedTranslationWrite } from './TranslationEditLock.js';
import { createAiWorkStatus } from '../../components/AiWorkStatus.js';

export const selectionRewritePluginKey = new PluginKey('selectionRewrite');

/**
 * 创建选区改写状态提示，避免异步请求期间原文看起来毫无反应。
 * @param {{onCancel?:Function}} handlers - 交互回调
 * @returns {Plugin} ProseMirror 插件
 */
export function createSelectionRewritePlugin({ onCancel, isDocumentLocked = () => false } = {}) {
    /** Recognizes both a local document job and a lock held by another view. */
    const isLocked = state => {
        const status = selectionRewritePluginKey.getState(state);
        return isDocumentLocked() || (status?.scope === 'document' && status.status === 'loading');
    };
    return new Plugin({
        key: selectionRewritePluginKey,
        state: {
            init: () => ({ status: 'idle', from: null, to: null, message: '' }),
            apply(tr, value) {
                const meta = tr.getMeta(selectionRewritePluginKey);
                if (meta?.type === 'clear') {
                    return { status: 'idle', from: null, to: null, message: '' };
                }
                if (['loading', 'success', 'error'].includes(meta?.type)) {
                    return {
                        status: meta.type,
                        from: meta.from,
                        to: meta.to,
                        ...(meta.scope ? { scope: meta.scope } : {}),
                        message: meta.message || '',
                    };
                }
                if (value.status !== 'idle' && value.from != null && value.to != null) {
                    return {
                        ...value,
                        from: tr.mapping.map(value.from, 1),
                        to: tr.mapping.map(value.to, -1),
                    };
                }
                return value;
            },
        },
        /** Prevents local edits, including commands that bypass contenteditable. */
        filterTransaction(transaction, state) {
            return !transaction.docChanged || !isLocked(state) || isAllowedTranslationWrite(transaction);
        },
        props: {
            editable: state => !isLocked(state),
            attributes: state => isLocked(state) ? { 'aria-readonly': 'true', tabindex: '0' } : {},
            decorations(state) {
                const value = selectionRewritePluginKey.getState(state);
                if (!value || value.status === 'idle' || value.from == null || value.to == null) {
                    return DecorationSet.empty;
                }

                const from = Math.max(0, Math.min(value.from, state.doc.content.size));
                const to = Math.max(from, Math.min(value.to, state.doc.content.size));
                const decorations = [];
                const isDocument = value.scope === 'document';
                if (!isDocument && from < to) {
                    decorations.push(Decoration.inline(from, to, {
                        class: `selection-rewrite-range selection-rewrite-range--${value.status}`,
                    }));
                }
                decorations.push(Decoration.widget(isDocument ? from : to, () => createSelectionRewriteStatus(value), {
                    side: isDocument ? -1 : 1,
                    ignoreSelection: true,
                }));
                return DecorationSet.create(state.doc, decorations);
            },
            handleDOMEvents: {
                /** Handles Esc even when ProseMirror has made the view read-only. */
                keydown(view, event) {
                    const value = selectionRewritePluginKey.getState(view.state);
                    if (value?.status !== 'loading' || event.key !== 'Escape') return false;
                    event.preventDefault();
                    onCancel?.();
                    return true;
                },
            },
        },
    });
}

/**
 * 创建紧邻改写选区的状态胶囊。
 * @param {{status:string,message:string}} value - 当前改写状态
 * @returns {HTMLElement} 状态节点
 */
function createSelectionRewriteStatus(value) {
    const isDocument = value.scope === 'document';
    const status = createAiWorkStatus(value.message, {
        activity: value.status === 'loading' ? 'working' : value.status,
        inline: !isDocument,
    });
    const widget = isDocument ? document.createElement('div') : status;
    if (isDocument) {
        widget.className = 'document-translation-status';
        widget.appendChild(status);
    }
    widget.setAttribute('contenteditable', 'false');
    widget.setAttribute('data-selection-rewrite-widget', 'true');
    return widget;
}
