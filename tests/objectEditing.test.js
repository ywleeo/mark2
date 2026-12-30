import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, TextSelection, NodeSelection } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import { Editor, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Table, TableHeader, TableCell, TableRow } from '@tiptap/extension-table';
import { MathBlock, MathInline } from '../src/extensions/MathBlock.js';
import { DetailsBlock, DetailsSummary } from '../src/extensions/DetailsBlock.js';
import { SourcePos } from '../src/extensions/SourcePos.js';
import { createBlockEditingPlugin } from '../src/components/markdown-editor/blockEditing.js';
import { insertBlock } from '../src/components/markdown-editor/documentEditing.js';
import { editTable, handleObjectKey, tableTarget } from '../src/components/markdown-editor/objectEditing.js';
import { editFormula } from '@mark2/editor/objectMenu';
import { createMarkdownParser, createMarkdownSerializer } from '../src/modules/markdownPipeline.js';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';

function fixture(markdown) {
    const editor = new Editor({
        element: null, extensions: [StarterKit, MathBlock, MathInline, DetailsBlock, DetailsSummary, SourcePos, Table, TableHeader, TableRow, TableCell,
            Node.create({ name: 'image', inline: true, group: 'inline', atom: true })],
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    const { schema } = editor;
    const doc = createMarkdownParser(schema).parse(markdown);
    const view = {
        editable: true, state: EditorState.create({ doc, plugins: [history(), createBlockEditingPlugin()] }),
        dispatch(tr) { this.state = this.state.apply(tr); this.state.doc.check(); },
    };
    const model = { view, get state() { return view.state; }, can: () => ({ undoInputRule: () => false }) };
    const select = (pos, to = pos) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos, to)));
    const press = (key, options) => handleObjectKey(view, { key, ...options }, model);
    const edit = action => editTable(view, tableTarget(view.state), action);
    const serialize = () => createMarkdownSerializer(schema).serialize(view.state.doc).replace(/\u200B/g, '');
    editor.destroy();
    return { view, model, select, press, edit, serialize };
}

test('公式编辑不含分隔符换行，直接确认不修改文稿或创建撤销记录', async () => {
    const latex = 't_{n} = t_{0} \\times 2^{n}';
    for (const suffix of ['', '\n\n## 下一节', '\n\n正文']) {
        const { model, view } = fixture('$$\n' + latex + '\n$$' + suffix);
        const original = view.state.doc;
        view.nodeDOM = () => null;
        view.focus = () => {};
        await editFormula(model, 0, () => true, {
            showMathBlockDialog: async initial => {
                assert.equal(initial.latex, latex);
                return { latex: initial.latex };
            },
        });
        assert.ok(view.state.doc.eq(original));
        assert.equal(undo(view.state), false);
    }
});

test('块公式反复保存不增加空行，保留内部换行、缩进和行内公式', () => {
    const body = '  a + b \\\\\n\n    + c';
    const source = '$$\n' + body + '\n$$\n\n行内 $x$';
    let current = '$$\n \n' + body + '\n\n$$\n\n行内 $x$';
    for (let i = 0; i < 3; i++) {
        const { view, serialize } = fixture(current);
        assert.equal(view.state.doc.firstChild.attrs.latex, body);
        current = serialize();
        assert.equal(current, source);
    }
});

test('行首按级回退，正文、非空选区、快捷键与组合输入不拦截', () => {
    const { view, select, press } = fixture('~~~python\nprint(1)\n~~~\n\n继续');
    select(1);
    for (const [key, offset] of [['Tab', 4], ['Tab', 8], ['Backspace', 4], ['Backspace', 0]]) {
        assert.ok(press(key));
        assert.equal(view.state.selection.$from.parentOffset, offset);
        assert.equal(view.state.doc.firstChild.textContent, ' '.repeat(offset) + 'print(1)');
    }
    assert.ok(undo(view.state, tr => view.dispatch(tr)));
    assert.equal(view.state.doc.firstChild.textContent, '    print(1)');
    select(5);
    assert.equal(press('Backspace', { isComposing: true }), false);
    assert.equal(press('Backspace', { metaKey: true }), false);
    select(1, 4);
    assert.equal(press('Backspace'), false);
    select(6);
    assert.equal(press('Backspace'), false);
    assert.ok(press('Tab', { shiftKey: true }));
    assert.equal(view.state.doc.firstChild.textContent, 'print(1)');
});

test('表格插入后对准目标格，末格 Tab 新增行，按列对齐并保存', () => {
    const { view, select, edit, press, serialize } = fixture('| 参数 | 秒数 |\n| --- | --- |\n| 慢门 | 8 |\n\n后文');
    select(4);
    assert.ok(press('Tab'));
    assert.ok(edit('addRowAfter'));
    assert.equal(tableTarget(view.state).top, 1);
    assert.equal(tableTarget(view.state).left, 1);
    assert.ok(edit('right'));
    assert.match(serialize(), /\| --- \| ---: \|/);
    assert.ok(press('Enter'));
    assert.equal(view.state.selection.$from.parent.textContent, '8');
    assert.ok(press('Tab'));
    assert.equal(tableTarget(view.state).top, 3);
    assert.equal(tableTarget(view.state).left, 0);
    assert.equal(view.state.doc.firstChild.lastChild.lastChild.attrs.markdownAlignment, 'right');
    assert.ok(edit('addColumnAfter'));
    assert.equal(tableTarget(view.state).left, 1);
    assert.ok(edit('deleteColumn'));
    assert.ok(edit('deleteRow'));
    assert.ok(edit('clear'));
    assert.ok(press('Enter', { metaKey: true }));
    assert.equal(view.state.selection.$cursor.depth, 1);
    assert.equal(view.state.doc.lastChild.textContent, '后文');
});

for (const type of ['codeBlock', 'mathBlock', 'table', 'image']) {
    test('句中插入、退出、删除后恢复同一段的软换行和加粗，支持撤销重做 · ' + type, () => {
        const { view, model, select, press } = fixture('前文\n**后文**\n\n下一段');
        select(3);
        const original = view.state.doc;
        insertBlock(model, type, type === 'image' ? 'figure' : 'cursor', { type, attrs: { latex: 'x' } });
        if (type === 'table' || type === 'codeBlock') {
            assert.equal(view.state.selection.$cursor.parent.type.name, type === 'table' ? 'paragraph' : 'codeBlock');
            view.dispatch(view.state.tr.insertText('a'));
            assert.ok(press('Enter', { metaKey: true }));
        }
        assert.equal(view.state.selection.$cursor.parent.textContent, '后文');
        const before = view.state.doc;
        assert.ok(press('Backspace'));
        assert.equal(view.state.selection.node.type.name, type);
        assert.ok(press('Backspace', { repeat: true }));
        assert.ok(view.state.doc.eq(before));
        assert.ok(press('Backspace'));
        assert.ok(view.state.doc.eq(original), view.state.doc.toString());
        assert.ok(undo(view.state, tr => view.dispatch(tr)));
        assert.ok(view.state.doc.eq(before));
        assert.ok(redo(view.state, tr => view.dispatch(tr)));
        assert.ok(view.state.doc.eq(original));
    });
}

test('新代码块只含输入法占位和缩进时，先删缩进，再删空块', () => {
    const { model, view, select, press } = fixture('前文后文');
    select(3);
    const original = view.state.doc;
    insertBlock(model, 'codeBlock', 'cursor');
    assert.ok(press('Tab'));
    assert.ok(press('Backspace'));
    assert.equal(view.state.selection.$from.parent.type.name, 'codeBlock');
    assert.ok(press('Backspace'));
    assert.ok(view.state.doc.eq(original));
});

test('插入对象后新加的独立段落不被合并，Esc 离开代码时不写入文稿', () => {
    const { model, view, select, press } = fixture('前文后文');
    select(3);
    insertBlock(model, 'codeBlock', 'cursor');
    const pos = view.state.selection.$cursor.after();
    const { schema, tr } = view.state;
    tr.insert(pos, schema.nodes.paragraph.create(null, schema.text('新增一段')));
    view.dispatch(tr);
    const original = view.state.doc;
    assert.ok(press('Escape'));
    assert.ok(view.state.doc.eq(original));
    assert.ok(press('Backspace'));
    assert.equal(view.state.doc.childCount, 3);
    assert.equal(view.state.doc.child(1).textContent, '新增一段');
});

test('行内图片删除只删除图片；只剩一列表格时先选表，不清空整表', () => {
    const { view, select, press, edit } = fixture('前![图](a.jpg)后\n\n| x |\n| --- |\n| 值 |');
    select(3);
    assert.ok(press('Backspace'));
    assert.ok(view.state.selection instanceof NodeSelection);
    assert.ok(press('Backspace'));
    assert.equal(view.state.doc.firstChild.textContent, '前后');
    select(view.state.doc.firstChild.nodeSize + 4);
    assert.ok(edit('deleteColumn'));
    assert.equal(view.state.selection.node.type.name, 'table');
});

test('图片宽度、标题与 alt 独立往返；普通图片不添加宽度标记', () => {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const source = '![说明](photo.png "秋天的海")<!--mark2-width:75%-->\n\n![另一张](other.png)';
    const doc = parser.parse(source);
    assert.equal(doc.firstChild.firstChild.attrs.displayWidth, 75);
    assert.equal(doc.firstChild.firstChild.attrs.title, '秋天的海');
    assert.equal(doc.lastChild.firstChild.attrs.displayWidth, null);
    assert.equal(createMarkdownSerializer(schema).serialize(doc).trim(), source);
});
