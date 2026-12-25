/** 列表减号的真实关闭链路回归：保存取消、预览/固定文档、邻居导航及连续操作。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DocumentHistory } from '../src/modules/document-library/DocumentHistory.js';
import { createDocumentManager } from '../src/core/documents/DocumentManager.js';
import { createDocumentRegistry } from '../src/core/documents/DocumentRegistry.js';
import { createUntitledFileManager } from '../src/modules/untitledFileManager.js';
import { createWindowFocusHandler } from '../src/modules/windowFocusHandler.js';
import { createMarkdownCodeMode } from '../src/modules/markdownCodeMode.js';
import { createDocumentRemovalAction } from '../src/modules/document-library/documentRemoval.js';
import { getDocumentCloseTarget } from '../src/modules/document-library/documentNavigation.js';

// 仅隔离 Vite 的 JSON 翻译导入及其原生初始化；关闭、保存和资源释放仍运行真实控制器。
const imports = registerHooks({
    /** 当前测试不依赖翻译文本，也不应初始化 Tauri 的 locale 文件写入。 */
    resolve(specifier, context, nextResolve) {
        if (specifier === '../../i18n/index.js' && context.parentURL?.endsWith('/documentCloseDialog.js')) {
            return { url: 'data:text/javascript,export const t = key => key;', shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});
const { createNavigationController } = await import('../src/modules/navigationController.js');
imports.deregister();

test('Editorial 临时稿重新聚焦、编辑源码、放弃并切到另一篇时不改写后台预览', async t => {
    const previousFrame = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 0;
    t.after(() => {
        if (previousFrame) globalThis.requestAnimationFrame = previousFrame;
        else delete globalThis.requestAnimationFrame;
    });
    const local = '/local.md';
    const original = '本地原文';
    const untitledFileManager = createUntitledFileManager();
    const draft = untitledFileManager.createUntitledFile();
    const checked = [];
    const fileService = {
        metadata: async path => {
            checked.push(path);
            if (path === draft) throw new Error('ENOENT');
            return { modified_time: 1 };
        },
        readText: async () => original, readSpreadsheet() {}, readBinaryBase64() {},
    };
    const registry = createDocumentRegistry({ fileService, getViewModeForPath: () => 'markdown' });
    const manager = createDocumentManager({ documentRegistry: registry });
    const preview = registry.registerInMemoryDocument(local, { viewMode: 'markdown', content: original });
    manager.openDocument(local, { pinned: false });
    const model = registry.registerInMemoryDocument(draft, { viewMode: 'markdown' });
    manager.openDocument(draft, { kind: 'untitled' });
    model.applyEditorChange('临时稿');
    const tree = { getOpenFilePaths: () => ['/pinned.md'], selectFile() {} };
    const common = { documentRegistry: registry, getFileTree: () => tree, getCurrentFile: () => manager.getActivePath() };
    await createWindowFocusHandler({ ...common, fileService }).checkNow();

    // 隐藏的源码编辑器上次编辑的是本地文件。只更新显示文本不会改变它绑定的模型。
    let bound = preview;
    let source;
    const codeEditor = {
        attachDocument(doc) { bound = doc; this.show(doc.uri, doc.getContent()); },
        detachDocument() { bound = null; },
        show(path, text) { this.currentFile = path; source = text; },
        getValue: () => source,
        getScrollHeight: () => 0,
        getClientHeight: () => 0,
    };
    const editor = {
        currentFile: draft,
        text: model.getContent(),
        attachDocument(doc) { this.currentFile = doc.uri; this.text = doc.getContent(); },
        loadFile(path, text) { this.currentFile = path; this.text = text; },
        getMarkdown: () => editor.text,
        hasUnsavedChanges: () => registry.isDirty(editor.currentFile),
    };
    const mode = createMarkdownCodeMode({
        isMarkdownFilePath: () => true, detectLanguageForPath: () => 'markdown',
        view: { activate() {} }, getDocument: registry.getDocument,
    });
    await mode.toggle({ currentFile: draft, activeViewMode: 'markdown', editor, codeEditor });
    source = '编辑后的临时稿';
    bound?.applyEditorChange(source);
    await mode.toggle({ currentFile: draft, activeViewMode: 'code', editor, codeEditor });
    assert.equal(editor.getMarkdown(), source);

    const tab = getDocumentCloseTarget(draft, manager.getDocumentByPath(draft));
    const tabs = {
        activeTabId: draft, getAllTabs: () => [getDocumentCloseTarget(local, { pinned: false }), tab],
        removeFileTab: path => manager.closeDocument(path), setActiveTab(id) { this.activeTabId = id; }, showSharedTab() {},
    };
    const writes = [];
    const navigation = createNavigationController({
        ...common, documentManager: manager, untitledFileManager, getTabManager: () => tabs,
        getEditor: () => editor, getCodeEditor: () => codeEditor, getActiveViewMode: () => 'markdown',
        documentSessions: { closeSessionForPath() {} }, persistWorkspaceState() {},
        saveCurrentEditorContentToCache() {}, clearActiveFileView() {},
        loadFile(path) {
            manager.openDocument(path, { pinned: false });
            editor.loadFile(path, registry.getDocument(path)?.getContent() ?? '');
        },
        saveFile(path) { writes.push([path, editor.getMarkdown()]); return true; },
        showMessage: async (_, { buttons }) => buttons.no,
    });
    await navigation.handleTabClose(tab);
    assert.equal(manager.getActivePath(), local);
    await navigation.handleFileSelect('/another.md');
    assert.deepEqual(writes, []);
    assert.equal(preview.getContent(), original);
    assert.equal(preview.dirty, false);
    assert.equal(model.getContent(), '编辑后的临时稿');
    assert.equal(registry.getDocument(draft), null);
    assert.deepEqual(checked, ['/pinned.md']);
});

/** 将真实 DocumentManager 和关闭控制器连接到列表动作，文件读写、对话框由替身提供。 */
function fixture({ paths = ['/a.md', '/b.md', '/c.md'], active = '/a.md', pinned = false, dirty = false,
    saveSucceeds = true, missing = [], onSave = () => {},
    conflict = false, showMessage = async (_message, { buttons }) => buttons.yes, confirmDiscard = false } = {}) {
    let current = null;
    let clock = 100;
    const calls = [];
    const history = new DocumentHistory({ store: { get: () => ({}), set: () => true }, now: () => ++clock });
    for (const path of [...paths].reverse()) history.touch(path);
    const registry = {
        isDirty: () => dirty,
        getCachedEntry: path => path === active && dirty ? { hasChanges: true } : null,
        clearEntry: path => calls.push(['clear', path]),
        discardChanges: async path => { calls.push(['discard', path]); return true; },
    };
    const manager = createDocumentManager({ appState: { setCurrentFile: path => { current = path; } }, documentRegistry: registry });
    manager.openDocument(active, { pinned });
    const tabs = { activeTabId: pinned ? active : 'shared-preview',
        sharedTab: pinned ? null : getDocumentCloseTarget(active, { pinned }),
        getAllTabs: () => [
            ...(tabs.sharedTab ? [tabs.sharedTab] : []),
            ...manager.getOpenDocuments().map(doc => getDocumentCloseTarget(doc.path, doc)),
            { path: '/unrelated.md', id: '/unrelated.md', type: 'file' }],
        setActiveTab: id => { tabs.activeTabId = id; },
        showSharedTab: path => { tabs.sharedTab = getDocumentCloseTarget(path, { pinned: false }); },
        removeFileTab: path => manager.closeDocument(path),
        removeSharedTab: () => { tabs.sharedTab = null; } };
    const fileTree = { stopWatchingFile: () => {}, selectFile: path => { current = path; } };
    const navigation = createNavigationController({ getFileTree: () => fileTree, getTabManager: () => tabs,
        getCurrentFile: () => current, documentManager: manager, documentRegistry: registry,
        documentSessions: {
            closeSessionForPath: path => calls.push(['close-session', path]),
            hasExternalConflict: () => conflict,
            clearExternalConflict: path => calls.push(['clear-conflict', path]),
        },
        saveCurrentEditorContentToCache: () => {}, clearActiveFileView: () => { current = null; },
        loadFile: path => { calls.push(['unexpected-fallback-load', path]); },
        persistWorkspaceState: () => {}, saveFile: async (path, options) => {
            calls.push(['save', path]);
            if (options?.overwriteExternalConflict) calls.push(['overwrite-confirmed', path]);
            onSave(history, path, manager, tabs);
            return saveSucceeds;
        },
        getActiveViewMode: () => 'markdown', getEditor: () => ({ hasUnsavedChanges: () => dirty,
            clearAutoSaveTimer: () => calls.push(['stop-auto-save']) }),
        getCodeEditor: () => null, showMessage, confirm: async () => confirmDiscard });
    const remove = createDocumentRemovalAction({
        getEntries: () => history.list(), getCurrentPath: () => current,
        isOpen: path => Boolean(manager.getDocumentByPath(path)),
        close: (path, options) => navigation.handleTabClose(getDocumentCloseTarget(path, manager.getDocumentByPath(path)), options),
        select: async path => {
            calls.push(['select', path]);
            if (missing.includes(path)) { history.remove(path); return false; }
            manager.openDocument(path, { pinned: false });
            return true;
        }, removeRecord: path => { calls.push(['remove', path]); history.remove(path); } });
    return { remove, navigation, calls, history, manager, current: () => current };
}

test('切换文件时保存失败，保留原预览的修改并继续加载目标', async () => {
    const setup = fixture({ dirty: true, saveSucceeds: false });
    await setup.navigation.handleFileSelect('/b.md');
    assert.equal(setup.manager.getDocumentByPath('/a.md')?.pinned, true);
    assert.ok(setup.calls.some(([action, path]) => action === 'unexpected-fallback-load' && path === '/b.md'));
    assert.ok(!setup.calls.some(([action]) => action === 'clear'));
});

test('减号关闭真实预览和固定文档，再打开列表下一篇，不先加载无关 tab', async () => {
    for (const pinned of [false, true]) {
        const setup = fixture({ pinned });
        assert.equal(await setup.remove('/a.md'), true);
        assert.equal(setup.manager.getDocumentByPath('/a.md'), null);
        assert.equal(setup.current(), '/b.md');
        assert.deepEqual(setup.history.list().map(entry => entry.path), ['/b.md', '/c.md']);
        assert.ok(setup.calls.findIndex(call => call[0] === 'close-session') < setup.calls.findIndex(call => call[0] === 'remove'));
        assert.deepEqual(setup.calls.filter(call => call[0] === 'unexpected-fallback-load'), []);
    }
});

test('最后一篇打开上一篇，移除唯一文档后保持空视图', async () => {
    const last = fixture({ active: '/c.md' });
    await last.remove('/c.md');
    assert.equal(last.current(), '/b.md');
    const only = fixture({ paths: ['/a.md'] });
    await only.remove('/a.md');
    assert.equal(only.current(), null);
    assert.deepEqual(only.history.list(), []);
});

test('关闭当前文档复用减号事务，移除预览和固定文档后激活列表下一篇', async () => {
    for (const pinned of [false, true]) {
        const setup = fixture({ pinned });
        assert.equal(await setup.remove(), true);
        assert.equal(setup.manager.getDocumentByPath('/a.md'), null);
        assert.equal(setup.current(), '/b.md');
        assert.deepEqual(setup.history.list().map(entry => entry.path), ['/b.md', '/c.md']);
        assert.deepEqual(setup.calls.filter(call => call[0] === 'unexpected-fallback-load'), []);
    }
});

test('连续关闭快捷键在各自事务开始时读取当前文档，依次移除并激活下一篇', async () => {
    const setup = fixture();
    assert.deepEqual(await Promise.all([setup.remove(), setup.remove()]), [true, true]);
    assert.equal(setup.current(), '/c.md');
    assert.deepEqual(setup.history.list().map(entry => entry.path), ['/c.md']);
    assert.equal(await setup.remove(), true);
    assert.equal(setup.current(), null);
    assert.equal(await setup.remove(), false);
});

test('关闭当前文档保存失败时保留列表和选择，后续快捷键不会移除下一篇', async () => {
    const setup = fixture({ pinned: true, dirty: true, saveSucceeds: false });
    assert.deepEqual(await Promise.all([setup.remove(), setup.remove()]), [false, false]);
    assert.equal(setup.current(), '/a.md');
    assert.deepEqual(setup.history.list().map(entry => entry.path), ['/a.md', '/b.md', '/c.md']);
});

test('保存失败并取消关闭时保留打开文档和列表，不跳到下一篇', async () => {
    for (const pinned of [false, true]) {
        const setup = fixture({ pinned, dirty: true, saveSucceeds: false });
        assert.equal(await setup.remove('/a.md'), false);
        assert.equal(setup.current(), '/a.md');
        assert.equal(setup.history.list().length, 3);
        assert.deepEqual(setup.calls, [['stop-auto-save'], ['save', '/a.md']]);
    }
});

/** 固定标签和预览都可以放弃草稿，冲突时不写盘。 */
test('关闭普通文稿或冲突文稿时，放弃修改后直接关闭', async () => {
    for (const pinned of [false, true]) {
        for (const conflict of [false, true]) {
            const setup = fixture({ pinned, dirty: true, conflict, showMessage: async (_message, { buttons }) => {
                assert.equal(buttons.yes, conflict ? 'fileConflict.closeOverwrite' : 'tabClose.dirty.save');
                return buttons.no;
            } });
            assert.equal(await setup.remove('/a.md'), true);
            assert.ok(setup.calls.some(([action]) => action === 'discard'));
            assert.ok(!setup.calls.some(([action]) => action === 'save'));
            assert.equal(setup.manager.getDocumentByPath('/a.md'), null);
        }
    }
});

/** 覆盖先经明确确认；取消及异常结果不落盘、不关闭。 */
test('冲突关闭区分覆盖、取消与未知按钮结果', async () => {
    for (const key of ['yes', 'cancel', 'unexpected']) {
        const setup = fixture({ conflict: true, dirty: true, showMessage: async (_message, { buttons }) => buttons[key] });
        assert.equal(await setup.remove('/a.md'), key === 'yes');
        assert.equal(setup.calls.some(([action]) => action === 'overwrite-confirmed'), key === 'yes');
        assert.ok(!setup.calls.some(([action]) => action === 'discard'));
    }
});

/** 即使磁盘写入失败，预览也可以放弃并关闭。 */
test('Editorial 预览保存失败后仍可放弃并关闭', async () => {
    const setup = fixture({ dirty: true, conflict: true, saveSucceeds: false, confirmDiscard: true });
    assert.equal(await setup.remove('/a.md'), true);
    assert.ok(setup.calls.some(([action]) => action === 'discard'));
});

test('后台打开文档先关闭再移除，未打开的历史记录直接移除，两者都不切换当前内容', async () => {
    for (const opened of [false, true]) {
        const setup = fixture();
        if (opened) setup.manager.openDocument('/b.md', { pinned: true, activate: false });
        await setup.remove('/b.md');
        assert.equal(setup.current(), '/a.md');
        assert.equal(setup.manager.getDocumentByPath('/b.md'), null);
        assert.deepEqual(setup.calls.filter(call => call[0] === 'select'), []);
        assert.equal(setup.calls.some(call => call[0] === 'close-session'), opened);
        assert.equal(setup.calls.some(call => call[0] === 'stop-auto-save'), false);
    }
});

test('下一篇已缺失时继续寻找可打开的文档，连续减号按实际更新后的列表导航', async () => {
    const missing = fixture({ missing: ['/b.md'] });
    await missing.remove('/a.md');
    assert.equal(missing.current(), '/c.md');
    const rapid = fixture();
    await Promise.all([rapid.remove('/a.md'), rapid.remove('/b.md')]);
    assert.equal(rapid.current(), '/c.md');
    assert.deepEqual(rapid.history.list().map(entry => entry.path), ['/c.md']);
});

test('关闭前保存导致目标置顶，仍按点击前的列表位置选择下一篇', async () => {
    const setup = fixture({ active: '/b.md', dirty: true,
        onSave: (history, path) => history.recordSave(path, { type: 'saved', contentChanged: true }) });
    await setup.remove('/b.md');
    assert.equal(setup.current(), '/c.md');
    assert.deepEqual(setup.history.list().map(entry => entry.path), ['/a.md', '/c.md']);
});

test('关闭过程中切到固定文档或复用新预览，移除完成不会覆盖新的选择', async () => {
    for (const pinned of [true, false]) {
        const setup = fixture({ dirty: true, onSave: (_history, _path, manager, tabs) => {
            manager.openDocument('/picked.md', { pinned });
            tabs.activeTabId = pinned ? '/picked.md' : 'shared-preview';
            if (!pinned) tabs.sharedTab = getDocumentCloseTarget('/picked.md', { pinned });
        } });
        await setup.remove('/a.md');
        assert.equal(setup.current(), '/picked.md');
        assert.deepEqual(setup.calls.filter(call => call[0] === 'select'), []);
        assert.ok(setup.manager.getDocumentByPath('/picked.md'));
    }
});
