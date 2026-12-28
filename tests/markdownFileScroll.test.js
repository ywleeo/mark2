/** 覆盖 Markdown 文件加载时的滚动位置初始化和标签页恢复。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import { EditorState } from '@tiptap/pm/state';
import { ContentLoader } from '../src/components/markdown-editor/ContentLoader.js';
import { SourcePreservingMarkdownSerializer } from '../src/components/markdown-editor/SourcePreservingMarkdownSerializer.js';
import { TabStateManager } from '../src/components/markdown-editor/TabStateManager.js';
import { createMarkdownParser, createMarkdownSerializer } from '../src/modules/markdownPipeline.js';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';

test('打开新 Markdown 文件时滚动到顶部，切回原标签页时恢复原位置', async t => {
    const schema = createMarkdownTestSchema();
    const scrollContainer = { scrollTop: 0 };
    const frames = [];
    const ready = [];
    const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => frames.push(callback);
    t.after(() => {
        if (originalRequestAnimationFrame) globalThis.requestAnimationFrame = originalRequestAnimationFrame;
        else delete globalThis.requestAnimationFrame;
    });
    const editor = {
        state: EditorState.create({ schema }),
        /** 无 DOM 的编辑器无需切换 contenteditable。 */
        setEditable() {},
        emit(name) {
            if (name !== 'mark2:document-ready') return;
            assert.equal(loader.isLoadingFile, false);
            ready.push(editor.state.doc.firstChild.textContent);
        },
        view: {
            /** 应用内容替换事务，模拟复用独立于编辑器 DOM 的滚动容器。 */
            dispatch(tr) { editor.state = editor.state.apply(tr); },
            /** 安装新建或恢复的标签页状态。 */
            updateState(state) { editor.state = state; },
        },
    };
    const loader = new ContentLoader({
        getEditor: () => editor,
        markdownParser: createMarkdownParser(schema),
        setUpdateSuppressed: () => {},
        getTabStateManager: () => tabs,
        getSearchBoxManager: () => null,
        getCodeCopyManager: () => null,
        getTrailingParagraphManager: () => null,
        getScrollContainer: () => scrollContainer,
        getSaveManager: () => null,
        getFocusManager: () => null,
    });
    const tabs = new TabStateManager({
        getEditor: () => editor,
        getScrollContainer: () => scrollContainer,
        getCurrentMarkdown: () => loader.getMarkdown(),
        getOriginalMarkdown: () => loader.originalMarkdown,
        setOriginalMarkdown: value => { loader.originalMarkdown = value; },
        setContentChanged: value => { loader.contentChanged = value; },
    });

    /** 通过与 Markdown 编辑器一致的准备和加载流程切换标签页。 */
    async function openFile(path, content, onReady) {
        // 主窗口先预加载，再由 MarkdownEditor.attachDocument 准备同一个目标。
        loader.prepareForDocument(null, path, path);
        loader.prepareForDocument(null, path, path);
        await loader.loadFile(null, path, content, { tabId: path, autoFocus: false, onReady });
    }

    const firstContent = '# 第一篇\n\n正文。\n\n';
    await openFile('/first.md', firstContent);
    scrollContainer.scrollTop = 800;
    await openFile('/second.md', '# 第二篇\n\n正文。\n\n');
    assert.equal(scrollContainer.scrollTop, 0);
    assert.equal(editor.state.selection.head, 1);

    await openFile('/first.md', firstContent, () => { scrollContainer.scrollTop = 800; });
    assert.equal(scrollContainer.scrollTop, 800);

    // 快速切换时，上一页排队的恢复操作不能覆盖当前页面的位置。
    await openFile('/third.md', '# 第三篇\n\n正文。\n\n');
    assert.deepEqual(ready, ['第一篇', '第二篇', '第一篇', '第三篇']);
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(scrollContainer.scrollTop, 0);
});

test('未固定标签按文档保留多轮已保存编辑的撤销历史', async () => {
    const schema = createMarkdownTestSchema();
    let suppressed = false;
    const editor = {
        state: EditorState.create({ schema, plugins: [history()] }),
        setEditable() {},
        view: {
            dispatch(tr) {
                editor.state = editor.state.apply(tr);
                if (tr.docChanged && !suppressed) loader.contentChanged = true;
            },
            updateState(state) { editor.state = state; },
        },
    };
    const loader = new ContentLoader({
        getEditor: () => editor,
        markdownParser: createMarkdownParser(schema),
        sourcePreservingSerializer: new SourcePreservingMarkdownSerializer({ markdownSerializer: createMarkdownSerializer(schema) }),
        setUpdateSuppressed: value => { suppressed = value; },
        getTabStateManager: () => tabs,
        getSearchBoxManager: () => null,
        getCodeCopyManager: () => null,
        getTrailingParagraphManager: () => null,
        getScrollContainer: () => null,
        getSaveManager: () => null,
        getFocusManager: () => null,
    });
    const tabs = new TabStateManager({
        getEditor: () => editor,
        getScrollContainer: () => null,
        getCurrentMarkdown: () => loader.getMarkdown(),
        getOriginalMarkdown: () => loader.originalMarkdown,
        getContentChanged: () => loader.contentChanged,
        getSourcePreservationState: () => loader.getSourcePreservationState(),
        setSourcePreservationState: snapshot => loader.restoreSourcePreservationState(snapshot),
        setOriginalMarkdown: value => { loader.originalMarkdown = value; },
        setContentChanged: value => { loader.contentChanged = value; },
    });
    const path = '/preview.md';
    const original = 'Original.\n\n';
    const open = async (filePath, content, tabId = null) => {
        loader.prepareForDocument(null, filePath, tabId);
        loader.prepareForDocument(null, filePath, tabId);
        await loader.loadFile(null, filePath, content, { tabId, autoFocus: false });
    };
    await open(path, original);
    assert.equal(loader.currentTabId, path);
    for (const [index, input] of ['First ', 'Second ', 'Third '].entries()) {
        editor.view.dispatch(editor.state.tr.insertText(input, 1).setTime((index + 1) * 1000));
        loader.originalMarkdown = loader.getMarkdown();
        loader.contentChanged = false;
        await open(path, loader.originalMarkdown, path);
    }
    const saved = loader.originalMarkdown;
    await open('/next.md', 'Unrelated.\n\n');
    assert.equal(undoDepth(editor.state), 0);
    await open(path, saved);
    assert.equal(undoDepth(editor.state), 3);
    for (let i = 0; i < 3; i += 1) assert.equal(undo(editor.state, editor.view.dispatch), true);
    assert.equal(loader.getMarkdown(), original);
});
