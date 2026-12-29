import { NodeSelection, TextSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { TableMap, addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow } from '@tiptap/pm/tables';
import { beginBlockEdit, continueAfter, deleteObject, handleBlockDeletion } from './blockEditing.js';

const operations = { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow };

const highlight = new PluginKey('objectMenuCells');
export function tableHighlightPlugin() {
    return new Plugin({
        key: highlight,
        state: {
            init: () => DecorationSet.empty,
            apply(tr, previous) {
                return tr.docChanged ? DecorationSet.empty : tr.getMeta(highlight) ?? previous;
            },
        },
        props: { decorations: state => highlight.getState(state) },
    });
}

export function highlightCells(editor, target, axis) {
    if (editor.isDestroyed) return;
    const { state } = editor;
    const marks = [];
    if (target && state.doc.nodeAt(target.pos) === target.node) {
        const { map, top, left, pos, cell } = target;
        const range = axis === 'row' ? { left: 0, right: map.width, top, bottom: top + 1 }
            : { left, right: left + 1, top: 0, bottom: map.height };
        const cells = axis ? map.cellsInRect(range).map(offset => pos + 1 + offset) : [cell];
        for (const from of cells) {
            marks.push(Decoration.node(from, from + state.doc.nodeAt(from).nodeSize,
                { class: from === cell ? 'object-target' : 'object-range' }));
        }
    }
    editor.view.dispatch(state.tr.setMeta(highlight, DecorationSet.create(state.doc, marks)));
}

export function tableTarget(state, $pos = state.selection.$from) {
    for (let d = $pos.depth - 2; d > 0; d--) {
        if ($pos.node(d).type.spec.tableRole !== 'table') continue;
        const node = $pos.node(d);
        const pos = $pos.before(d);
        const cell = $pos.before(d + 2);
        const map = TableMap.get(node);
        const rect = map.findCell(cell - pos - 1);
        return { node, pos, cell, map, ...rect };
    }
}

function focusCell(tr, pos, row, col) {
    const map = TableMap.get(tr.doc.nodeAt(pos));
    const offset = map.map[Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)];
    tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 2 + offset))).scrollIntoView();
}

function continueWriting(view, pos, reuse = false) {
    const tr = view.state.tr;
    if (!continueAfter(tr, pos, reuse)) return false;
    view.dispatch(tr);
    return true;
}

export function editTable(view, target, action) {
    const { state } = view;
    const { node, pos, cell, top, left, right, bottom, map } = target;
    if (state.doc.nodeAt(pos) !== node) return false;
    if (action === 'continue') return continueWriting(view, pos);
    if (action === 'select' || (action === 'deleteRow' && bottom - top === map.height)
        || (action === 'deleteColumn' && right - left === map.width)) {
        view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
        return true;
    }
    if (operations[action]) {
        return operations[action](state, tr => {
            beginBlockEdit({ tr });
            const row = action === 'addRowAfter' ? bottom : top;
            const col = action === 'addColumnAfter' ? right : left;
            // Markdown 的第一行是表头。新增行也沿用已有的列对齐。
            const table = tr.doc.nodeAt(pos);
            const newMap = TableMap.get(table);
            const byRow = action.includes('Row');
            const alignments = map.map.slice(0, map.width).map(offset => node.nodeAt(offset).attrs.markdownAlignment);
            if (byRow || action.startsWith('addColumn')) {
                const visited = new Set();
                newMap.map.forEach((offset, index) => {
                    if (visited.has(offset)) return;
                    visited.add(offset);
                    const column = index % newMap.width;
                    if (!byRow && column !== col) return;
                    const current = table.nodeAt(offset);
                    const type = index < newMap.width ? state.schema.nodes.tableHeader : state.schema.nodes.tableCell;
                    const alignment = byRow ? alignments[column] : null;
                    if (current.type !== type || current.attrs.markdownAlignment !== alignment) {
                        tr.setNodeMarkup(pos + 1 + offset, type, { ...current.attrs, markdownAlignment: alignment });
                    }
                });
            }
            focusCell(tr, pos, row, col);
            view.dispatch(tr);
        });
    }
    const tr = state.tr;
    beginBlockEdit({ tr });
    if (action === 'clear') {
        tr.replaceWith(cell + 1, cell + state.doc.nodeAt(cell).nodeSize - 1, state.schema.nodes.paragraph.create());
    } else if (['left', 'center', 'right'].includes(action)) {
        const offsets = new Set();
        for (let i = left; i < map.map.length; i += map.width) offsets.add(map.map[i]);
        for (const offset of offsets) tr.setNodeAttribute(pos + 1 + offset, 'markdownAlignment', action);
    } else if (action === 'deleteTable') {
        deleteObject(tr, pos);
        view.dispatch(tr);
        return true;
    } else return false;
    focusCell(tr, pos, top, left);
    view.dispatch(tr);
    return true;
}

function codeIndent(view, event) {
    const { state } = view;
    const { $from, $to, empty } = state.selection;
    if (!$from.sameParent($to) || event.metaKey || event.ctrlKey || event.altKey) return false;
    const tab = event.key === 'Tab';
    if (!tab && (event.key !== 'Backspace' || event.shiftKey || !empty)) return false;
    const text = $from.parent.textContent;
    const start = $from.start();
    const offset = $from.parentOffset;
    const line = text.slice(0, offset).lastIndexOf('\n') + 1;
    const prefix = text.slice(line, offset);
    const leading = /^[ \t\u200B]*$/.test(prefix);
    const width = 4;
    const tr = state.tr;
    beginBlockEdit({ tr });
    if (tab && (!empty || (event.shiftKey && !leading))) {
        // 从后往前处理，避免前一行的变化使后面的行首位置失效。
        const lines = [line];
        for (let i = line; i < $to.parentOffset - 1; i++) if (text[i] === '\n') lines.push(i + 1);
        for (const i of lines.reverse()) {
            if (!event.shiftKey) tr.insertText(' '.repeat(width), start + i, start + i);
            else {
                const count = text.slice(i).match(/^(?:\t| {1,4})/)?.[0].length || 0;
                if (count) tr.delete(start + i, start + i + count);
            }
        }
    } else if (tab && !event.shiftKey) {
        const column = prefix.slice(prefix.lastIndexOf('\t') + 1).replace(/\u200B/g, '').length;
        tr.insertText(leading ? ' '.repeat(width - column % width) : '\t');
    } else {
        if (!leading) return false;
        const spaces = prefix.match(/ *$/)[0].length;
        const count = prefix.endsWith('\t') ? 1 : spaces && (spaces % width || width);
        if (!count) return tab;
        tr.delete($from.pos - count, $from.pos);
    }
    if (tr.docChanged) view.dispatch(tr.scrollIntoView());
    return true;
}

export function handleObjectKey(view, event, editor) {
    if (!view.editable || view.composing || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return false;
    const { selection } = view.state;
    const { $from, node } = selection;
    const key = event.key;
    const code = $from.parent.type.name === 'codeBlock';
    if (code && codeIndent(view, event)) return true;
    if (key !== 'Enter' && key !== 'Escape' && key !== 'Tab') return handleBlockDeletion(view, event, editor);
    if (event.altKey) return false;
    const mod = event.metaKey || event.ctrlKey;
    const table = tableTarget(view.state);
    const selected = ['table', 'codeBlock', 'image', 'mathBlock'].includes(node?.type.name);
    if (key === 'Escape' && selected) {
        const tr = view.state.tr;
        const cursor = TextSelection.findFrom(tr.doc.resolve(selection.to), 1, true)
            || TextSelection.findFrom(tr.doc.resolve(selection.from), -1, true);
        if (cursor) view.dispatch(tr.setSelection(cursor));
        return true;
    }
    if (key === 'Escape' && (table || code)) {
        // 取消编辑只移动选区，不因下一个块恰好是标题或公式而新增空段。
        const pos = table?.pos ?? $from.before();
        const next = view.state.doc.resolve(pos + view.state.doc.nodeAt(pos).nodeSize).nodeAfter;
        if (next?.type.name === 'paragraph' && next.firstChild?.type.name !== 'image') return continueWriting(view, pos, true);
        view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
        return true;
    }
    if (key === 'Enter' && (mod || selected)) {
        if (selected) return continueWriting(view, selection.from);
        if (table) return continueWriting(view, table.pos);
        if (code) return continueWriting(view, $from.before());
    }
    if (table && !mod && !node && (key === 'Enter' || key === 'Tab') && !selection.$anchorCell) {
        let row = table.top, col = table.left;
        if (key === 'Enter') row = event.shiftKey ? row - 1 : table.bottom;
        else if (event.shiftKey) {
            if (--col < 0) { row--; col = table.map.width - 1; }
        } else {
            col = table.right;
            if (col >= table.map.width) { row++; col = 0; }
        }
        if (row < 0) return true;
        if (row >= table.map.height) {
            if (key === 'Enter') return continueWriting(view, table.pos);
            return editTable(view, { ...table, left: 0 }, 'addRowAfter');
        }
        const tr = view.state.tr;
        focusCell(tr, table.pos, row, col);
        view.dispatch(tr);
        return true;
    }
    return false;
}
