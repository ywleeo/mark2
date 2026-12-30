import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { planArticle } from '@mark2/renderer/folio';

// Unchanged ProseMirror blocks retain their identity across edits.
const summaries = new WeakMap();
const code = new Set(['codeBlock', 'mermaidBlock', 'csvBlock', 'videoBlock']);
function summarize(node) {
    if (summaries.has(node)) return summaries.get(node);
    const kind = node.type.name;
    const level = kind === 'heading' ? node.attrs.level : 0;
    const info = {
        kind, level, simple: node.childCount === 1 && node.firstChild.type.name === 'paragraph',
        text: '', prose: '', amount: 0, links: false, rich: false,
        images: 0, fences: 0, tables: 0, equations: 0, items: 0,
    };
    function visit(child) {
        const type = child.type.name;
        if (code.has(type)) {
            info.fences++;
            info.rich = true;
            return false;
        }
        if (type === 'mathBlock' || type === 'mathInline') {
            info.equations++;
            info.rich = true;
        }
        if (type === 'table') info.tables++;
        if (type === 'listItem' || type === 'taskItem') info.items++;
        if (type === 'image') { info.images++; info.rich = true; }
        if (type === 'hardBreak') info.text += '\n';
        if (child.isText) {
            if (child.marks.some(mark => mark.type.name === 'link')) info.links = true;
            const inlineCode = child.marks.some(mark => mark.type.name === 'code');
            info.rich ||= info.links || inlineCode;
            info.text += child.text;
            if (!inlineCode && info.prose.length < 18000) info.prose += child.text;
        }
    }
    if (visit(node) !== false) node.descendants(visit);
    info.text = info.text.trim();
    info.amount = info.text.match(/[\u3400-\u9fff]|(?:(?![\u3400-\u9fff])[\p{L}\p{N}])+/gu)?.length || 0;
    summaries.set(node, info);
    return info;
}

const key = new PluginKey('mark2Folio');
const empty = { attrs: {}, decorations: DecorationSet.empty };

function project(doc, edition, previous, refresh = false) {
    if (doc.childCount < 2 || !['heading', 'paragraph'].includes(doc.firstChild.type.name)) return empty;
    const blocks = [];
    doc.forEach(node => blocks.push(summarize(node)));
    // Respect an explicit "change heading to paragraph" until the document changes.
    const oldTitle = previous?.demotedIndex ?? (previous?.plan?.implicit === false ? previous.plan.index : null);
    const demotedIndex = oldTitle != null && blocks[oldTitle]?.kind === 'paragraph' && blocks[0].kind === 'paragraph'
        ? oldTitle : undefined;
    const layout = planArticle(blocks, { illustrated: Boolean(edition), demotedIndex });
    if (!layout) return demotedIndex == null ? empty : { ...empty, demotedIndex };
    const plan = edition ? edition.layout(layout, blocks, refresh ? null : previous?.plan) : layout;
    const { index, colors, lead, titleSize, count, minutes, cjk } = plan;
    const byline = !edition ? null : cjk ? count.toLocaleString('zh-CN') + ' 字　·　约 ' + minutes + ' 分钟'
        : count.toLocaleString('en') + ' words   ·   ' + minutes + ' min read';
    const attrs = {
        class: 'm2-folio' + (edition ? ' m2-illustrated' : '') + (lead ? ' m2-with-lead' : ''),
        style: [
            ...(edition ? [
                '--m2-title:' + titleSize,
                '--m2-start:' + (index + 1),
                '--m2-light:' + colors[0], '--m2-dark:' + colors[1],
                '--m2-rust:' + colors[2], '--m2-apricot:' + colors[3],
            ] : []),
            '--m2-size:' + plan.size, '--m2-leading:' + plan.leading,
            '--m2-measure:' + plan.measure,
        ].join(';'),
    };
    const marks = [];
    let ordinal = 0;
    doc.forEach((node, pos, i) => {
        const mark = data => marks.push(Decoration.node(pos, pos + node.nodeSize, data));
        if (i === index && !plan.demoted) {
            mark({ class: 'm2-title', ...(byline ? { 'data-m2-reading': byline } : {}) });
        } else if (lead && i === index + 1) {
            mark({ class: plan.quote ? 'm2-lead m2-meta' : 'm2-lead' });
        } else if (blocks[i].level) {
            const numbered = edition && !plan.hasNumbers && blocks[i].level <= 2;
            const labels = numbered ? { 'data-m2-ordinal': String(++ordinal).padStart(2, '0') } : {};
            mark({ class: 'm2-section' + (i === plan.intro ? ' m2-first' : ''), ...labels });
        } else if (i === plan.intro && blocks[i].kind === 'paragraph' && !blocks[i].rich) {
            mark({ class: edition && plan.drop ? 'm2-intro m2-drop' : 'm2-intro' });
        }
    });
    const result = { attrs, plan, decorations: DecorationSet.create(doc, marks) };
    if (edition) result.illustratedTitle = refresh ? plan.name : previous?.illustratedTitle ?? plan.name;
    return result;
}

export function folioPlugin(edition = null) {
    return new Plugin({
        key,
        state: {
            init: (_, state) => project(state.doc, edition),
            apply(tr, previous) {
                if (tr.getMeta(key) === 'refresh') return project(tr.doc, edition, previous, true);
                if (!tr.docChanged || tr.before === tr.doc) return previous;
                const replace = tr.steps.some(step => step.from === 0 && step.to >= tr.before.content.size);
                return project(tr.doc, edition, replace ? null : previous);
            },
        },
        props: {
            attributes: state => key.getState(state).attrs,
            decorations: state => key.getState(state).decorations,
        },
        view: edition ? view => edition.mount(view, key) : undefined,
    });
}

export const Folio = Extension.create({
    name: 'mark2Folio',
    addOptions: () => ({ edition: null }),
    addProseMirrorPlugins() {
        return [folioPlugin(this.options.edition)];
    },
});
