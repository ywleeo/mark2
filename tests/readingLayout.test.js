import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { initializeReadingDefaults, isSingleArticle, paperTitleLabel } from '../src/app/readingLayout.js';
import { createLayoutControls } from '../src/app/layoutControls.js';
import { pageWidthKey, readPageWidth, savePageWidth } from '../src/components/markdown-toolbar/pageWidth.js';

// Node 不加载 WebView 的 JSON 语言包及 Tauri 语言初始化。
const hook = registerHooks({
    resolve(specifier, context, next) {
        if (specifier.endsWith('i18n/index.js')) {
            const source = 'export const t = (key, args) => key + (args?.count ?? ""); export const getLocale = () => "en";';
            return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
        }
        return next(specifier, context);
    },
});
const { createStatusBarController } = await import('../src/modules/statusBarController.js');
const { describeCorner } = await import('../src/components/PageCorner.js');
const { bindReadingStatus, countReadingWords, readingChapters } = await import('../src/modules/readingStatus.js');
hook.deregister();

function storage(values = {}) {
    const map = new Map(Object.entries(values));
    globalThis.window = {
        clearTimeout, setTimeout,
        localStorage: {
            getItem: key => map.get(key) ?? null,
            setItem: (key, value) => map.set(key, value),
            removeItem: key => map.delete(key),
        },
    };
    return map;
}

const visible = 'mark2:toolbar:visible';
const settings = 'mark2:editor:settings';
test('窗口仅本地化自动生成的新稿编号，保留导入名、已命名草稿和磁盘文件名', () => {
    const title = (path, label) => paperTitleLabel({ path, label }, '未命名');
    assert.equal(title('untitled://untitled-1.md', 'untitled-1.md'), '未命名');
    assert.equal(title('untitled://旅途.md', '旅途.md'), '旅途.md');
    assert.equal(title('untitled://untitled-1.md', '镰仓散步'), '镰仓散步');
    assert.equal(title('/docs/untitled-1.md', 'untitled-1.md'), 'untitled-1.md');
    assert.equal(paperTitleLabel(null, '未命名'), '');
});

for (const [name, prior, expected] of [
    ['全新安装', {}, false],
    ['显式开启', { [visible]: 'true' }, true],
    ['显式隐藏', { [visible]: 'false', [settings]: '{}' }, false],
    ['旧版没有显隐记录', { [settings]: '{}' }, true],
    ['旧版仅有工作区', { 'mark2:workspace:state': '{}' }, true],
]) {
    test('工具栏偏好 · ' + name, () => {
        const map = storage(prior);
        initializeReadingDefaults();
        assert.equal(map.get(visible), String(expected));
        map.set(settings, '{}');
        initializeReadingDefaults();
        assert.equal(map.get(visible), String(expected));
    });
}

function element() {
    const el = new EventTarget();
    const classes = new Set();
    return Object.assign(el, {
        classList: {
            add: (...names) => names.forEach(name => classes.add(name)),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            contains: name => classes.has(name),
            toggle: (name, active) => active ? classes.add(name) : classes.delete(name),
        },
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
        dataset: {}, style: { removeProperty() {} },
    });
}

test('只自动收起单篇 Markdown，搜索临时展示，不改动两种布局的手动选择', () => {
    storage();
    const one = { markdown: true, tabs: 1, folders: 0, secondary: false, searching: false };
    for (const change of [{ tabs: 2 }, { folders: 1 }, { secondary: true }, { markdown: false }, { searching: true }]) {
        assert.equal(isSingleArticle({ ...one, ...change }), false);
    }
    const els = { sidebar: element(), sidebarResizer: element(), sidebarToggle: element() };
    globalThis.document = { body: element(), getElementById: id => els[id] };
    const hidden = () => document.body.classList.contains('is-sidebar-hidden');
    const controls = createLayoutControls({});
    controls.syncSidebarLayout(one);
    assert.ok(hidden());
    controls.syncSidebarLayout({ ...one, searching: true });
    assert.ok(!hidden());
    controls.syncSidebarLayout(one);
    assert.ok(hidden());
    controls.toggleSidebarVisibility();
    assert.ok(!hidden());
    const many = { ...one, tabs: 2 };
    controls.syncSidebarLayout(many);
    assert.ok(!hidden());
    controls.toggleSidebarVisibility();
    const restored = createLayoutControls({});
    restored.syncSidebarLayout(one);
    assert.ok(!hidden());
    restored.syncSidebarLayout(many);
    assert.ok(hidden());
});

test('Classic 空窗口不创建标签，不覆盖工作区偏好，文件夹、双栏、搜索和文稿库仍能进入', () => {
    const map = storage();
    const els = { sidebar: element(), sidebarResizer: element(), sidebarToggle: element() };
    globalThis.document = { body: element(), getElementById: id => els[id] };
    const controls = createLayoutControls({});
    const initial = { emptyClassic: true, markdown: false, tabs: 0, folders: 0, secondary: false, searching: false };
    for (const change of [{ folders: 1 }, { tabs: 1 }, { searching: true }, { secondary: true }, { emptyClassic: false }]) {
        controls.syncSidebarLayout(initial);
        assert.ok(document.body.classList.contains('is-paper-empty'));
        assert.ok(document.body.classList.contains('is-sidebar-hidden'));
        controls.toggleSidebarVisibility();
        controls.toggleSidebarVisibility();
        assert.equal(map.size, 0);
        controls.syncSidebarLayout({ ...initial, ...change });
        assert.ok(!document.body.classList.contains('is-paper-empty'));
        assert.ok(!document.body.classList.contains('is-sidebar-hidden'));
    }
});

test('恢复当前阅读宽度不影响其他皮肤、单双栏、自动保存及目录偏好', () => {
    const prior = '{"showTocOnOpen":true,"autoSave":false}';
    const map = storage({ [settings]: prior });
    globalThis.document = { querySelectorAll: () => [] };
    const keys = [pageWidthKey('classic', false), pageWidthKey('editorial', false), pageWidthKey('editorial', true)];
    keys.forEach((key, i) => savePageWidth(key, 720 + i));
    savePageWidth(keys[1], null);
    assert.deepEqual(keys.map(readPageWidth), [720, null, 722]);
    assert.equal(map.get(settings), prior);
});

test('阅读进度、输入和选区按活动编辑器更新，切走后移除监听并取消旧帧', () => {
    const pane = Object.assign(element(), { clientHeight: 500, scrollHeight: 500, scrollTop: 0 });
    let reading;
    const handlers = new Map();
    let pending;
    globalThis.requestAnimationFrame = fn => { pending = fn; return 1; };
    globalThis.cancelAnimationFrame = () => { pending = null; };
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    const text = '读 Mark2 文稿';
    const editor = {
        view: { dom: { closest: () => pane } },
        state: {
            doc: { content: { size: text.length }, textBetween: (a, b) => text.slice(a, b) },
            selection: { empty: true },
        },
        on: (name, fn) => handlers.set(name, fn),
        off: (name, fn) => { assert.equal(handlers.get(name), fn); handlers.delete(name); },
    };
    const release = bindReadingStatus(editor, next => { reading = next; });
    pending();
    assert.deepEqual(describeCorner({ reading }), ['edit', '4', 'statusBar.wordTotal4']);
    pane.scrollHeight = 1500;
    pane.scrollTop = 420;
    pane.dispatchEvent(new Event('scroll'));
    pending();
    assert.equal(describeCorner({ reading })[1], '42%');
    editor.isFocused = true;
    handlers.get('update')();
    pending();
    assert.deepEqual(describeCorner({ reading }), ['edit', '4', 'statusBar.wordTotal4']);
    editor.state.selection = { empty: false, from: 2, to: 7 };
    handlers.get('selectionUpdate')();
    pending();
    assert.deepEqual(describeCorner({ reading }), ['textSelection', '1', 'statusBar.selected1']);
    assert.equal(countReadingWords('中英混排 Markdown 123！'), 6);
    handlers.get('blur')();
    release();
    pane.dispatchEvent(new Event('scroll'));
    assert.equal(handlers.size, 0);
    assert.equal(pending, null);
    const bar = element();
    let latest;
    globalThis.document = { body: element() };
    const status = createStatusBarController({
        statusBarElement: bar,
        corner: { render(model) { latest = model; }, attach() {}, close() {}, destroy() {} },
        statusBarFilePathElement: element(), statusBarWordCountElement: element(),
        statusBarLastModifiedElement: element(), fileService: {},
    });
    pane.scrollHeight = pane.clientHeight;
    editor.state.selection = { empty: true };
    status.setReadingContext('/a.md', editor);
    pending();
    assert.equal(latest.reading.value, 4);
    assert.equal(bar.hidden, false);
    status.toggleStatusBarVisibility();
    assert.ok(bar.hidden);
    assert.equal(handlers.size, 0);
    status.teardown();
});

test('隐藏状态栏仍可取消任务，任务结束及其他文档保存不会抹掉保存冲突', () => {
    storage();
    globalThis.document = { body: element() };
    const bar = element();
    let latest;
    const status = createStatusBarController({
        statusBarElement: bar,
        corner: { render(model) { latest = model; }, attach() {}, close() {}, destroy() {} },
        statusBarFilePathElement: element(), statusBarWordCountElement: element(),
        statusBarLastModifiedElement: element(), fileService: {},
    });
    status.setReadingContext('/a.md', null);
    status.setStatusBarVisibility(true);
    assert.equal(bar['aria-hidden'], 'true');
    let cancelled = false;
    status.setTask('Running', () => { cancelled = true; });
    assert.ok(!bar['aria-hidden']);
    assert.equal(cancelled, false);
    assert.equal(latest.feedback.action, 'generate');
    latest.feedback.cancel();
    assert.ok(cancelled);
    status.showProgress('Conflict', { state: 'error', path: '/a.md' });
    const job = status.beginTask('export', 'PNG', () => {});
    assert.equal(latest.feedback.state, 'unsaved');
    assert.equal(latest.tasks.length, 2);
    status.setTask(null, null);
    status.setReadingContext('/b.md', null);
    assert.equal(latest.feedback.action, 'export');
    job.committing();
    assert.equal(latest.feedback.cancel, null);
    job.finish();
    assert.ok(bar.hidden);
    status.setReadingContext('/a.md', null);
    assert.equal(latest.feedback.state, 'unsaved');
    status.clearSaveError('/b.md');
    assert.ok(bar.classList.contains('has-feedback'));
    status.copyResult('/a.md', true);
    assert.equal(latest.feedback.state, 'success');
    status.hideProgress();
    assert.equal(latest.feedback.state, 'unsaved');
    status.clearSaveError('/a.md');
    assert.equal(bar['aria-hidden'], 'true');
    assert.ok(!bar.classList.contains('has-feedback'));
    status.teardown();
});

test('Classic 从单篇到多篇不改变侧栏，临时搜索和切换皮肤不改写用户选择', () => {
    storage();
    const els = { sidebar: element(), sidebarResizer: element(), sidebarToggle: element() };
    globalThis.document = { body: element(), getElementById: id => els[id] };
    const controls = createLayoutControls({});
    const one = { classic: true, markdown: true, tabs: 1, folders: 0, secondary: false, searching: false };
    const hidden = () => document.body.classList.contains('is-sidebar-hidden');
    controls.syncSidebarLayout(one);
    assert.equal(hidden(), false);
    controls.toggleSidebarVisibility();
    for (const change of [{ tabs: 4 }, { folders: 1 }, { markdown: false }, {}]) {
        controls.syncSidebarLayout({ ...one, ...change });
        assert.equal(hidden(), true);
    }
    controls.syncSidebarLayout({ ...one, searching: true });
    assert.equal(hidden(), false);
    controls.syncSidebarLayout({ ...one, classic: false, tabs: 2 });
    assert.equal(hidden(), false);
    controls.syncSidebarLayout(one);
    assert.equal(hidden(), true);
    controls.toggleSidebarVisibility();
    controls.syncSidebarLayout({ ...one, tabs: 2 });
    assert.equal(hidden(), false);
});

test('章节位置随文稿滚动保持一致，跳过空白和折叠标题', () => {
    const pane = { scrollTop: 100, scrollHeight: 1400, clientHeight: 400, getBoundingClientRect: () => ({ top: 50 }) };
    const heading = (textContent, y, hidden = false) => ({
        textContent, getClientRects: () => hidden ? [] : [{}],
        getBoundingClientRect: () => ({ top: 50 + y - pane.scrollTop }),
    });
    const firstElementChild = heading('标题', 65);
    const dom = { firstElementChild, querySelectorAll: () => [
        firstElementChild, heading(' ', 120), heading('隐藏', 230, true), heading('第二节', 428),
    ] };
    const sections = readingChapters(dom, pane);
    assert.deepEqual(sections, [{ label: '标题', top: 0, percent: 0 }, { label: '第二节', top: 400, percent: 40 }]);
    pane.scrollTop = 500;
    assert.deepEqual(readingChapters(dom, pane), sections);
});
