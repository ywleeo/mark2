/** 覆盖 Markdown 文件加载时的滚动位置初始化和标签页恢复。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@tiptap/pm/state';
import { ContentLoader } from '../src/components/markdown-editor/ContentLoader.js';
import { TabStateManager } from '../src/components/markdown-editor/TabStateManager.js';
import { SourceScrollManager } from '../src/components/markdown-editor/SourceScrollManager.js';
import { NavigationHighlightExtension, navigationHighlightPluginKey } from '../src/extensions/NavigationHighlightExtension.js';
import { SearchExtension, searchPluginKey } from '../src/extensions/SearchExtension.js';
import { createMarkdownParser } from '../src/modules/markdownPipeline.js';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';

test('打开新 Markdown 文件时滚动到顶部，切回原标签页时恢复原位置', async t => {
    const schema = createMarkdownTestSchema();
    const scrollContainer = { scrollTop: 0 };
    const frames = [];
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
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(scrollContainer.scrollTop, 0);
});

test('侧栏首处与后续命中使用相同装饰，滚到首处且保留文内搜索状态', () => {
    const parser = createMarkdownParser(createMarkdownTestSchema());
    const doc = parser.parse('# 标题\n\n😀 **Orchid+**\n\n在下一段 orchid+，另有 orchidx。');
    const [navigationPlugin] = NavigationHighlightExtension.config.addProseMirrorPlugins();
    const [findPlugin] = SearchExtension.config.addProseMirrorPlugins.call({
        options: SearchExtension.config.addOptions(),
    });
    const navigationCommands = NavigationHighlightExtension.config.addCommands();
    const findCommands = SearchExtension.config.addCommands();
    const scrollCalls = [];
    const editor = {
        state: EditorState.create({ doc, plugins: [navigationPlugin, findPlugin] }),
        commands: {
            /** 通过真实事务注册导航命中。 */
            setNavigationHighlights(ranges) {
                return navigationCommands.setNavigationHighlights(ranges)({
                    state: editor.state, dispatch: tr => { editor.state = editor.state.apply(tr); },
                });
            },
        },
        view: {
            dom: {
                /** 模拟首个装饰元素及滚动行为。 */
                querySelector(selector) {
                    assert.equal(selector, '.workspace-search-document-match');
                    return { scrollIntoView: options => scrollCalls.push(options) };
                },
            },
            /** 模拟恢复标签页时安装缓存状态。 */
            updateState(state) { editor.state = state; },
        },
    };
    findCommands.setSearchTerm('下一段')({
        state: editor.state, dispatch: tr => { editor.state = editor.state.apply(tr); },
    });
    const scrolling = new SourceScrollManager(() => editor, () => null);
    assert.equal(scrolling.highlightTextMatches('orchid+'), true);
    const ranges = navigationHighlightPluginKey.getState(editor.state);
    assert.deepEqual(ranges.map(({ from, to }) => doc.textBetween(from, to)), ['Orchid+', 'orchid+']);
    const decorations = navigationPlugin.props.decorations(editor.state).find();
    assert.deepEqual(decorations.map(decoration => decoration.type.attrs.class),
        ['workspace-search-document-match', 'workspace-search-document-match']);
    assert.deepEqual(scrollCalls, [{ block: 'center', inline: 'nearest' }]);
    assert.equal(searchPluginKey.getState(editor.state).searchTerm, '下一段');

    const tabs = new TabStateManager({
        getEditor: () => editor, getScrollContainer: () => null,
        getCurrentMarkdown: () => 'source', getOriginalMarkdown: () => 'source',
        setOriginalMarkdown() {}, setContentChanged() {},
    });
    tabs.save('result');
    assert.equal(tabs.restore('result', 'source'), true);
    assert.equal(navigationHighlightPluginKey.getState(editor.state), null);
    assert.equal(searchPluginKey.getState(editor.state).searchTerm, '下一段');
});
