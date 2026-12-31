import { Extension } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';

const fit = 'data-m2-row-fit';
const responsive = '.tableWrapper--responsive > table';

// 只测普通 Markdown 文本行。图片、公式、合并单元格等有独立的高度约束。
function wrappedLines(row) {
    let lines = 0;
    for (const cell of row.cells) {
        const p = cell.firstElementChild;
        if (cell.rowSpan !== 1 || cell.colSpan !== 1 || cell.childElementCount !== 1 || p?.tagName !== 'P'
            || p.querySelector('img, svg, math, .katex, [contenteditable=false]')) return 0;
        const leading = parseFloat(getComputedStyle(p).lineHeight);
        if (!leading) return 0;
        lines = Math.max(lines, Math.round(p.getBoundingClientRect().height / leading));
    }
    return lines;
}

/** 在同一帧分批试排，实际减少行数才保留。始终从正文大小开始，避免反复缩放。 */
export function fitTableRows(table, measure = wrappedLines) {
    const rows = Array.from(table.rows);
    for (const row of rows) row.removeAttribute(fit);
    if (table.ownerDocument && parseFloat(getComputedStyle(table).fontSize) <= 12) return;
    const before = rows.map(row => ({ row, lines: measure(row) }));
    const candidates = before.filter(item => item.lines >= 3);
    if (!candidates.length) return;

    for (const item of candidates) item.row.setAttribute(fit, '95');
    const dense = candidates.filter(item => measure(item.row) >= item.lines);
    for (const item of dense) item.row.setAttribute(fit, '90');
    // 自动列宽可能随其它行变化。回退未受益的行后，再核对剩余行。
    const rejected = candidates.filter(item => measure(item.row) >= item.lines);
    for (const item of rejected) item.row.removeAttribute(fit);
    if (rejected.length === candidates.length) return;
    // 一行变窄不应挤得相邻的行更长。若自动列宽互相牵制，整表保留原字号。
    const regressed = before.some(({ row, lines }) => lines && (
        row.hasAttribute(fit) ? measure(row) >= lines : measure(row) > lines
    ));
    if (regressed) for (const item of candidates) item.row.removeAttribute(fit);
}

function observeTables(view) {
    const dom = view.dom;
    let frame, timer;
    const previousTables = new WeakMap();
    let reflow = true;
    const run = () => {
        frame = null;
        if (view.composing || !dom.isConnected) return;
        // 用不可变的表格节点判断内容是否变化。其它段落输入时无需重新测量。
        view.state.doc.descendants((node, pos) => {
            if (node.type.name !== 'table') return !node.isTextblock;
            const table = view.nodeDOM(pos)?.querySelector(responsive);
            if (table && (reflow || previousTables.get(table) !== node) && table.offsetWidth) {
                fitTableRows(table);
                previousTables.set(table, node);
            }
            return false;
        });
        reflow = false;
    };
    function schedule() {
        clearTimeout(timer);
        if (frame == null) frame = requestAnimationFrame(run);
    }
    function refresh() {
        reflow = true;
        schedule();
    }
    // 只跟随可用宽度，试排产生的高度变化不能反过来触发试排。
    let width;
    const resize = new ResizeObserver(([entry]) => {
        if (width === entry.contentRect.width) return;
        width = entry.contentRect.width;
        refresh();
    });
    resize.observe(dom);
    const settings = new MutationObserver(refresh);
    settings.observe(dom.ownerDocument.documentElement, {
        attributes: true, attributeFilter: ['style', 'data-app-skin'],
    });
    dom.addEventListener('compositionend', schedule);
    dom.ownerDocument.fonts?.addEventListener('loadingdone', refresh);
    return {
        update(current, previous) {
            if (current.state.doc === previous.doc) return;
            clearTimeout(timer);
            if (current.hasFocus()) timer = setTimeout(schedule, 250);
            else schedule();
        },
        destroy() {
            resize.disconnect();
            settings.disconnect();
            clearTimeout(timer);
            if (frame != null) cancelAnimationFrame(frame);
            dom.removeEventListener('compositionend', schedule);
            dom.ownerDocument.fonts?.removeEventListener('loadingdone', refresh);
        },
    };
}

export const TableRowFit = Extension.create({
    name: 'tableRowFit',
    addProseMirrorPlugins() {
        return [new Plugin({
            props: {
                nodeViews: {
                    tableRow(node, view) {
                        const { dom, contentDOM } = DOMSerializer.renderSpec(
                            view.dom.ownerDocument, node.type.spec.toDOM(node),
                        );
                        return {
                            dom, contentDOM,
                            // 仅忽略排版标识，文字输入和选区变化仍交给 ProseMirror。
                            ignoreMutation: m => m.target === dom && m.type === 'attributes' && m.attributeName === fit,
                        };
                    },
                },
            },
            view: observeTables,
        })];
    },
});
