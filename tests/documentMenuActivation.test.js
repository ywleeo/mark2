import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { COMMAND_IDS as CMD } from '../src/core/commands/commandIds.js';

const hook = registerHooks({
    resolve(id, context, next) {
        if (id.endsWith('i18n/index.js')) {
            return { url: 'data:text/javascript,export const t=k=>k;export const getLocale=()=>"en"', shortCircuit: true };
        }
        return next(id, context);
    },
});
const { setupDocumentActions } = await import('../src/components/DocumentActions.js');
hook.deregister();

function element(tag) {
    return Object.assign(new EventTarget(), {
        tag, value: '', remove() {}, children: [], style: {}, classList: { toggle() {}, add() {} },
        childElementCount: 0,
        setAttribute(key, value) { this[key] = value; },
        append(...children) { this.childElementCount = this.children.push(...children); },
        prepend(child) { this.childElementCount = this.children.unshift(child); },
        replaceChildren() { this.children = []; this.childElementCount = 0; },
        contains(target) { return this === target || this.children.some(child => child.contains(target)); },
        getBoundingClientRect: () => ({ right: 800, bottom: 32 }),
        getClientRects: () => [],
        querySelector(selector) { return this.children.find(el => el.tag === selector); },
        querySelectorAll(selector) {
            if (selector === ':scope > button') return this.children.filter(child => child.tag === 'button');
            return this.children.flatMap(el => [...(el.tag === selector ? [el] : []), ...el.querySelectorAll(selector)]);
        },
        focus() { document.activeElement = this; },
    });
}

function menu(t, overrides = {}) {
    const buttons = {};
    const body = element('body');
    const actions = [];
    const editor = {
        state: {
            doc: { content: { size: 1 }, textBetween: () => '文' },
            selection: { empty: true, $from: { parent: { type: { name: 'paragraph' } } }, eq: () => true },
        },
        isActive: () => false, isEditable: true, view: { focus() {} },
    };
    const manager = { editorType: 'tiptap', isInitialized: true, editorInstance: editor, getAiWritingState: () => ({}) };
    Object.assign(globalThis, {
        window: new EventTarget(), innerWidth: 900, innerHeight: 600, cancelAnimationFrame() {},
        document: Object.assign(new EventTarget(), {
            body, createElement: element, getElementById: id => buttons[id] ??= element('button'),
        }),
    });
    const dispose = setupDocumentActions({
        getManager: () => manager, getContext: () => ({}),
        toggleSidebar: () => actions.push('sidebar'), execute: id => actions.push(id),
        onError: assert.fail, ...overrides,
    });
    t.after(() => {
        dispose();
        for (const key of ['window', 'document', 'innerWidth', 'innerHeight', 'cancelAnimationFrame']) delete globalThis[key];
    });
    return { buttons, panel: body.children[0], actions, dispose, editor, manager };
}

function send(target, type = 'pointerup', props = {}) {
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
        pointerType: 'mouse', button: 0, detail: 1, ...props,
    }));
}

test('顶栏与欢迎页直接接受一次 pointerup，补发 click 不重复执行，键盘仍可激活', t => {
    const { buttons, actions, dispose } = menu(t);
    send(buttons.sidebarToggle);
    send(buttons.sidebarToggle, 'click');
    send(buttons.paperTitle);
    send(buttons.paperTitle, 'click');
    const [create, open] = buttons.paperWelcome.children;
    send(create);
    send(open, 'click', { detail: 0 });
    send(buttons.paperTitle, 'pointerup', { button: 2 });
    dispose();
    send(buttons.sidebarToggle);
    assert.deepEqual(actions, ['sidebar', CMD.FEATURE_TOC_TOGGLE, CMD.DOCUMENT_NEW_UNTITLED, CMD.APP_OPEN_FILE]);
});

test('更多、换样式、返回和搜索都只需一次轻点，换页后旧按钮不会重复响应', t => {
    const { buttons, panel } = menu(t);
    send(buttons.documentActions);
    assert.equal(panel.hidden, false);
    send(buttons.documentActions, 'click');
    const styles = panel.children.find(el => el.children.some(child => child.textContent === 'document.styles'));
    send(styles);
    const back = panel.children[0];
    assert.equal(back.className, 'back');
    send(styles, 'click');
    assert.equal(panel.children[0], back);
    send(back);
    assert.notEqual(panel.children[0].className, 'back');
    send(buttons.documentSearch);
    assert.ok(panel.querySelector('input'));
    send(buttons.documentSearch);
    assert.equal(panel.hidden, true);
});

test('正文菜单保留按钮接住同一次抬起后的 click，只有 pointerup 时也会执行一次', t => {
    const { panel, editor, actions } = menu(t);
    document.closest = () => null;
    editor.view.dom = document;
    editor.view.dom.contains = target => target === document;
    editor.view.coordsAtPos = () => ({ left: 200, bottom: 100 });
    editor.state.selection.$from.parent.content = { size: 1 };
    editor.state.selection.$cursor = editor.state.selection.$from;
    const frames = [];
    globalThis.requestAnimationFrame = fn => frames.push(fn);
    t.after(() => { delete globalThis.requestAnimationFrame; });
    for (const click of [true, false]) {
        send(document, 'keydown', { shiftKey: true, key: 'F10' });
        const paste = panel.children.find(el => el.children.some(child => child.textContent === 'menu.paste'));
        assert.ok(paste);
        send(paste);
        assert.ok(panel.contains(paste));
        if (click) send(paste, 'click');
        assert.equal(frames.length, 1);
        frames.shift()();
        assert.equal(panel.hidden, true);
        assert.deepEqual(actions.splice(0), [CMD.EDITOR_PASTE]);
    }
});

test('标题角标只接受当前编辑器的标题光标，一次轻点换级并恢复焦点', t => {
    const { editor, panel, tap } = classic(t);
    const subscriptions = new EventTarget();
    editor.on = subscriptions.addEventListener.bind(subscriptions);
    editor.off = subscriptions.removeEventListener.bind(subscriptions);
    const show = source => send(document, 'mark2-margin-menu', { detail: { editor: source } });
    document.getBoundingClientRect = () => ({ left: 30, top: 30, bottom: 66 });
    document.setAttribute = () => {};
    show(editor);
    assert.equal(panel.hidden, true);
    const { selection } = editor.state;
    selection.$from.parent = { type: { name: 'heading' }, attrs: { level: 2 } };
    selection.$cursor = { ...selection.$from, depth: 1, before: () => 0 };
    editor.state.doc.resolve = () => ({ depth: 1 });
    show({ ...editor });
    assert.equal(panel.hidden, true);

    const calls = [];
    editor.isActive = name => name === 'heading';
    editor.chain = () => ({
        focus() { return this; }, command() { return this; },
        setHeading({ level }) { calls.push(level); return this; }, run() {},
    });
    editor.view.focus = () => calls.push('sync');
    show(editor);
    const buttons = panel.querySelectorAll('button');
    assert.equal(buttons.length, 6);
    assert.equal(buttons[1]['aria-pressed'], 'true');
    tap(buttons[3]);
    assert.deepEqual(calls, [4, 'sync']);
    assert.equal(panel.hidden, true);

    show(editor);
    editor.state.doc = { ...editor.state.doc };
    tap(panel.querySelectorAll('button')[0]);
    assert.deepEqual(calls, [4, 'sync']);
    show(editor);
    editor.state.doc = { ...editor.state.doc };
    subscriptions.dispatchEvent(new Event('transaction'));
    assert.equal(panel.hidden, true);
});

test('应用单击统一通过 PointerHelper，禁止直接绑定或只放行 click', () => {
    const root = new URL('../src/', import.meta.url);
    for (const file of readdirSync(root, { recursive: true })) {
        if (!file.endsWith('.js') || file === join('utils', 'PointerHelper.js')) continue;
        const source = readFileSync(new URL(file, root), 'utf8');
        assert.doesNotMatch(source, /addEventListener\s*\(\s*['"]click['"]|\.onclick\s*=/, file);
        assert.doesNotMatch(source, /shouldHandle:\s*\w+\s*=>\s*\w+\.type\s*===?\s*['"]click['"]/, file);
    }
});

function classic(t, path = '/note.md') {
    let status = 'clean';
    const subscriptions = new Set();
    const model = {
        getSaveState: () => status,
        subscribe(fn) { subscriptions.add(fn); return () => subscriptions.delete(fn); },
    };
    const context = { documentPath: path };
    const fixture = menu(t, {
        classicNavigation: { active: true, docs: [{ path, label: 'note.md' }] },
        getContext: () => context, getDocument: () => model, isUntitled: p => p.startsWith('untitled://'),
        getModified: async () => '18:00',
    });
    const frames = [];
    globalThis.requestAnimationFrame = fn => frames.push(fn);
    t.after(() => { delete globalThis.requestAnimationFrame; });
    function tap(button) {
        send(button);
        send(button, 'click');
        assert.equal(frames.length, 1);
        frames.shift()();
    }
    const find = key => fixture.panel.querySelectorAll('button')
        .find(el => el.children.some(child => child.textContent === key));
    return {
        ...fixture, tap, find, subscriptions, context,
        setStatus(value) { status = value; subscriptions.forEach(fn => fn({ type: 'save-state' })); },
    };
}

test('Classic 三点菜单只显示文稿操作，保存状态随模型更新，草稿隐藏访达入口', t => {
    const f = classic(t, 'untitled://note.md');
    send(f.buttons.documentActions);
    const names = f.panel.querySelectorAll(':scope > button').map(btn => btn.children[1].textContent);
    assert.deepEqual(names, ['document.search', 'aiFileTask.workspaceTitle', 'classic.source',
        'settings.kb.copyMarkdown', 'classic.export', 'document.share', 'document.info']);
    const state = f.panel.querySelector('header').querySelector('small').querySelector('span');
    assert.equal(state.textContent, 'documentLibrary.untitled');
    f.setStatus('saving');
    assert.equal(state.textContent, 'classic.saving');
    f.setStatus('error');
    assert.equal(state.textContent, 'tabClose.saveFailed.title');
    f.tap(f.find('document.info'));
    assert.equal(f.panel.children[0].className, 'back');
    assert.equal(f.subscriptions.size, 1);
    assert.equal(f.panel.querySelector('header').querySelector('strong').textContent, 'note.md');
    f.tap(f.panel.children[0]);
    f.tap(f.find('document.search'));
    assert.ok(f.panel.querySelector('input'));
    assert.equal(f.subscriptions.size, 0);
});

test('Classic 子菜单单次轻点可打开，方向键和 Escape 逐级返回，导出只派发一次', t => {
    const f = classic(t);
    send(f.buttons.documentActions);
    const parent = f.find('classic.export');
    const pdf = f.find('menu.exportPdf');
    f.tap(parent);
    assert.equal(document.activeElement, pdf);
    assert.equal(parent['aria-expanded'], 'true');
    assert.equal(f.panel.hidden, false);
    send(document, 'keydown', { key: 'ArrowDown' });
    assert.equal(document.activeElement, f.find('menu.exportImage'));
    send(document, 'keydown', { key: 'Escape' });
    assert.equal(document.activeElement, parent);
    assert.equal(parent['aria-expanded'], 'false');
    send(document, 'keydown', { key: 'ArrowRight' });
    f.tap(pdf);
    assert.equal(f.panel.hidden, true);
    assert.deepEqual(f.actions, [CMD.EXPORT_PDF]);
    assert.equal(f.subscriptions.size, 0);
});

test('Classic 源码视图可切回排版，打开菜单后切换文稿不会触发旧文稿的分享', t => {
    const f = classic(t);
    f.manager.editorType = 'codemirror';
    f.manager.rawEditorInstance = { getValue: () => '# Markdown' };
    send(f.buttons.documentActions);
    f.tap(f.find('classic.preview'));
    assert.deepEqual(f.actions, [CMD.VIEW_TOGGLE_SOURCE_MODE]);
    send(f.buttons.documentActions);
    f.tap(f.find('document.share'));
    f.context.documentPath = '/other.md';
    f.tap(f.find('toolbar.shareLink'));
    assert.equal(f.panel.hidden, true);
    assert.deepEqual(f.actions, [CMD.VIEW_TOGGLE_SOURCE_MODE]);
});

test('Classic 从导出斜向进入子菜单，途中掠过分享不改变目标，离开后收起', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = classic(t);
    send(f.buttons.documentActions);
    const parent = f.find('classic.export');
    const share = f.find('document.share');
    const menu = f.panel.querySelector('section');
    Object.assign(menu, { offsetWidth: 196, offsetHeight: 104 });
    f.panel.getBoundingClientRect = () => ({ left: 600, right: 856 });
    parent.getBoundingClientRect = () => ({ top: 510 });
    send(parent, 'pointerenter');
    t.mock.timers.tick(160);
    assert.equal(menu.hidden, true);
    t.mock.timers.tick(5);
    assert.equal(menu.hidden, false);
    assert.equal(menu.style.left, '404px');
    assert.equal(menu.style.top, '488px');
    send(share, 'pointerenter');
    t.mock.timers.tick(100);
    send(menu, 'pointerenter');
    t.mock.timers.tick(200);
    assert.equal(share['aria-expanded'], 'false');
    assert.equal(parent['aria-expanded'], 'true');
    send(f.panel, 'pointerleave');
    t.mock.timers.tick(230);
    assert.equal(menu.hidden, true);
});

test('正文右键的样式和插入与文稿菜单共用子菜单，单次轻点、Esc 返回和键盘进入', t => {
    const f = classic(t);
    document.closest = () => null;
    const { editor } = f;
    editor.view.dom = document;
    editor.view.dom.contains = target => target === document;
    editor.view.coordsAtPos = () => ({ left: 200, bottom: 100 });
    editor.state.selection.$from.parent.content = { size: 1 };
    editor.state.selection.$cursor = editor.state.selection.$from;
    send(document, 'keydown', { shiftKey: true, key: 'F10' });
    const styles = f.find('document.styles');
    const insert = f.find('document.insertHere');
    assert.equal(styles['aria-haspopup'], 'menu');
    f.tap(styles);
    assert.equal(styles['aria-expanded'], 'true');
    assert.equal(document.activeElement, f.find('settings.kb.mdHeading1'));
    send(document, 'keydown', { key: 'Escape' });
    assert.equal(styles['aria-expanded'], 'false');
    assert.equal(document.activeElement, styles);
    send(document, 'keydown', { key: 'ArrowDown' });
    assert.equal(document.activeElement, insert);
    send(document, 'keydown', { key: 'ArrowRight' });
    assert.equal(insert['aria-expanded'], 'true');
    send(document, 'keydown', { key: 'ArrowLeft' });
    assert.equal(document.activeElement, insert);
    send(document, 'keydown', { key: 'Escape' });
    assert.equal(f.panel.hidden, true);
    assert.deepEqual(f.actions, []);
});

test('紧凑窗口子菜单原位展示返回按钮，轻点一次回到原命令', t => {
    const f = classic(t);
    send(f.buttons.documentActions);
    const parent = f.find('classic.export');
    const child = f.panel.querySelector('section');
    globalThis.innerWidth = 340;
    Object.assign(child, { offsetWidth: 186, offsetHeight: 150 });
    f.panel.getBoundingClientRect = () => ({ left: 94, right: 322, top: 40 });
    parent.getBoundingClientRect = () => ({ top: 151 });
    f.tap(parent);
    assert.equal(child.style.left, '94px');
    assert.equal(child.children[0].hidden, false);
    assert.equal(document.activeElement, f.find('menu.exportPdf'));
    f.tap(child.children[0]);
    assert.equal(child.hidden, true);
    assert.equal(document.activeElement, parent);
    assert.equal(f.panel.hidden, false);
    assert.deepEqual(f.actions, []);
});

test('文件、文稿及编辑工具使用同一套线性图标，命令不产生空图形', async () => {
    const { actionIcon } = await import('../src/icons/uiIcons.js');
    const { BUTTON_CONFIG } = await import('../src/components/markdown-toolbar/toolbarConfig.js');
    assert.equal(actionIcon('reveal'), actionIcon('folder'));
    assert.equal(actionIcon('open-secondary'), actionIcon('split'));
    assert.equal(actionIcon('copyMarkdown'), actionIcon('copy'));
    assert.notEqual(actionIcon('file'), actionIcon('folder'));
    for (const id of ['current','others','saved','all','open-secondary','create-file','create-folder',
        'rename','move','copy-path','reveal','delete','save','close','remove','heading4','heading5',
        'heading6','mathBlock','paragraph','paste','cut','export','share','preview','info','mobile',
        ...Object.keys(BUTTON_CONFIG)]) {
        const svg = actionIcon(id);
        assert.match(svg, /viewBox="0 0 24 24"/, id);
        assert.match(svg, /stroke="currentColor" stroke-width="1.65"/, id);
        assert.match(svg, /<path d="[Mm]/, id);
    }
    for (const config of Object.values(BUTTON_CONFIG)) assert.match(config.icon, /<svg/);
    assert.equal(actionIcon('unknown'), '');
});

test('文件菜单方向键跳过已隐藏和禁用的操作', async () => {
    const { nextMenuButton } = await import('../src/components/menuSurface.js');
    const start = element('button'), end = element('button');
    const items = [start, { style: { display: 'none' } }, { disabled: true }, { hidden: true }, end];
    assert.equal(nextMenuButton(items, null, 'ArrowUp'), end);
    assert.equal(nextMenuButton(items, start, 'ArrowDown'), end);
    assert.equal(nextMenuButton(items, end, 'ArrowDown'), start);
    assert.equal(nextMenuButton(items, end, 'ArrowUp'), start);
    assert.equal(nextMenuButton(items, start, 'Enter'), undefined);
});
