import { actionIcon } from '../../icons/uiIcons.js';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { addClickHandler } from '../../utils/PointerHelper.js';

const folds = new PluginKey('sectionFolds');

export function sectionRange(doc, pos) {
    const $start = doc.resolve(pos);
    const heading = $start.nodeAfter;
    if ($start.depth || heading?.type.name !== 'heading') return null;
    const from = pos + heading.nodeSize;
    let to = from;
    for (let i = $start.index() + 1; i < doc.childCount; i++) {
        const next = doc.child(i);
        if (next.type.name === 'heading' && next.attrs.level <= heading.attrs.level) break;
        to += next.nodeSize;
    }
    return to > from ? { pos, from, to } : null;
}

export function folded(state, pos) {
    return folds.getState(state)?.ranges.some(range => range.pos === pos);
}

export function toggleSection(view, pos) {
    view.dispatch(view.state.tr.setMeta(folds, pos).setMeta('addToHistory', false));
    view.focus();
}

export function revealSection(view, element) {
    if (!element.closest?.('.section-hidden')) return;
    const pos = view.posAtDOM(element, 0);
    const hit = folds.getState(view.state)?.ranges.find(r => pos >= r.from && pos < r.to);
    if (hit) view.dispatch(view.state.tr.setMeta(folds, hit.pos).setMeta('addToHistory', false));
}

function project(doc, ranges, label) {
    const marks = [];
    for (const { pos, from, to } of ranges) {
        marks.push(Decoration.widget(from, view => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'section-reveal';
            button.innerHTML = actionIcon('right', { size: 14 });
            button.append(label());
            button.onmousedown = e => e.preventDefault();
            button.dispose = addClickHandler(button, () => toggleSection(view, pos), { preventDefault: true });
            return button;
        }, { side: -1, key: 'reveal-' + pos, stopEvent: () => true, destroy: button => button.dispose() }));
        doc.nodesBetween(from, to, (node, start) => {
            marks.push(Decoration.node(start, start + node.nodeSize, { class: 'section-hidden' }));
            return false;
        });
    }
    return { ranges, decorations: DecorationSet.create(doc, marks) };
}

// Folds live only in the view. Selection movement, find and outline navigation
// into hidden text must reveal it before another edit can take place.
export function sectionPlugin(label) {
    return new Plugin({
        key: folds,
        state: {
            init: () => ({ ranges: [], decorations: DecorationSet.empty }),
            apply(tr, previous) {
                const toggle = tr.getMeta(folds);
                if (!previous.ranges.length && toggle === undefined) return previous;
                let ranges = previous.ranges;
                if (tr.docChanged) {
                    ranges = ranges.flatMap(range => {
                        const mapped = tr.mapping.mapResult(range.pos);
                        if (mapped.deleted) return [];
                        const next = sectionRange(tr.doc, mapped.pos);
                        return next ? [next] : [];
                    });
                }
                if (toggle !== undefined) {
                    if (ranges.some(r => r.pos === toggle)) ranges = ranges.filter(r => r.pos !== toggle);
                    else {
                        const next = sectionRange(tr.doc, toggle);
                        if (next) ranges = [...ranges.filter(r => r.pos < next.from || r.pos >= next.to), next];
                    }
                }
                const { from, to } = tr.selection;
                const visible = ranges.filter(r => from >= r.to || to < r.from);
                if (ranges === previous.ranges && visible.length === ranges.length) return previous;
                return project(tr.doc, visible, label);
            },
        },
        props: {
            decorations: state => folds.getState(state).decorations,
            handleKeyDown(view, event) {
                if (!['Backspace', 'Delete'].includes(event.key)) return false;
                const { $cursor } = view.state.selection;
                if (!$cursor) return false;
                const hit = folds.getState(view.state).ranges.find(r => event.key === 'Backspace'
                    ? $cursor.pos === r.to + 1 : $cursor.pos === r.from - 1);
                if (!hit) return false;
                toggleSection(view, hit.pos);
                return true;
            },
        },
    });
}

export const MarginEditing = Extension.create({
    name: 'marginEditing',
    addGlobalAttributes() {
        return [{
            types: ['blockquote'],
            attributes: {
                quoteStyle: {
                    default: null,
                    parseHTML: el => ['QUOTE', 'TIP'].includes(el.dataset.quoteStyle) ? el.dataset.quoteStyle : null,
                    renderHTML: attrs => attrs.quoteStyle ? { 'data-quote-style': attrs.quoteStyle } : {},
                },
            },
        }];
    },
    addProseMirrorPlugins() {
        return [sectionPlugin(this.options.expandLabel)];
    },
});
