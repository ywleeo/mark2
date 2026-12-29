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

test('Editorial 仅有文件和大纲并显示文章标题，Classic 保留目录树状态和文件名', async t => {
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
    const label = element();
    let excerpt;
    label.after = el => { excerpt = el; };
    const tab = { id: '/a.md', path: '/a.md', label: 'a.md' };
    const tabManager = {
        root: element(), render() { label.textContent = tab.label; },
        getAllTabs: () => [tab], scrollActiveTabIntoView() {},
        getRenderedTabElements: () => [{ dataset: { tabId: tab.id }, querySelector: selector => selector === '.tab-label' ? label : excerpt }],
    };
    const nav = setupClassicNavigation({
        tabManager,
        fileTree: { getRootPaths: () => roots }, recentFilesService: { getRecentFiles: () => [] },
        getManager: () => manager, openFileOnly() {}, openFolderOnly: () => opened++,
    });
    const [files, folders, outline, actions] = sidebar.children.find(el => el.className === 'classic-segments').children;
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
    const switchSkin = skin => {
        document.documentElement.dataset.appSkin = skin;
        document.dispatchEvent(new Event('workspace-profile-changed'));
        assert.equal(nav.active, true);
        assert.equal(tabManager.vertical, true);
        assert.equal(sidebar.children.filter(el => el.className === 'classic-segments').length, 1);
    };
    switchSkin('editorial');
    assert.equal(files.textContent, 'documentLibrary.files');
    assert.equal(actions.hidden, false);
    assert.equal(tabManager.newTabHost, actions.children[0]);
    nav.syncLibrary([{ path: '/a.md', label: '风从山中来', excerpt: '第一阵风。' }]);
    assert.equal(excerpt.textContent, '第一阵风。');
    nav.syncLibrary([{ path: '/a.md', label: '风从山中来', excerpt: '雨停了。' }]);
    assert.equal(excerpt.textContent, '雨停了。');
    assert.equal(label.textContent, '风从山中来');
    assert.equal(tab.label, 'a.md');
    assert.equal(nav.docs[0].label, '风从山中来');
    assert.equal(folders.hidden, true);
    assert.equal(open.hidden, true);
    check('files', files);
    switchSkin('classic');
    assert.equal(folders.hidden, false);
    assert.equal(actions.hidden, true);
    assert.equal(tabManager.newTabHost, null);
    assert.equal(files.textContent, 'classic.files');
    assert.equal(nav.docs[0].label, 'a.md');
    check('folders', folders);
    switchSkin('editorial');
    tap(outline);
    check('outline', outline);
    switchSkin('classic');
    assert.equal(label.textContent, 'a.md');
    check('outline', outline);
    switchSkin('editorial');
    check('outline', outline);
    roots.push('/restored');
    nav.syncRoots();
    check('outline', outline);
    tap(files);
    check('files', files);
    switchSkin('classic');
    check('folders', folders);
    roots.length = 0;
    nav.syncRoots();
    assert.equal(open.hidden, false);
    switchSkin('editorial');
    assert.equal(open.hidden, true);
    await nav.showFolders();
    assert.equal(opened, 1);
    check('files', files);
    nav.dispose();
});
