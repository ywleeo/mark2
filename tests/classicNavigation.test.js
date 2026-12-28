import test from 'node:test';
import assert from 'node:assert/strict';
import { CLASSIC_HISTORY, navigationHistory as history } from '../src/modules/navigationHistory.js';

function setup(t) {
    history.setActiveLane(CLASSIC_HISTORY);
    const visited = [];
    history.setNavigator(path => {
        history.record(path);
        visited.push(path);
    });
    t.after(() => {
        history.setNavigator(null);
        history.dropLane(CLASSIC_HISTORY);
        history.dropLane('shared-preview');
    });
    return visited;
}

test('Classic 按访问顺序跨草稿后退，另存后仍可前进，Editorial 预览栈独立', async t => {
    const visited = setup(t);
    history.record('/a.md');
    history.record('untitled://b.md');
    history.record('/c.md');
    await history.goBack();
    assert.deepEqual(history.classicVisits(), ['untitled://b.md', '/a.md']);
    history.renameClassicPath('untitled://b.md', '/b.md');
    history.setActiveLane('shared-preview');
    history.record('untitled://b.md');
    history.record('/unrelated.md');
    assert.equal(history.canGoBack(), false);
    history.setActiveLane(CLASSIC_HISTORY);
    await history.goForward();
    await history.goBack();
    assert.deepEqual(visited, ['untitled://b.md', '/c.md', '/b.md']);
    history.record('/d.md');
    assert.equal(history.canGoForward(), false);
    assert.deepEqual(history.classicVisits(), ['/d.md', '/b.md', '/a.md']);
});

test('关闭时清除草稿并合并重复访问，失败的导航不会移动游标', async t => {
    const visited = setup(t);
    for (const path of ['/a.md', 'untitled://b.md', '/a.md', '/c.md']) history.record(path);
    history.dropLane('untitled://b.md');
    await history.goBack();
    assert.deepEqual(visited, ['/a.md']);
    assert.equal(history.canGoBack(), false);
    history.setNavigator(() => false);
    await history.goForward();
    assert.equal(history.canGoForward(), true);
    history.dropLane('/c.md');
    assert.equal(history.canGoForward(), false);
    history.dropLane('/a.md');
    assert.deepEqual(history.classicVisits(), []);
});

test('Classic 三个入口独立切换，保留文件树，空目录只在点打开时才调出选择框', async t => {
    const { registerHooks } = await import('node:module');
    const imports = registerHooks({
        resolve(id, ctx, next) {
            if (id.endsWith('i18n/index.js')) return { shortCircuit: true, url: 'data:text/javascript,export const t=k=>k' };
            return next(id, ctx);
        },
    });
    const { setupClassicNavigation } = await import('../src/components/ClassicNavigation.js');
    imports.deregister();

    function element() {
        return Object.assign(new EventTarget(), {
            children: [], dataset: {}, style: { removeProperty() {} },
            classList: { contains: name => name === 'is-paper-view' },
            setAttribute(key, value) { this[key] = value; },
            append(...items) { this.children.push(...items); },
            insertBefore(item) { this.append(item); },
            querySelector() { return null; },
            prepend() {}, before() {}, remove() {}, replaceChildren() {},
        });
    }
    const sidebar = element();
    const workspace = Object.assign(element(), { hidden: true });
    const document = Object.assign(element(), {
        body: element(), documentElement: element(), createElement: element,
        getElementById: id => ({ sidebar, workspaceSearchHost: workspace })[id] ?? element(),
    });
    document.documentElement.dataset.appSkin = 'classic';
    class Observer { observe() {} disconnect() {} }
    Object.assign(globalThis, { document, MutationObserver: Observer, ResizeObserver: Observer });
    t.after(() => {
        delete globalThis.document;
        delete globalThis.MutationObserver;
        delete globalThis.ResizeObserver;
    });
    const tocPanel = { isVisible: false };
    const manager = {
        toolbar: { tocPanel },
        toggleToc() {
            tocPanel.isVisible = !tocPanel.isVisible;
            document.dispatchEvent(new CustomEvent('toc-visibility-changed', { detail: tocPanel }));
        },
    };
    const roots = [];
    let opened = 0;
    const nav = setupClassicNavigation({
        tabManager: { root: element(), render() {}, getAllTabs: () => [], scrollActiveTabIntoView() {} },
        fileTree: { getRootPaths: () => roots }, recentFilesService: { getRecentFiles: () => [] },
        getManager: () => manager, openFileOnly() {}, openFolderOnly: () => opened++,
    });
    const [files, folders, outline] = sidebar.children.find(el => el.className === 'classic-segments').children;
    const open = sidebar.children.find(el => el.className === 'classic-open-folder');
    const tap = button => button.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'mouse', button: 0 }));
    function check(view, button) {
        assert.equal(sidebar.dataset.classicView, view);
        assert.deepEqual([files, folders, outline].filter(el => el['aria-pressed'] === 'true'), [button]);
    }
    check('files', files);
    tap(folders);
    check('folders', folders);
    assert.equal(open.hidden, false);
    assert.equal(opened, 0);
    tap(open);
    assert.equal(opened, 1);
    roots.push('/example');
    nav.syncRoots();
    assert.equal(open.hidden, true);
    tap(outline);
    check('outline', outline);
    tap(folders);
    check('folders', folders);
    assert.equal(opened, 1);
    tap(outline);
    tap(files);
    check('files', files);
    nav.dispose();
});
