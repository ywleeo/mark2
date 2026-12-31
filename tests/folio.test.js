import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { illustratedEdition } from '@mark2/editor/illustratedEdition';
import { folioPlugin } from '@mark2/editor/folio';
import { createMarkdownRoundTripSession } from './helpers/markdownRoundTripHarness.js';

const prose = '我们在图书馆花了一个下午，阅读一本关于城市记忆的书。'.repeat(9);
const source = '# 城市与阅读\n\n一段简短的导语。\n\n' + prose + '\n\n## 书架\n\n## 街道\n\n走进城市。\n\n';

function fixture(text, edition) {
    const { documentNode, serialize } = createMarkdownRoundTripSession(text);
    const plugin = folioPlugin(edition);
    const state = EditorState.create({ doc: documentNode, plugins: [plugin, history()] });
    return { state, serialize, inspect: s => plugin.getState(s ?? state) };
}

test('普通文章使用节点装饰，编辑、撤销和源文件往返都不包含卷首标记', () => {
    const text = '---\nauthor: Mark\n---\n\n' + source;
    const { state, serialize, inspect } = fixture(text);
    const { plan, decorations } = inspect();
    assert.equal(plan.scene, undefined);
    assert.ok(plan.lead);
    assert.deepEqual(decorations.find().map(d => d.type.attrs.class),
        ['m2-title', 'm2-lead', 'm2-intro', 'm2-section', 'm2-section']);
    assert.ok(decorations.find().every(d => Object.keys(d.type.attrs).length === 1));
    assert.doesNotMatch(inspect().attrs.style, /--m2-(?:plate|start|light|dark|rust|apricot)/);
    assert.equal(folioPlugin().spec.view, undefined);
    assert.equal(serialize(state.doc), text);
    const pos = state.doc.firstChild.nodeSize + 1;
    const edited = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)).insertText('新的'));
    assert.equal(edited.selection.from, pos + 2);
    assert.equal(inspect(edited).plan.scene, plan.scene);
    assert.equal(serialize(edited.doc), text.replace('一段', '新的一段'));
    assert.ok(undo(edited, tr => assert.equal(serialize(edited.apply(tr).doc), text)));
});

test('正文密度只调整行宽与行距，不生成字号，原文中的字号字段仍可往返', () => {
    const dense = source + '\n| 时间 | 练习 |\n| --- | --- |\n| 清晨 | 散步 |\n\n' + '- 复习\n'.repeat(12);
    const plain = fixture(source).inspect();
    const article = fixture('---\nfont-size: 22\n---\n\n' + dense);
    const layout = article.inspect();
    assert.ok(layout.plan.density > plain.plan.density);
    assert.notEqual(layout.plan.measure, plain.plan.measure);
    for (const { plan, attrs } of [plain, layout, fixture(dense, illustratedEdition).inspect()]) {
        assert.equal(plan.size, undefined);
        assert.doesNotMatch(attrs.style, /--m2-size|font-size/);
    }
    assert.match(article.serialize(article.state.doc), /^---\nfont-size: 22\n---/);
});

test('文稿原有图片和图注完整保留，不添加图片', () => {
    const text = source.replace('一段简短的导语。', '![原图](photo.png "日落")');
    const { state, serialize, inspect } = fixture(text);
    assert.ok(inspect().plan && !inspect().plan.lead);
    assert.equal(state.doc.child(1).firstChild.type.name, 'image');
    assert.equal(serialize(state.doc), text);
});

test('显式启用插画版后才选择题图和补充章节序号', () => {
    const { plan, decorations } = fixture(source, illustratedEdition).inspect();
    assert.equal(plan.scene.item.name, '藏书');
    assert.ok(plan.lead && plan.drop && plan.cjk);
    assert.deepEqual(decorations.find().map(d => d.type.attrs['data-m2-ordinal']).filter(Boolean), ['01', '02']);
});

test('已有编号不重复，链接前言在主标题之前保留', () => {
    const { inspect } = fixture('[English](en.md)\n\n' + source.replace('## 书架', '## 一、书架'), illustratedEdition);
    const { plan, decorations } = inspect();
    assert.equal(plan.index, 1);
    assert.ok(plan.hasNumbers);
    assert.ok(!decorations.find().some(d => d.type.attrs['data-m2-ordinal']));
});

test('短文、清单、纯代码和无标题正文不强加题图', () => {
    for (const content of ['# 随笔\n\n小记', '# 今天\n\n## 上午\n\n' + '- [ ] 待办事项\n'.repeat(30),
        '# 配置\n\n~~~\n' + prose + '\n~~~', prose + '\n\n' + source]) {
        assert.equal(fixture(content).inspect().plan, undefined);
    }
});

test('首行各级标题、正文和撤销不切换整篇排版，重新打开同一标题等级也一致', () => {
    const { state, inspect, serialize } = fixture(source);
    const initial = inspect().attrs;
    let current = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3)));
    for (const level of [3, 6, 5, 0, 4, 2, 1]) {
        const { heading, paragraph } = current.schema.nodes;
        current = current.apply(current.tr.setBlockType(0, 1, level ? heading : paragraph, level ? { level } : {}));
        const { attrs, decorations } = inspect(current);
        assert.deepEqual(attrs, initial);
        assert.equal(current.selection.from, 3);
        assert.equal(decorations.find().some(d => d.type.attrs.class === 'm2-title'), level > 0);
        const markdown = serialize(current.doc);
        assert.equal(markdown, source.replace(/^# /, level ? '#'.repeat(level) + ' ' : ''));
        if (level) assert.deepEqual(fixture(markdown).inspect().attrs, initial);
    }
    assert.ok(undo(current, tr => assert.deepEqual(inspect(current.apply(tr)).attrs, initial)));
});

test('链接前言后的标题和正文小节改级不改变版心', () => {
    const { state, inspect } = fixture('[English](en.md)\n\n' + source);
    const initial = inspect().attrs;
    const blocks = [];
    state.doc.forEach((node, pos) => { if (node.type.name === 'heading') blocks.push(pos); });
    for (const pos of blocks) {
        const next = state.apply(state.tr.setBlockType(pos, pos + 1, state.schema.nodes.heading, { level: 6 }));
        assert.deepEqual(inspect(next).attrs, initial);
        assert.equal(inspect(next).plan.index, 1);
        const paragraph = next.apply(next.tr.setBlockType(pos, pos + 1, state.schema.nodes.paragraph));
        assert.deepEqual(inspect(paragraph).attrs, initial);
    }
});

test('插画版标题变成普通段落后撤销题图，完整换文会重新选图', () => {
    const { state, inspect } = fixture(source, illustratedEdition);
    const plain = state.apply(state.tr.setBlockType(0, 1, state.schema.nodes.paragraph));
    assert.ok(!inspect(plain).plan);
    const updated = state.tr.insertText('清晨，', state.doc.firstChild.nodeSize + 1).doc;
    const replaced = state.apply(state.tr.replaceWith(0, state.doc.content.size, updated.content));
    assert.notEqual(inspect(replaced).plan.scene, inspect().plan.scene);
    assert.deepEqual(fixture(source, illustratedEdition).inspect().plan.scene, inspect().plan.scene);
    assert.ok(fixture(source.slice(2)).inspect().plan.implicit);
});
