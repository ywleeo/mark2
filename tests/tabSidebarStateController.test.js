/** 验证侧栏的标签隔离、默认值及大纲与编辑器的绑定时机。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTabSidebarStateController } from '../src/app/tabSidebarStateController.js';
import { createToolbarController } from '../src/app/toolbarController.js';
import { createDocumentManager } from '../src/core/documents/DocumentManager.js';
import { isMarkdownFilePath } from '../src/utils/fileTypeUtils.js';

/** 用可直接操作的显隐状态模拟用户在侧栏按钮上的选择。 */
function createSidebar({ initialPath = null, open = false, captureOnLeave = false } = {}) {
    const view = { open, defaultOpen: false, applied: [] };
    const state = createTabSidebarStateController({
        initialPath,
        getOpen: captureOnLeave ? () => view.open : undefined,
        getDefaultOpen: () => view.defaultOpen,
        setOpen(path, value) {
            view.open = value;
            view.applied.push([path, value]);
        },
    });
    /** 手动切换时通知大纲控制器，自动 show/hide 不走该入口。 */
    function toggle() {
        view.open = !view.open;
        state.remember(view.open);
    }
    return { view, state, toggle };
}

/** 默认关闭时继续保留各个标签的选择，关闭后不继承。 */
test('文档侧栏显隐按 tab 恢复，新 tab 默认关闭且关闭后不继承旧状态', () => {
    const { view, state } = createSidebar({ initialPath: '/first.md', open: true, captureOnLeave: true });
    state.activate('/second.md');
    assert.equal(view.open, false);
    view.open = true;
    state.activate('/third.md');
    assert.equal(view.open, false);
    state.activate('/second.md');
    assert.equal(view.open, true);
    state.forget('/second.md');
    state.activate('/first.md');
    assert.equal(view.open, true);
    state.activate('/second.md');
    assert.equal(view.open, false);
});

/** 重命名事件可先于或晚于视图切换，显式关闭也需要迁移。 */
test('重命名保留手动选择，包括与默认值相反的关闭状态', () => {
    const { view, state, toggle } = createSidebar();
    view.defaultOpen = true;
    state.activate('/before.md');
    toggle();
    state.activate('/after.md');
    state.rename('/before.md', '/after.md');
    assert.equal(view.open, false);
    toggle();
    state.rename('/after.md', '/renamed.md');
    state.activate('/renamed.md');
    state.activate(null);
    state.activate('/renamed.md');
    assert.equal(view.open, true);
});

/** 未手动切换的标签跟随最新偏好，两种侧栏独立工作。 */
test('大纲默认值作用于已访问文档，不覆盖手动选择或改变 AI 侧栏', () => {
    const toc = createSidebar();
    const ai = createSidebar({ captureOnLeave: true });
    /** 同一活动文档分别通知两个侧栏。 */
    function activate(path) {
        toc.state.activate(path);
        ai.state.activate(path);
    }
    toc.view.defaultOpen = true;
    activate('/a.md');
    assert.deepEqual([toc.view.open, ai.view.open], [true, false]);
    toc.toggle();
    ai.view.open = true;
    activate('/a.md');
    assert.equal(toc.view.open, false);
    activate('/b.md');
    assert.deepEqual([toc.view.open, ai.view.open], [true, false]);
    activate('/a.md');
    assert.deepEqual([toc.view.open, ai.view.open], [false, true]);
    toc.state.forget('/a.md');
    activate('/a.md');
    assert.equal(toc.view.open, true);
    toc.view.defaultOpen = false;
    toc.state.refreshDefault();
    assert.equal(toc.view.open, false);
    activate('/c.md');
    assert.equal(toc.view.open, false);
    activate('/b.md');
    assert.equal(toc.view.open, false);
});

/** 回放先预览两篇、打开设置、再轮流预览新旧文档的顺序。 */
test('启用大纲后当前文档立即展开，先前预览过的 Markdown 也会展开', () => {
    const { view, state } = createSidebar();
    state.activate('/a.md');
    state.activate('/b.md');
    assert.equal(view.open, false);
    view.defaultOpen = true;
    state.refreshDefault();
    assert.equal(view.open, true);
    for (const path of ['/c.md', '/a.md', '/b.md', '/d.md', '/b.md', '/a.md']) {
        state.activate(path);
        assert.equal(view.open, true, path);
    }
});

/** 监测共享预览被替换时不发 close 的实际文档生命周期。 */
test('共享预览替换后清除旧选择，仍打开的固定标签保留选择', () => {
    const { view, state, toggle } = createSidebar();
    const documents = createDocumentManager();
    documents.subscribe(event => {
        if (event.type === 'open' && !event.document.pinned) {
            state.forgetClosed(path => documents.getDocumentByPath(path));
        }
        if (event.type === 'activate') state.activate(event.path);
    });
    view.defaultOpen = true;
    documents.openDocument('/pinned.md', { pinned: true });
    toggle();
    documents.openDocument('/a.md', { pinned: false });
    toggle();
    documents.openDocument('/b.md', { pinned: false });
    assert.equal(view.open, true);
    documents.openDocument('/a.md', { pinned: false });
    assert.equal(view.open, true);
    documents.openDocument('/pinned.md', { pinned: true });
    assert.equal(view.open, false);
    view.defaultOpen = false;
    state.refreshDefault();
    view.defaultOpen = true;
    state.refreshDefault();
    assert.equal(view.open, false);
});

/** 走真实工具栏同步流程，覆盖启动恢复和跨视图切换。 */
test('大纲等待 Markdown 编辑器就绪，源码和非 Markdown 视图暂时收起', () => {
    const { view, state, toggle } = createSidebar();
    view.defaultOpen = true;
    let path = '/restored.md';
    let mode = 'markdown';
    let manager = null;
    let editor = null;
    const { syncToolbarWithCurrentContext: sync } = createToolbarController({
        tocSidebarState: state,
        getCurrentFile: () => path,
        getActiveViewMode: () => mode,
        getMarkdownToolbarManager: () => manager,
        getMarkdownEditor: () => editor,
        getCodeEditor: () => ({ state: { doc: {} } }),
        getToggleMarkdownCodeMode: () => null,
        isMarkdownFilePath,
    });
    sync();
    manager = {
        /** 模拟首次绑定编辑器。 */
        initialize(target) {
            this.isInitialized = true;
            this.editorInstance = target;
        },
        /** 模拟切换编辑器。 */
        updateEditor(target) { this.editorInstance = target; },
        /** 工具栏本身保持隐藏，不影响大纲。 */
        hide() {},
    };
    sync();
    editor = {};
    sync();
    assert.deepEqual(view.applied, []);
    editor = { state: { doc: {} } };
    sync();
    sync();
    assert.deepEqual(view.applied, [['/restored.md', true]]);
    mode = 'code';
    sync();
    assert.equal(view.open, false);
    mode = 'markdown';
    sync();
    assert.equal(view.open, true);
    toggle();
    path = '/preview.pdf';
    sync();
    mode = 'pdf';
    sync();
    path = '/other.markdown';
    sync();
    assert.equal(view.open, false);
    mode = 'markdown';
    sync();
    assert.equal(view.open, true);
    path = '/restored.md';
    sync();
    assert.equal(view.open, false);
    path = null;
    sync();
    assert.equal(view.open, false);
});
