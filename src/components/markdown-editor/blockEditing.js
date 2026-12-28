import { closeHistory, redoDepth } from '@tiptap/pm/history';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';

const atomicBlocks = new Set(['mathBlock', 'videoBlock', 'mermaidBlock', 'csvBlock']);
const protectedBlocks = new Set([...atomicBlocks, 'table', 'codeBlock']);
const placeholder = '\u200B';

export const blockEditMeta = 'mark2BlockEdit';

// 只记住本次编辑中由一段正文拆出的分割线。撤销/重做会复用节点，
// 从磁盘读入的 --- 或本来就分段的两段正文没有这个标记。
const splitRules = new WeakMap();

export function rememberRuleSplit(rule, breaks) {
    if (rule?.type.name === 'horizontalRule') splitRules.set(rule, breaks);
}

export function deleteRule(tr, from, backward = true) {
    const $rule = tr.doc.resolve(from);
    const rule = $rule.nodeAfter;
    if (rule?.type.name !== 'horizontalRule') return false;
    const to = from + rule.nodeSize;
    const breaks = splitRules.get(rule);
    const left = $rule.nodeBefore;
    const right = tr.doc.resolve(to).nodeAfter;
    closeHistory(tr);
    if (breaks && left?.type.name === 'paragraph' && right?.type.name === 'paragraph') {
        // 只替换两个段落的边界，保留插入后两边新写的内容。
        tr.replaceWith(from - 1, to + 1, breaks);
        tr.setSelection(TextSelection.create(tr.doc, from - 1 + (backward ? breaks.size : 0)));
    } else {
        tr.delete(from, to);
    }
    tr.scrollIntoView();
    return true;
}

/** 让菜单插入与前一轮连续打字分别撤销。 */
export function beginBlockEdit({ tr }) {
    closeHistory(tr).setMeta(blockEditMeta, true);
    return true;
}

function isBlank(node) {
    return !node.content.size || (node.childCount === 1 && node.firstChild.text === placeholder);
}

function inTableCell($cursor) {
    return $cursor.depth > 1 && ['cell', 'header_cell'].includes($cursor.node(-1).type.spec.tableRole);
}

// 文首插入带原生控件的不可编辑对象时，浏览器可能复用旧空段的
// DOM 光标却不再发送 beforeinput。只重新定位本编辑器内的折叠选区。
function syncFirstBlockCaret(view) {
    if (view.isDestroyed || view.composing || !view.hasFocus()) return;
    const { doc, selection } = view.state;
    if (doc.childCount !== 2 || !['csvBlock', 'videoBlock'].includes(doc.firstChild.type.name) ||
        selection.$cursor?.parent !== doc.lastChild || doc.lastChild.content.size) return;
    const native = view.dom.ownerDocument.getSelection();
    if (!native?.isCollapsed || !view.dom.contains(native.anchorNode)) return;
    const { node, offset } = view.domAtPos(selection.from);
    native.collapse(node, offset);
}

export function createBlockEditingPlugin() {
    return new Plugin({
        appendTransaction: appendBlockEditingTransaction,
        view: () => ({
            update(view, previous) {
                if (view.state.doc.firstChild !== previous.doc.firstChild) syncFirstBlockCaret(view);
            },
        }),
        props: {
            handleDOMEvents: {
                focus(view) {
                    // 菜单或对话框插入时，焦点在事务完成后才回到编辑器。
                    queueMicrotask(() => syncFirstBlockCaret(view));
                    return false;
                },
            },
        },
    });
}

/** 仅处理新插入的块。加载、历史回放、用户主动选中对象时保留选区。 */
function appendBlockEditingTransaction(transactions, oldState, state) {
    const { doc, selection, schema } = state;
    const { $cursor, node } = selection;
    const last = transactions.at(-1);
    const inserted = last.docChanged && (last.isGeneric || last.getMeta(blockEditMeta) || last.getMeta('paste'));

    if (inserted && node && atomicBlocks.has(node.type.name) && selection.to === doc.content.size &&
        last.mapping.invert().mapResult(selection.from).deleted) {
        // 插入的原子块仍被选中时，下一次打字会覆盖它。新段与插入一起撤销。
        const tr = state.tr.insert(selection.to, schema.nodes.paragraph.create());
        return tr.setSelection(TextSelection.create(tr.doc, selection.to + 1));
    }

    if (!$cursor) return null;
    const inCode = $cursor.parent.type.name === 'codeBlock';
    const inCell = $cursor.parent.type.name === 'paragraph' && inTableCell($cursor);
    if (!inCell && !inCode) return null;
    // 撤销和重做已经恢复了当时的光标与占位状态，不要再次改写它们。
    if (!inserted && last.docChanged && last.selectionSet && redoDepth(oldState) !== redoDepth(state)) return null;

    // 由插入动作产生的收尾段落和占位符必须一起撤销，否则撤销会在正文多留一行。
    const tr = state.tr;
    if (inserted && $cursor.node(1) === doc.lastChild && ['table', 'codeBlock'].includes(doc.lastChild.type.name)) {
        tr.insert(doc.content.size, schema.nodes.paragraph.create());
    }
    // 空单元格和代码块只在光标进入时补输入法占位。删除后不回填，不遍历整张表。
    if (!$cursor.parent.content.size && doc.content.size >= oldState.doc.content.size &&
        (!selection.eq(oldState.selection) || transactions.some(t => t.docChanged))) {
        if (!inserted) tr.setMeta('addToHistory', false);
        tr.insert($cursor.pos, schema.text(placeholder));
    }
    return tr.docChanged ? tr : null;
}

function selectBlock(view, from) {
    const tr = view.state.tr;
    view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, from)).scrollIntoView());
    return true;
}

/** 首格开头或末格结尾才可选整表。表格内部不跨单元格删除。 */
function atTableEdge($cursor, backward) {
    if ($cursor.depth < 4 || $cursor.node(-3).type.name !== 'table') return false;
    for (let depth = $cursor.depth - 1; depth >= $cursor.depth - 3; depth--) {
        if ($cursor.index(depth) !== (backward ? 0 : $cursor.node(depth).childCount - 1)) return false;
    }
    return true;
}

function exitEmptyCode(view, $cursor) {
    const { state } = view;
    const from = $cursor.before();
    const to = $cursor.after();
    const next = state.doc.resolve(to).nodeAfter;
    const tr = closeHistory(state.tr);
    // 已有收尾空段时直接移入，避免在正文末尾多留一行。
    if (next?.type.name === 'paragraph' && !next.content.size) tr.delete(from, to);
    else tr.replaceWith(from, to, state.schema.nodes.paragraph.create());
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView());
    return true;
}

/** 只处理普通删除键和直接相邻的同级块，跨段选区及输入法交给编辑器。 */
export function handleBlockDeletion(view, event, editor) {
    const backward = event.key === 'Backspace';
    if ((!backward && event.key !== 'Delete') || event.defaultPrevented ||
        event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
        !view.editable || view.composing || event.isComposing || event.keyCode === 229) return false;

    const { state } = view;
    const { $cursor, node: selected } = state.selection;
    if (selected?.type.name === 'horizontalRule') {
        const tr = state.tr;
        deleteRule(tr, state.selection.from, backward);
        view.dispatch(tr);
        return true;
    }
    if (selected && protectedBlocks.has(selected.type.name)) {
        // 长按退格产生的重复事件不能代替用户再次确认。
        if (event.repeat) return true;
        view.dispatch(closeHistory(state.tr).deleteSelection().scrollIntoView());
        return true;
    }
    if (!$cursor) return false;
    const parent = $cursor.parent;
    if (parent.type.name === 'codeBlock' && isBlank(parent)) {
        if (backward && editor.can().undoInputRule()) return false;
        return exitEmptyCode(view, $cursor);
    }
    if (!['paragraph', 'heading'].includes(parent.type.name)) return false;
    const atEdge = $cursor.parentOffset === (backward ? 0 : parent.content.size);
    if ((atEdge || isBlank(parent)) && atTableEdge($cursor, backward)) {
        return selectBlock(view, $cursor.before($cursor.depth - 3));
    }
    if (parent.content.size && isBlank(parent) && inTableCell($cursor)) return true;
    if (!atEdge) return false;

    const edge = state.doc.resolve(backward ? $cursor.before() : $cursor.after());
    const node = backward ? edge.nodeBefore : edge.nodeAfter;
    // 文末空段后没有可删内容，避免 Delete 反向选中或进入上一个块。
    if (!backward && !node && edge.depth === 0 && !parent.content.size) {
        const previous = state.doc.resolve($cursor.before()).nodeBefore;
        return previous?.type.name === 'horizontalRule' || protectedBlocks.has(previous?.type.name);
    }
    if (!node || (node.type.name !== 'horizontalRule' && !protectedBlocks.has(node.type.name))) return false;
    // 手输 --- 后的第一次退格仍由 TipTap 还原输入。
    if (backward && editor.can().undoInputRule()) return false;

    const from = backward ? edge.pos - node.nodeSize : edge.pos;
    if (node.type.name === 'horizontalRule') {
        const tr = state.tr;
        deleteRule(tr, from, backward);
        view.dispatch(tr);
        return true;
    }
    if (!(node.type.name === 'codeBlock' && isBlank(node))) {
        return selectBlock(view, from);
    }
    view.dispatch(closeHistory(state.tr).delete(from, from + node.nodeSize).scrollIntoView());
    return true;
}
