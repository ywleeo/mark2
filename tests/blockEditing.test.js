import test from 'node:test';
import assert from 'node:assert/strict';
import { getSchema, Node } from '@tiptap/core';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { CellSelection } from '@tiptap/pm/tables';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import { beginBlockEdit, createBlockEditingPlugin, handleBlockDeletion } from '../src/components/markdown-editor/blockEditing.js';
import { TrailingParagraphManager } from '../src/components/markdown-editor/TrailingParagraphManager.js';
import { MathBlock } from '../src/extensions/MathBlock.js';
import { MermaidBlock } from '../src/extensions/MermaidBlock.js';

// 视频、CSV 的视图依赖桌面环境，状态测试只需其块节点定义。
const schema = getSchema([
    StarterKit, Table, TableRow, TableHeader, TableCell, MathBlock, MermaidBlock,
    ...['videoBlock', 'csvBlock'].map(name => Node.create({ name, group: 'block', atom: true })),
]);
const p = text => schema.node('paragraph', null, text ? schema.text(text) : []);
const hr = schema.node('horizontalRule');

function fixture(nodes, pos) {
    const doc = schema.node('doc', null, nodes);
    const selection = typeof pos === 'function' ? pos(doc) : TextSelection.create(doc, pos);
    const view = {
        state: EditorState.create({ doc, selection, plugins: [history(), createBlockEditingPlugin()] }),
        editable: true,
        dispatch: tr => { view.state = view.state.apply(tr); },
    };
    const editor = { view, get state() { return view.state; }, can: () => ({ undoInputRule: () => false }) };
    const press = (key, extra = {}) => handleBlockDeletion(view, { key, ...extra }, editor);
    const tail = new TrailingParagraphManager({
        getEditor: () => editor, isUpdateSuppressed: () => false, setUpdateSuppressed() {},
    });
    return { view, editor, press, tail };
}

test('分割线只删除相邻对象，撤销重做保留段落和光标', () => {
    for (const [nodes, pos, key] of [
        [[hr, p()], 2, 'Backspace'],
        [[p('AB'), hr, p()], 6, 'Backspace'],
        [[p('AB'), hr, p('CD')], 6, 'Backspace'],
        [[p('AB'), hr, p('CD')], 3, 'Delete'],
        [[p('AB'), hr, hr, p()], 7, 'Backspace'],
    ]) {
        const { view, press, tail } = fixture(nodes, pos);
        const original = view.state;
        assert.equal(press(key), true);
        const remaining = [...nodes];
        remaining.splice(remaining.lastIndexOf(hr), 1);
        const expected = schema.node('doc', null, remaining);
        assert.ok(view.state.doc.eq(expected));
        assert.equal(tail.ensure(), false);
        assert.ok(undo(view.state, view.dispatch));
        assert.ok(view.state.doc.eq(original.doc));
        assert.ok(view.state.selection.eq(original.selection));
        assert.ok(redo(view.state, view.dispatch));
        assert.ok(view.state.doc.eq(expected));
    }
});

test('不抢输入规则、组合输入、修饰键、非空选区或普通文字的删除操作', () => {
    const { view, editor, press } = fixture([hr, p('CD')], 2);
    for (const flag of ['isComposing', 'metaKey', 'ctrlKey', 'altKey', 'shiftKey']) {
        assert.equal(press('Backspace', { [flag]: true }), false);
    }
    view.editable = false;
    assert.equal(press('Backspace'), false);
    view.editable = true;
    editor.can = () => ({ undoInputRule: () => true });
    assert.equal(press('Backspace'), false);
    assert.equal(fixture([hr, p('CD')], 3).press('Backspace'), false);
    assert.equal(fixture([hr, p('CD')], doc => TextSelection.create(doc, 2, 3)).press('Backspace'), false);
    const end = fixture([hr, p()], 2);
    const before = end.view.state;
    assert.equal(end.press('Delete'), true);
    assert.equal(end.view.state, before);
});

test('自动补行保留节点选区、反向文字选区，不占撤销历史', () => {
    for (const select of [doc => NodeSelection.create(doc, 4), doc => TextSelection.create(doc, 3, 1)]) {
        const { view, tail } = fixture([p('AB'), hr], select);
        const before = view.state.selection;
        assert.ok(tail.ensure());
        assert.ok(view.state.selection.eq(before));
        assert.equal(view.state.doc.childCount, 3);
        assert.equal(tail.ensure(), false);
        assert.equal(undo(view.state), false);
    }
});

function table(...values) {
    const cells = values.map(value => schema.node('tableHeader', null, [p(value)]));
    return schema.node('table', null, [schema.node('tableRow', null, cells)]);
}

test('表格、公式和媒体块先选中，独立的下一次按键才删除，长按不确认', () => {
    const blocks = [
        table('XYZ'), schema.node('mathBlock', { latex: 'x' }),
        schema.node('videoBlock'), schema.node('mermaidBlock'), schema.node('csvBlock'),
        schema.node('codeBlock', null, [schema.text('XYZ')]),
    ];
    for (const block of blocks) {
        for (const [key, pos] of [['Backspace', 5 + block.nodeSize], ['Delete', 3]]) {
            const { view, press } = fixture([p('AB'), block, p()], pos);
            const original = view.state.doc;
            assert.ok(press(key));
            assert.ok(view.state.selection.node.eq(block));
            assert.ok(press(key, { repeat: true }));
            assert.ok(view.state.doc.eq(original));
            assert.ok(press(key));
            assert.ok(view.state.doc.eq(schema.node('doc', null, [p('AB'), p()])));
            assert.ok(undo(view.state, view.dispatch));
            assert.ok(view.state.doc.eq(original));
            assert.ok(view.state.selection.node.eq(block));
        }
    }
});

test('文末插入原子块后可直接输入，撤销不会留下收尾段', () => {
    for (const name of ['mathBlock', 'videoBlock', 'mermaidBlock', 'csvBlock']) {
        const { view } = fixture([p()], 1);
        const before = view.state.doc;
        const tr = view.state.tr.replaceSelectionWith(schema.node(name));
        view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, 0)));
        assert.equal(view.state.selection.$cursor.parent.type.name, 'paragraph');
        assert.equal(view.state.selection.from, 2);
        assert.ok(undo(view.state, view.dispatch));
        assert.ok(view.state.doc.eq(before));
        assert.ok(redo(view.state, view.dispatch));
        view.dispatch(view.state.tr.insertText('x'));
        assert.equal(view.state.doc.firstChild.type.name, name);
        assert.equal(view.state.doc.lastChild.textContent, 'x');
    }
});

test('加载文稿或主动选中末尾公式不会改写文档', () => {
    const { view } = fixture([p()], 1);
    const tr = view.state.tr.replaceSelectionWith(schema.node('mathBlock'));
    view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, 0)).setMeta('addToHistory', false));
    assert.equal(view.state.doc.childCount, 1);
    assert.equal(view.state.selection.node.type.name, 'mathBlock');
    assert.equal(undo(view.state), false);
});

test('空代码块从内部或下方一次退出，撤销后保留原始选区', () => {
    for (const text of ['', '\u200B']) {
        const code = schema.node('codeBlock', null, text ? schema.text(text) : []);
        for (const pos of [code.nodeSize - 1, code.nodeSize + 1]) {
            const { view, press } = fixture([code, p()], pos);
            const before = view.state;
            assert.ok(press('Backspace'));
            assert.ok(view.state.doc.eq(schema.node('doc', null, [p()])));
            assert.ok(undo(view.state, view.dispatch));
            assert.ok(view.state.doc.eq(before.doc));
            assert.ok(view.state.selection.eq(before.selection));
        }
    }
    const { press } = fixture([schema.node('codeBlock', null, schema.text('x'))], 2);
    assert.equal(press('Backspace'), false);
});

test('插入代码块和表格时，收尾空段和占位随插入一起撤销', () => {
    for (const block of [table('', ''), schema.node('codeBlock')]) {
        const { view } = fixture([p('AB'), p()], 5);
        const before = view.state;
        const tr = view.state.tr.replaceSelectionWith(block);
        view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(5))));
        assert.equal(view.state.doc.lastChild.type.name, 'paragraph');
        assert.equal(view.state.selection.$cursor.parent.textContent, '\u200B');
        assert.ok(undo(view.state, view.dispatch));
        assert.ok(view.state.doc.eq(before.doc));
        assert.ok(view.state.selection.eq(before.selection));
    }
});

test('选择首个空格可退格选整表，表内空格不重复回填，也不删相邻格', () => {
    const { view, press } = fixture([table('', ''), p()], 4);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 8)));
    assert.equal(view.state.selection.$cursor.parent.textContent, '\u200B');
    const state = view.state;
    assert.ok(press('Backspace'));
    assert.equal(view.state, state);
    view.dispatch(view.state.tr.delete(8, 9));
    assert.equal(view.state.selection.$cursor.parent.content.size, 0);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
    assert.ok(press('Backspace'));
    assert.equal(view.state.selection.node.type.name, 'table');
});

test('补行不把跨单元格的选区改成文字选区', () => {
    const { view, tail } = fixture([table('A', 'B')], doc => CellSelection.create(doc, 7, 2));
    const original = view.state.selection;
    assert.ok(tail.ensure());
    assert.ok(view.state.selection.eq(original));
});

test('连续打字后立即插表，撤销只撤掉插入动作', () => {
    const { view } = fixture([p()], 1);
    view.dispatch(view.state.tr.insertText('AB'));
    const before = view.state;
    const tr = view.state.tr;
    beginBlockEdit({ tr });
    tr.replaceSelectionWith(table('', ''));
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(5))));
    assert.equal(view.state.doc.lastChild.type.name, 'paragraph');
    assert.ok(undo(view.state, view.dispatch));
    assert.ok(view.state.doc.eq(before.doc));
    assert.ok(view.state.selection.eq(before.selection));
});
