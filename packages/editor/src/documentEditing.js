import { TextSelection } from '@tiptap/pm/state';
import { createTable } from '@tiptap/extension-table';
import { beginBlockEdit, continueAfter, rememberSplit } from './blockEditing.js';

export const levels = [1, 2, 3, 4, 5, 6];
export const styles = ['paragraph', 'quote', 'unorderedList', 'orderedList', 'taskList', 'codeBlock'];
export const insertions = ['table', 'image', 'horizontalRule', 'mathBlock', 'codeBlock', 'quote', 'taskList', 'unorderedList'];

// 文件选择和公式输入可跨越多次焦点切换。只向打开菜单时的文稿及选区写入。
export function captureActionTarget(getContext, getManager) {
    const { paneId, documentPath, viewMode } = getContext();
    const { editorInstance: editor, editorType } = getManager();
    const rich = editorType === 'tiptap';
    const { doc, selection } = rich ? editor.state : {};
    const editable = rich && editor.isEditable;
    function sameDocument() {
        const current = getContext();
        const manager = getManager();
        return current.documentPath === documentPath && current.viewMode === viewMode
            && current.paneId === paneId && editor === manager?.editorInstance
            && manager.editorType === editorType && !editor.isDestroyed
            && (!rich || (editor.state.doc === doc && editor.isEditable === editable));
    }
    const valid = () => sameDocument() && (!rich || editor.state.selection.eq(selection));
    // WebView 可能在右键菜单打开后同步系统光标。仅恢复同一版本文稿中的右键插入点。
    function restoreCursor() {
        if (!selection?.$cursor || !editable || !sameDocument()) return false;
        if (!editor.state.selection.eq(selection)) editor.commands.setTextSelection(selection.from);
        return valid();
    }
    return { valid, sameDocument, restoreCursor, documentPath, editor, rich, doc, selection, editable };
}

export function currentStyle(editor) {
    const block = editor.state.selection.$from.parent;
    if (block.type.name === 'heading') return 'heading' + block.attrs.level;
    if (block.type.name === 'codeBlock') return 'codeBlock';
    if (editor.isActive('taskList')) return 'taskList';
    if (editor.isActive('orderedList')) return 'orderedList';
    if (editor.isActive('bulletList')) return 'unorderedList';
    return editor.isActive('blockquote') ? 'quote' : 'paragraph';
}

// 选级是确定性操作。换成引用、列表时也要去掉原来的标题语义。
export function changeStyle(editor, style) {
    if (style === currentStyle(editor)) return;
    const chain = editor.chain().focus().command(beginBlockEdit);
    if (!editor.isActive('heading') || !style.startsWith('heading')) chain.clearNodes();
    if (style.startsWith('heading')) chain.setHeading({ level: Number(style.slice(-1)) });
    else applyStyle(chain, style);
    chain.run();
}

function applyStyle(chain, style) {
    switch (style) {
        case 'quote': return chain.setBlockquote();
        case 'unorderedList': return chain.toggleBulletList();
        case 'orderedList': return chain.toggleOrderedList();
        case 'taskList': return chain.toggleTaskList();
        case 'codeBlock': return chain.setCodeBlock();
        case 'paragraph': return chain.setParagraph();
    }
}

// 正文以右键光标为界。块本身已换行，只替代紧邻的换行符，保留两侧的文字和标记。
function cursorCut($cursor) {
    const from = $cursor.pos - ($cursor.nodeBefore?.type.name === 'hardBreak' ? 1 : 0);
    const to = $cursor.pos + ($cursor.nodeAfter?.type.name === 'hardBreak' ? 1 : 0);
    return { from, to };
}

function splitAtCursor(tr, $cursor) {
    const { from, to } = cursorCut($cursor);
    if (from !== to) tr.delete(from, to);
    const $cut = tr.doc.resolve(from);
    if (from === $cut.start()) return $cut.before();
    if (from === $cut.end()) return $cut.after();
    tr.split(from);
    return from + 1;
}

// 在同一笔事务内建立插入点和插入内容。取消对话框时不会留下空行。
export function prepareInsertion(mode, action) {
    return ({ tr }) => {
        const { $from } = tr.selection;
        beginBlockEdit({ tr });
        if (mode === 'below' || (mode === 'cursor' && action !== 'image')) {
            const pos = mode === 'below' ? $from.after() : splitAtCursor(tr, $from);
            tr.insert(pos, tr.doc.type.schema.nodes.paragraph.create());
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
        } else if (mode === 'slash') {
            tr.delete($from.start(), $from.end());
        }
        return true;
    };
}

export function insertBlock(editor, action, mode, payload) {
    // 对象、原段落边界和最终光标在同一笔事务里确定。保留普通行内图片命令。
    if (['codeBlock', 'mathBlock', 'table', 'image'].includes(action)
        && !(action === 'image' && mode === 'cursor') && editor.state.selection.$cursor) {
        const { tr, schema } = editor.state;
        const { $from } = tr.selection;
        beginBlockEdit({ tr });
        const replace = (mode === 'slash' || mode === 'here') && $from.parent.type.name === 'paragraph'
            && (mode === 'slash' || !$from.parent.content.size);
        const pos = replace ? $from.before() : mode === 'below' ? $from.after() : splitAtCursor(tr, $from);
        const $pos = tr.doc.resolve(pos);
        const node = action === 'table' ? createTable(schema, 3, 3, true)
            : action === 'image' ? schema.nodes.paragraph.create(null, schema.nodeFromJSON(payload))
            : schema.nodes[action].create(payload?.attrs);
        if ($pos.parent.canReplaceWith($pos.index(), $pos.index() + Number(replace), node.type)) {
            tr.replaceWith(pos, replace ? $from.after() : pos, node);
            const { from, to } = cursorCut($from);
            if (!replace && mode !== 'below' && from > $from.start() && to < $from.end()) {
                rememberSplit(tr.doc, pos, $from.doc.slice(from, to).content);
            }
            if (action === 'codeBlock' || action === 'table') {
                tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
            } else continueAfter(tr, pos, true);
            editor.view.dispatch(tr.scrollIntoView());
            // 让 WebView 同步到补位和收尾段落处理后的最终选区。
            if (editor.isInitialized && !editor.isDestroyed) editor.view.focus();
            return;
        }
    }
    const chain = editor.chain().focus().command(prepareInsertion(mode, action));
    if (action === 'table') chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
    else if (action === 'horizontalRule') {
        const { $from } = editor.state.selection;
        chain.setHorizontalRule();
        if (mode === 'cursor') {
            const { from, to } = cursorCut($from);
            if (from > $from.start() && to < $from.end()) {
                // split 在 from 处关闭前半段，其后紧跟新分割线。
                chain.command(({ tr }) => {
                    rememberSplit(tr.doc, from + 1, $from.doc.slice(from, to).content);
                    return true;
                });
            }
        }
    } else if (action === 'image' || action === 'mathBlock') chain.insertContent(payload);
    else applyStyle(chain, action);
    chain.run();
}

export function slashQuery(selection) {
    const cursor = selection.$cursor;
    if (!cursor || cursor.parent.type.name !== 'paragraph' || cursor.parentOffset !== cursor.parent.content.size) return null;
    const text = cursor.parent.textContent;
    return /^\/[^/\s]{0,24}$/.test(text) && text.length === cursor.parentOffset ? text.slice(1) : null;
}

export function matchesAction(query, label, id, aliases = '') {
    const term = query.toLowerCase().replace(/^(插入|添加|改为|改為|改|换成|變更為)/, '').replace(/\s/g, '');
    return (label + ' ' + id + ' ' + aliases).toLowerCase().replace(/\s/g, '').includes(term);
}
