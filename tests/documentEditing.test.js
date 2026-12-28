import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { MathBlock } from '../src/extensions/MathBlock.js';
import { blockEditMeta, createBlockEditingPlugin, handleBlockDeletion } from '../src/components/markdown-editor/blockEditing.js';
import {
    captureActionTarget, changeStyle, currentStyle, insertBlock, levels, matchesAction, prepareInsertion, slashQuery,
} from '../src/components/markdown-editor/documentEditing.js';

const paragraph = text => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });
const title = {
    type: 'heading', attrs: { level: 2 },
    content: [{ type: 'text', text: '散步路线', marks: [{ type: 'bold' }] }],
};

function fixture(first = title) {
    const editor = new Editor({
        element: null,
        extensions: [StarterKit, TaskList, TaskItem, Table, TableHeader, TableCell, TableRow, MathBlock,
            Node.create({ name: 'image', inline: true, group: 'inline', atom: true })],
        content: { type: 'doc', content: [first, paragraph('下一段')] },
    });
    // 无浏览器的状态测试只跳过 DOM 聚焦，命令与 schema 沿用真实 TipTap。
    const createChain = editor.chain.bind(editor);
    editor.chain = () => {
        const chain = createChain();
        chain.focus = () => chain;
        return chain;
    };
    return editor;
}

test('菜单和异步插入只允许作用到原文稿、原栏、原选区及同一个编辑器版本', () => {
    const source = fixture();
    const editor = { state: source.state, isEditable: true };
    const manager = { editorInstance: editor, editorType: 'tiptap' };
    const context = { paneId: 'primary', documentPath: '/a.md', viewMode: 'markdown' };
    let current = context;
    const { valid } = captureActionTarget(() => current, () => manager);
    assert.ok(valid());
    for (const change of [{ paneId: 'secondary' }, { documentPath: '/b.md' }, { viewMode: 'code' }]) {
        current = { ...context, ...change };
        assert.ok(!valid());
    }
    current = context;
    manager.editorInstance = { ...editor };
    assert.ok(!valid());
    manager.editorInstance = editor;
    editor.isEditable = false;
    assert.ok(!valid());
    editor.isEditable = true;
    assert.ok(valid());
    editor.state = source.state.apply(source.state.tr.setSelection(TextSelection.create(source.state.doc, 3)));
    assert.ok(!valid());
    editor.state = source.state.apply(source.state.tr.insertText('字', 4));
    assert.ok(!valid());
    editor.state = source.state;
    editor.isDestroyed = true;
    assert.ok(!valid());
    source.destroy();
});

test('标题菜单按目标级别设置，保留行内标记和相邻正文，当前级别不生成事务', () => {
    const editor = fixture();
    const before = editor.state;
    changeStyle(editor, 'heading2');
    assert.equal(editor.state, before);
    for (const level of levels) {
        changeStyle(editor, 'heading' + level);
        assert.equal(currentStyle(editor), 'heading' + level);
        assert.deepEqual(editor.getJSON().content[0].content, title.content);
        assert.equal(editor.state.doc.lastChild.textContent, '下一段');
    }
});

for (const [action, type] of Object.entries({
    paragraph: 'paragraph', quote: 'blockquote', unorderedList: 'bulletList',
    orderedList: 'orderedList', taskList: 'taskList', codeBlock: 'codeBlock',
})) {
    test('标题改为 ' + action + ' 后移除标题语义，保留文字', () => {
        const editor = fixture();
        changeStyle(editor, action);
        const first = editor.state.doc.firstChild;
        assert.equal(first.type.name, type);
        assert.equal(first.textContent, '散步路线');
        assert.equal(first.firstChild?.type.name === 'heading', false);
        assert.equal(editor.state.doc.lastChild.textContent, '下一段');
        editor.state.doc.check();
    });
}
for (const [action, type] of Object.entries({
    table: 'table', horizontalRule: 'horizontalRule', mathBlock: 'mathBlock',
    codeBlock: 'codeBlock', taskList: 'taskList', quote: 'blockquote', image: 'paragraph',
})) {
    test('标题中间执行「在下方插入」' + action + ' 不切开标题，也不挤出空段', () => {
        const editor = fixture();
        editor.commands.setTextSelection(3);
        const titleBefore = editor.state.doc.firstChild;
        insertBlock(editor, action, 'below', { type: action, attrs: { latex: 'x' } });
        const { doc, selection } = editor.state;
        doc.check();
        assert.equal(doc.childCount, 3);
        assert.ok(doc.firstChild.eq(titleBefore));
        assert.equal(doc.child(1).type.name, type);
        assert.equal(doc.lastChild.textContent, '下一段');
        if (action === 'table') assert.equal(selection.$from.node(-1).type.name, 'tableHeader');
        if (action === 'image') assert.equal(doc.child(1).firstChild.type.name, 'image');
    });
}

for (const [action, type] of Object.entries({
    table: 'table', horizontalRule: 'horizontalRule', mathBlock: 'mathBlock', codeBlock: 'codeBlock',
    taskList: 'taskList', unorderedList: 'bulletList', quote: 'blockquote',
})) {
    test('正文行尾在此插入 ' + action + '，保留后续行与行内样式', () => {
        const first = paragraph('第一行');
        const rest = [{ type: 'text', text: '第二行', marks: [{ type: 'bold' }] },
            { type: 'hardBreak' }, { type: 'text', text: '第三行' }];
        first.content.push({ type: 'hardBreak' }, ...rest);
        for (const pos of [4, 5]) {
            const editor = fixture(first);
            editor.commands.setTextSelection(pos);
            insertBlock(editor, action, 'cursor', { type: action, attrs: { latex: 'x' } });
            const { doc, selection } = editor.state;
            doc.check();
            assert.equal(doc.childCount, 4);
            assert.deepEqual(doc.firstChild.toJSON(), paragraph('第一行'));
            assert.equal(doc.child(1).type.name, type);
            assert.deepEqual(doc.child(2).toJSON().content, rest);
            assert.equal(doc.lastChild.textContent, '下一段');
            if (action === 'horizontalRule') {
                assert.equal(selection.$from.parent, doc.child(2));
                assert.equal(selection.$from.parentOffset, 0);
            }
            editor.destroy();
        }
    });
}

test('自动折行处按光标拆分，段首段尾不多出空段', () => {
    for (const [pos, expected] of [[1, ['horizontalRule', '前文后文']], [3, ['前文', 'horizontalRule', '后文']], [5, ['前文后文', 'horizontalRule']]]) {
        const editor = fixture(paragraph('前文后文'));
        editor.commands.setTextSelection(pos);
        insertBlock(editor, 'horizontalRule', 'cursor');
        const nodes = [];
        editor.state.doc.forEach(node => nodes.push(node.textContent || node.type.name));
        assert.deepEqual(nodes, [...expected, '下一段']);
        editor.destroy();
    }
});

test('代码块插入后首字进入代码块，文末补段和段中换行都不抢光标', () => {
    const first = paragraph('第一句');
    first.content.push({ type: 'hardBreak' }, { type: 'text', text: '第二句' });
    for (const pos of [4, 8, 13]) {
        const editor = fixture(first);
        editor.commands.setTextSelection(pos);
        editor.view.updateState(editor.state.reconfigure({ plugins: [createBlockEditingPlugin()] }));
        insertBlock(editor, 'codeBlock', 'cursor');
        assert.equal(editor.state.selection.$cursor.parent.type.name, 'codeBlock');
        editor.view.dispatch(editor.state.tr.insertText('x'));
        const { doc, selection } = editor.state;
        doc.check();
        assert.equal(selection.$cursor.parent.textContent, '\u200Bx');
        assert.equal(doc.lastChild.type.name, 'paragraph');
        assert.equal(doc.lastChild.textContent, pos === 13 ? '' : '下一段');
        editor.destroy();
    }
});

test('正文图片在右键位置行内插入', () => {
    const editor = fixture(paragraph('前文后文'));
    editor.commands.setTextSelection(3);
    insertBlock(editor, 'image', 'cursor', { type: 'image' });
    assert.deepEqual(editor.getJSON().content[0].content, [
        { type: 'text', text: '前文' }, { type: 'image' }, { type: 'text', text: '后文' },
    ]);
    editor.destroy();
});

for (const breaks of [0, 1, 2]) {
    test('删掉本次插入的分割线后恢复同一段正文，原换行数 ' + breaks, () => {
        const first = paragraph('前文');
        for (let i = 0; i < breaks; i++) first.content.push({ type: 'hardBreak' });
        first.content.push({ type: 'text', text: '后文', marks: [{ type: 'bold' }] });
        for (const key of ['Backspace', 'Delete']) {
            const editor = fixture(first);
            const original = editor.state.doc;
            editor.commands.setTextSelection(breaks === 2 ? 4 : 3);
            insertBlock(editor, 'horizontalRule', 'cursor');
            if (key === 'Delete') editor.commands.setTextSelection(3);
            const view = {
                editable: true, state: editor.state.reconfigure({ plugins: [history()] }),
                dispatch(tr) { view.state = view.state.apply(tr); },
            };
            const inserted = view.state.doc;
            const press = () => handleBlockDeletion(view, { key }, { can: () => ({ undoInputRule: () => false }) });
            assert.ok(press());
            view.state.doc.check();
            assert.ok(view.state.doc.eq(original), view.state.doc.toString());
            assert.equal(view.state.selection.from, key === 'Backspace' ? 3 + breaks : 3);
            assert.ok(undo(view.state, tr => view.dispatch(tr)));
            assert.ok(view.state.doc.eq(inserted));
            assert.ok(press());
            assert.ok(view.state.doc.eq(original));
            editor.destroy();
        }
    });
}

test('正文在换行处插入后一次撤销恢复原换行和光标', () => {
    const first = paragraph('上行');
    first.content.push({ type: 'hardBreak' }, { type: 'text', text: '下行' });
    const editor = fixture(first);
    const { doc } = editor.state;
    const state = EditorState.create({ doc, plugins: [history()], selection: TextSelection.create(doc, 3) });
    const { tr } = state;
    prepareInsertion('cursor', 'horizontalRule')({ tr });
    tr.replaceSelectionWith(state.schema.nodes.horizontalRule.create());
    const next = state.apply(tr);
    assert.equal(next.doc.child(1).type.name, 'horizontalRule');
    assert.ok(undo(next, restore => {
        const previous = next.apply(restore);
        assert.ok(previous.doc.eq(doc));
        assert.ok(previous.selection.eq(state.selection));
    }));
    editor.destroy();
});

test('下方插入点与内容同一事务，撤销回到标题内原位置', () => {
    const { doc } = fixture().state;
    const state = EditorState.create({ doc, plugins: [history()], selection: TextSelection.create(doc, 3) });
    const { tr } = state;
    prepareInsertion('below')({ tr });
    tr.insertText('新增内容');
    assert.ok(tr.getMeta(blockEditMeta));
    const next = state.apply(tr);
    assert.equal(next.doc.child(1).textContent, '新增内容');
    assert.ok(undo(next, restore => {
        const previous = next.apply(restore);
        assert.ok(previous.doc.eq(doc));
        assert.ok(previous.selection.eq(state.selection));
    }));
});

test('斜杠仅匹配段首短命令，保留普通路径和文中斜杠', () => {
    for (const [text, expected] of [['/', ''], ['/hr', 'hr'], ['a/b', null], ['/tmp/foo', null], ['/a b', null]]) {
        const editor = fixture(paragraph(text));
        editor.commands.setTextSelection(text.length + 1);
        assert.equal(slashQuery(editor.state.selection), expected);
        if (expected !== null) {
            insertBlock(editor, 'horizontalRule', 'slash');
            assert.equal(editor.state.doc.firstChild.type.name, 'horizontalRule');
            assert.equal(editor.state.doc.textContent, '下一段');
        }
    }
});

test('功能查找支持日常说法、层级缩写和多语言关键字', () => {
    assert.ok(matchesAction('改标题', '三级标题', 'heading3'));
    assert.ok(matchesAction('H6', '六级标题', 'heading6', 'h6'));
    assert.ok(matchesAction('插入横线', '分割线', 'horizontalRule', '横线'));
    assert.ok(matchesAction('Equation', 'Equation', 'mathBlock'));
    assert.ok(!matchesAction('四级标题', '二级标题', 'heading2'));
});

test('右键标题后光标移到下一段，仍修改原标题。文稿发生更改时禁止恢复旧光标', () => {
    const source = fixture();
    source.commands.setTextSelection(5);
    const editor = {
        get state() { return source.state; }, isEditable: true, commands: source.commands,
    };
    const manager = { editorInstance: editor, editorType: 'tiptap' };
    const context = { paneId: 'primary', documentPath: '/a.md', viewMode: 'markdown' };
    const target = captureActionTarget(() => context, () => manager);
    source.commands.setTextSelection(source.state.doc.firstChild.nodeSize + 1);
    assert.equal(target.valid(), false);
    context.paneId = 'secondary';
    assert.equal(target.restoreCursor(), false);
    context.paneId = 'primary';
    assert.equal(target.restoreCursor(), true);
    assert.equal(source.state.selection.from, 5);
    changeStyle(source, 'heading3');
    assert.equal(source.state.doc.firstChild.attrs.level, 3);
    assert.equal(source.state.doc.lastChild.type.name, 'paragraph');
    assert.equal(target.restoreCursor(), false);
    source.destroy();
});
