import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection, NodeSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';
import { createMarkdownParser, createMarkdownSerializer } from '@mark2/editor/markdownPipeline';
import { marginTarget } from '../src/components/markdown-editor/marginTarget.js';
import { sectionPlugin, sectionRange, folded, revealSection } from '../src/components/markdown-editor/sectionFolds.js';

const specs = createMarkdownTestSchema().spec;
const quote = specs.nodes.get('blockquote');
const schema = new Schema({ marks: specs.marks, nodes: specs.nodes.update('blockquote', {
    ...quote, attrs: { ...quote.attrs, quoteStyle: { default: null } },
}) });
const parser = createMarkdownParser(schema);
const serializer = createMarkdownSerializer(schema);

test('页边入口由实时选区决定，正文和范围选区无标识', () => {
    const { paragraph, heading, blockquote, codeBlock, image, mathBlock, doc } = schema.nodes;
    const content = doc.create(null, [
        heading.create({ level: 2 }, schema.text('光线')), paragraph.create(null, schema.text('海边')),
        paragraph.create(), blockquote.create(null, paragraph.create(null, schema.text('引用'))),
        paragraph.create(null, image.create({ src: 'coast.svg' })), mathBlock.create({ latex: 'a' }),
        codeBlock.create({ language: 'python' }),
    ]);
    const selections = [];
    content.descendants((node, pos) => {
        if (['mathBlock', 'image'].includes(node.type.name)) selections.push(NodeSelection.create(content, pos));
        else if (node.isTextblock && node.firstChild?.type.name !== 'image') selections.push(TextSelection.create(content, pos + 1));
    });
    assert.deepEqual(selections.map(selection => marginTarget({ selection })?.kind),
        ['heading', undefined, 'blank', 'quote', 'image', 'mathBlock', 'codeBlock']);
    assert.equal(marginTarget({ selection: TextSelection.create(content, 1, 2) }), null);
});

test('折叠包括下级标题，到下一个同级标题为止。选区进入时展开，不改文稿和历史', () => {
    const doc = parser.parse('## 海边\n\n正文\n\n### 子节\n\n文字\n\n## 下一节');
    const plugin = sectionPlugin(() => '展开');
    let state = EditorState.create({ doc, plugins: [history(), plugin] });
    const range = sectionRange(doc, 0);
    assert.equal(range.to, doc.content.size - doc.lastChild.nodeSize);
    assert.equal(sectionRange(doc, range.to), null);
    state = state.apply(state.tr.setMeta(plugin, 0));
    assert.ok(folded(state, 0));
    assert.equal(plugin.getState(state).decorations.find().length, 4);
    assert.equal(state.doc, doc);
    assert.equal(undo(state), false);
    const hidden = { closest: selector => selector === '.section-hidden' };
    const view = { state, posAtDOM: () => range.from + doc.child(1).nodeSize + 1,
        dispatch(tr) { state = state.apply(tr); } };
    revealSection(view, hidden);
    assert.equal(folded(state, 0), false);
    assert.equal(state.doc, doc);
    state = state.apply(state.tr.setMeta(plugin, 0));
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, range.from + 1)));
    assert.equal(folded(state, 0), false);
});

test('摘录和提示在 Markdown 往返中保留强调和多段内容，不接管普通引用', () => {
    for (const style of ['TIP', 'QUOTE']) {
        const source = '> [!' + style + ']\n> **风**与海\n>\n> 第二段';
        const doc = parser.parse(source);
        assert.equal(doc.firstChild.attrs.quoteStyle, style);
        assert.equal(doc.firstChild.textContent, '风与海第二段');
        assert.equal(serializer.serialize(doc), source);
        assert.ok(parser.parse(serializer.serialize(doc)).eq(doc));
    }
    for (const text of ['[!TIP] 不是提示行', '[!NOTE]', '原稿']) {
        const doc = parser.parse('> ' + text);
        assert.equal(doc.firstChild.attrs.quoteStyle, null);
        assert.equal(doc.firstChild.textContent, text);
    }
});
