import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDocumentRegistry } from '../src/core/documents/DocumentRegistry.js';
import { createDocumentManager } from '../src/core/documents/DocumentManager.js';
import { createDocumentSessionManager } from '../src/modules/documentSessionManager.js';
import { createUntitledFileManager } from '../src/modules/untitledFileManager.js';
import { createFileWatcherController } from '../src/modules/fileWatchers.js';
import { createWindowFocusHandler } from '../src/modules/windowFocusHandler.js';
import { createEmbedCodeMode } from '../src/modules/embedCodeMode.js';
import { createSvgCodeMode } from '../src/modules/svgCodeMode.js';

// 只隔离需要 Vite / Tauri 启动的翻译和偏好设置，文件操作走真实的模型、会话和控制器。
const imports = registerHooks({
    resolve(specifier, context, next) {
        if (specifier.endsWith('i18n/index.js')) return { shortCircuit: true, url: 'data:text/javascript,export const t = key => key' };
        if (specifier.endsWith('utils/editorSettings.js')) return { shortCircuit: true, url: 'data:text/javascript,export const isAutoSaveEnabled = () => true' };
        return next(specifier, context);
    },
});
const { createFileOperations } = await import('../src/modules/fileOperations.js');
const { createNavigationController } = await import('../src/modules/navigationController.js');
const { CodeEditor } = await import('../src/components/code-editor/CodeEditor.js');
const { SaveManager } = await import('../src/components/markdown-editor/SaveManager.js');
const { createAppServices } = await import('../src/services/appServices.js');
imports.deregister();

const noop = () => {};
const identity = path => path;
const a = '/a.md';
const b = '/b.md';

function fixture(overrides = {}) {
    const writes = [];
    const fileService = {
        readText: async () => '磁盘内容', readSpreadsheet: noop, readBinaryBase64: noop,
        writeText: async (...args) => writes.push(args), ...overrides,
    };
    const documentRegistry = createDocumentRegistry({ fileService, getViewModeForPath: () => 'markdown' });
    const documentManager = createDocumentManager({ documentRegistry });
    const documentSessions = createDocumentSessionManager();
    const untitledFileManager = createUntitledFileManager();
    const model = documentRegistry.registerInMemoryDocument(a, { viewMode: 'markdown', content: '原文' });
    documentManager.openDocument(a, { pinned: false });
    const session = documentSessions.beginSession(a);
    documentSessions.markSessionReady(session.id);
    const editor = {
        currentFile: a, _currentDocument: model, getValue: () => model.getContent(),
        getMarkdown: () => model.getContent(), hasUnsavedChanges: () => model.dirty,
        beginSave: CodeEditor.prototype.beginSave, markSaved: CodeEditor.prototype.markSaved, callbacks: {},
        attachDocument(doc) { this.currentFile = doc.uri; this._currentDocument = doc; },
    };
    const tree = { getOpenFilePaths: () => [a, b], isFileOpen: () => true, selectFile: noop };
    const tabs = { removeFileTab: noop, showSharedTab: noop, setActiveTab: noop, setActiveFileTab: noop, getAllTabs: () => [] };
    const options = {
        documentRegistry, documentManager, documentSessions, untitledFileManager, fileService,
        getEditor: () => editor, getCodeEditor: () => editor, getFileTree: () => tree, getTabManager: () => tabs,
        getActiveViewMode: () => 'code', getCurrentFile: () => documentManager.getActivePath(),
        setCurrentFile: (path, options) => documentManager.openDocument(path, options), setHasUnsavedChanges: noop,
        saveCurrentEditorContentToCache: noop, clearActiveFileView: noop, persistWorkspaceState: noop,
        normalizeFsPath: identity, normalizeSelectedPaths: identity, detectLanguageForPath: noop,
        rememberMarkdownScrollPosition: noop, restoreMarkdownScrollPosition: noop, updateWindowTitle: noop,
        getMarkdownCodeMode: noop, getImageViewer: noop, getMediaViewer: noop, getPdfViewer: noop,
        getSpreadsheetViewer: noop, getUnsupportedViewer: noop,
        viewManager: { resolveViewMode: () => 'markdown', getRendererForPath: noop },
    };
    return { ...options, ...createFileOperations(options), session, model, editor, tree, writes };
}

test('加载、路径或模型错位时保存和另存为均不能写出半成品', async () => {
    const f = fixture();
    f.documentSessions.beginSession(a);
    assert.equal(await f.saveFile(a), false);
    assert.equal(await f.saveCurrentFileAs(), false);
    f.documentSessions.markSessionReady(f.documentSessions.getActiveSession().id);
    f.editor.currentFile = b;
    assert.equal(await f.saveFile(a), false);
    f.editor.currentFile = a;
    f.editor._currentDocument = { uri: b };
    assert.equal(await f.saveFile(a), false);
    assert.deepEqual(f.writes, []);
    const save = new SaveManager({
        getCurrentFile: () => a, getCurrentSessionId: () => null, isLoadingFile: () => false,
        getDocument: () => f.editor._currentDocument,
        getMarkdown: () => assert.fail('禁止读取其他文稿'), isContentChanged: () => true,
    });
    assert.equal(await save.save(), false);
});

test('外部冲突确认期间切换了文件，不能再从新文件取内容写回旧文件', async () => {
    const f = fixture();
    f.documentSessions.markExternalConflict(a);
    const ops = createFileOperations({ ...f, confirm: async () => {
        f.documentSessions.beginSession(b);
        f.editor.currentFile = b;
        return true;
    } });
    assert.equal(await ops.saveFile(a), false);
    assert.deepEqual(f.writes, []);
    assert.ok(f.documentSessions.hasExternalConflict(a));
});

test('共享预览保存期间继续输入再切走，保留原标签和新输入', async () => {
    const f = fixture({ writeText: async (path, text) => {
        assert.deepEqual([path, text], [a, '第一版']);
        f.model.applyEditorChange('第二版');
    } });
    f.model.applyEditorChange('第一版');
    const nav = createNavigationController({ ...f, loadFile: path => f.documentManager.openDocument(path, { pinned: false }) });
    await nav.handleFileSelect(b);
    assert.equal(f.getCurrentFile(), b);
    assert.equal(f.documentManager.getDocumentByPath(a)?.pinned, true);
    assert.equal(f.model.getOriginalContent(), '第一版');
    assert.equal(f.model.getContent(), '第二版');
    assert.equal(f.model.dirty, true);
});

test('后台写盘只确认当次快照，保留分栏新输入和文档绑定', async () => {
    const f = fixture({ writeText: async () => f.model.applyEditorChange('新输入') });
    f.documentManager.openDocument(b);
    f.model.applyEditorChange('写盘版本');
    assert.equal(await f.saveFile(a), false);
    assert.equal(f.documentRegistry.getDocument(a), f.model);
    assert.equal(f.model.getOriginalContent(), '写盘版本');
    assert.equal(f.model.getContent(), '新输入');
    assert.equal(f.model.dirty, true);
});

test('插入保存后撤销，迟到的磁盘事件不重载也不触发覆盖，外部写入仍拦截', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'mark2-save-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'sample.md');
    const f = fixture({
        readText: () => readFile(file, 'utf8'),
        writeText: (_, text) => writeFile(file, text),
    });
    const reloads = [];
    const watcher = createFileWatcherController({ ...f, fileTree: f.tree, scheduleLoadFile: path => reloads.push(path) });
    t.after(() => watcher.cleanup());
    const prompts = [];
    const ops = createFileOperations({ ...f, confirm: async message => { prompts.push(message); return false; } });
    const original = f.model.getContent();
    const inserted = original + '\n\n---\n';
    f.model.applyEditorChange(inserted);
    assert.equal(await ops.saveFile(a), true);
    f.documentSessions.clearLocalWriteSuppression(a);
    await watcher.handleFileWatcherEvent(a);
    f.model.applyEditorChange(original);
    const checking = watcher.handleFileWatcherEvent(a);
    assert.equal(await ops.saveFile(a), true);
    await checking;
    assert.equal(await readFile(file, 'utf8'), original);
    assert.deepEqual(prompts, []);
    assert.deepEqual(reloads, []);
    assert.equal(f.documentSessions.hasExternalConflict(a), false);
    f.model.applyEditorChange('本地输入');
    await writeFile(file, '外部修改');
    await watcher.handleFileWatcherEvent(a);
    assert.equal(await ops.saveFile(a), false);
    assert.deepEqual(prompts, ['fileConflict.message']);
    assert.equal(await readFile(file, 'utf8'), '外部修改');
});

test('旧读取晚于保存和新输入返回时，不把上次内容当成外部修改', async t => {
    const read = Promise.withResolvers();
    const f = fixture({ readText: () => read.promise });
    const watcher = createFileWatcherController({ ...f, fileTree: f.tree, scheduleLoadFile: assert.fail });
    t.after(() => watcher.cleanup());
    const pending = watcher.handleFileWatcherEvent(a);
    f.model.applyEditorChange('第一版');
    assert.ok(await f.saveFile(a));
    f.model.applyEditorChange('继续输入');
    read.resolve('原文');
    await pending;
    assert.equal(f.documentSessions.hasExternalConflict(a), false);
    assert.ok(await f.saveFile(a));
    assert.deepEqual(f.writes, [[a, '第一版'], [a, '继续输入']]);
});

test('文件与目录重复通知时，迟到的一致结果不能清除更新的外部修改', async t => {
    const first = Promise.withResolvers();
    const f = fixture({ readText: () => first.promise });
    const watcher = createFileWatcherController({ ...f, fileTree: f.tree, scheduleLoadFile: assert.fail });
    t.after(() => watcher.cleanup());
    f.model.applyEditorChange('未保存');
    const pending = watcher.handleFileWatcherEvent(a);
    f.fileService.readText = async () => '外部版本';
    watcher.handleFolderWatcherEvent('/', { paths: [a] });
    first.resolve('原文');
    await pending;
    assert.ok(f.documentSessions.hasExternalConflict(a));
    assert.equal(await f.saveFile(a), false);
    assert.deepEqual(f.writes, []);
});

test('同一文稿先读盘失败，再核对一致，消除残留的监听冲突', async t => {
    let fail = true;
    const f = fixture({ readText: async () => {
        if (fail) throw new Error('temporary read error');
        return '原文';
    } });
    const watcher = createFileWatcherController({ ...f, fileTree: f.tree, scheduleLoadFile: assert.fail });
    t.after(() => watcher.cleanup());
    f.model.applyEditorChange('编辑');
    await watcher.handleFileWatcherEvent(a);
    assert.ok(f.documentSessions.hasExternalConflict(a));
    fail = false;
    await watcher.handleFileWatcherEvent(a);
    assert.equal(f.documentSessions.hasExternalConflict(a), false);
    assert.equal(f.model.getContent(), '编辑');
    assert.ok(f.model.dirty);
});

test('保存前复核监听冲突。核对失败或恢复草稿仍须确认，磁盘与基线一致才正常写盘', async () => {
    let readable = false;
    const f = fixture({ readText: async () => {
        if (!readable) throw new Error('permission denied');
        return f.model.getOriginalContent();
    } });
    let prompts = 0;
    const ops = createFileOperations({ ...f, confirm: async () => { prompts++; return false; } });
    f.model.applyEditorChange('编辑');
    f.documentSessions.markExternalConflict(a, { source: 'file-watcher' });
    assert.equal(await ops.saveFile(a), false);
    readable = true;
    assert.equal(await ops.saveFile(a), true);
    assert.equal(prompts, 1);
    f.model.applyEditorChange('恢复的内容');
    f.documentSessions.markExternalConflict(a, { source: 'recovery' });
    assert.equal(await ops.saveFile(a), false);
    assert.equal(prompts, 2);
    assert.deepEqual(f.writes, [[a, '编辑']]);
});

test('Markdown 自动保存会复核残留标记，同时保留真正发生的外部写入', async () => {
    let disk = '原文';
    const f = fixture({ readText: async () => disk, writeText: async (_, value) => { disk = value; } });
    createAppServices({ fileService: f.fileService, documentApi: {} });
    const save = new SaveManager({
        getCurrentFile: () => a, getCurrentSessionId: () => f.session.id, isLoadingFile: () => false,
        getDocument: () => f.model, getMarkdown: () => f.model.getContent(), isContentChanged: () => f.model.dirty,
        getOriginalMarkdown: () => f.model.getOriginalContent(), setContentChanged: noop, setOriginalMarkdown: noop,
        documentSessions: f.documentSessions, isSessionActive: f.documentSessions.isSessionActive,
    });
    f.model.applyEditorChange('自动保存');
    f.documentSessions.markExternalConflict(a, { source: 'file-watcher' });
    assert.equal(await save.save({ reason: 'auto' }), true);
    assert.equal(disk, '自动保存');
    disk = '真实外部版本';
    f.model.applyEditorChange('继续输入');
    f.documentSessions.markExternalConflict(a, { source: 'file-watcher' });
    assert.equal(await save.save({ reason: 'auto' }), false);
    assert.equal(disk, '真实外部版本');
    assert.ok(f.model.dirty);
});

test('刷新定时器排队后才有输入，文件和文件夹事件都只标记冲突', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fixture();
    const second = f.documentRegistry.registerInMemoryDocument(b, { viewMode: 'markdown', content: '旧' });
    const reloads = [];
    const watcher = createFileWatcherController({ ...f, fileTree: f.tree, scheduleLoadFile: path => reloads.push(path) });
    watcher.handleFolderWatcherEvent('/', { paths: [b] });
    await watcher.handleFileWatcherEvent(a);
    f.model.applyEditorChange('输入');
    second.applyEditorChange('后台输入');
    t.mock.timers.tick(51);
    watcher.cleanup();
    assert.deepEqual(reloads, []);
    for (const path of [a, b]) {
        assert.ok(f.documentSessions.hasExternalConflict(path));
        assert.ok(f.documentRegistry.isDirty(path));
    }
    await f.loadFile(a, { forceReload: true, externalRefresh: true });
    assert.equal(f.documentSessions.getActiveSession(), f.session);
});

test('后台文档有外部改动时，聚焦和侧边栏选中均不能强制覆盖本地编辑', async () => {
    const f = fixture({ metadata: async () => ({ modified_time: 10 }) });
    f.model.updateModifiedTime(10);
    const other = f.documentRegistry.registerInMemoryDocument(b, { viewMode: 'markdown' });
    other.updateModifiedTime(8);
    other.applyEditorChange('未保存');
    await createWindowFocusHandler({ ...f, normalizePath: identity }).checkNow();
    assert.ok(f.documentSessions.hasExternalConflict(b));
    f.tree.consumeExternalModification = () => true;
    const loads = [];
    const nav = createNavigationController({ ...f, loadFile: (path, options) => loads.push([path, options.forceReload]) });
    await nav.handleFileSelect(b);
    assert.deepEqual(loads, [[b, false]]);
    assert.equal(other.getContent(), '未保存');
});

test('读取磁盘期间另一窗格输入，迟到的读取结果不能覆盖更新的版本', async () => {
    const f = fixture({ readText: async () => {
        f.model.applyEditorChange('刚输入');
        return '外部版本';
    } });
    const snapshot = await f.documentRegistry.getFileContent(a, {
        skipCache: true, onExternalConflict: f.documentSessions.markExternalConflict,
    });
    assert.equal(snapshot.content, '刚输入');
    assert.ok(f.documentSessions.hasExternalConflict(a));
});

test('重新读取时文件消失，用原模型恢复非空临时稿', async () => {
    const f = fixture({ readText: async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); } });
    f.editor.getValue = () => '';
    await f.loadFile(a, { forceReload: true });
    await new Promise(resolve => setImmediate(resolve));
    const path = f.getCurrentFile();
    assert.ok(f.untitledFileManager.isUntitledPath(path));
    assert.equal(f.untitledFileManager.getContent(path), '原文');
    assert.equal(f.documentRegistry.getDocument(path)?.getContent(), '原文');
    assert.ok(f.documentRegistry.isDirty(path));
    assert.deepEqual(f.writes, []);
});

test('切到 HTML、SVG、CSV 源码前解除旧 Markdown 绑定', () => {
    for (const ext of ['html', 'svg', 'csv']) {
        const editor = Object.create(CodeEditor.prototype);
        editor.currentFile = a;
        editor._currentDocument = fixture().model;
        editor.prepareForDocument({ id: 2 }, '/next.' + ext);
        assert.equal(editor._currentDocument, null);
        assert.equal(editor.isLoading(), true);
    }
});

for (const [path, factory] of [['/test.html', createEmbedCodeMode], ['/test.svg', createSvgCodeMode]]) {
    test(path + ' 写入失败或保存期间继续输入时保留源码模式', async () => {
        const transitions = [];
        const mode = factory({ view: { activate: value => transitions.push(value) } });
        let dirty = true;
        const args = { currentFile: path, activeViewMode: 'code', imageViewer: { loadImage: noop },
            codeEditor: { currentFile: path, hasUnsavedChanges: () => dirty }, fileService: {}, loadFile: noop };
        for (const saved of [false, true]) {
            assert.equal((await mode.toggle({ ...args, saveCurrentFile: async () => saved })).changed, false);
        }
        assert.deepEqual(transitions, []);
        assert.ok((await mode.toggle({ ...args, saveCurrentFile: async () => { dirty = false; return true; } })).changed);
        assert.equal(transitions.length, 1);
    });
}

test('源码编辑器等待旧文件显示期间切换文档，不能重新绑定旧模型', async () => {
    const f = fixture();
    const editor = Object.create(CodeEditor.prototype);
    editor.documentSessions = f.documentSessions;
    editor.show = async () => editor.prepareForDocument(f.documentSessions.beginSession(b), b);
    await editor.attachDocument(f.model, { session: f.session });
    assert.equal(editor.currentFile, b);
    assert.equal(editor._currentDocument ?? null, null);
});

test('关闭确认框等待期间有新输入，旧的放弃决定不能丢弃新版本', async () => {
    const f = fixture();
    f.model.applyEditorChange('旧版本');
    const nav = createNavigationController({ ...f, showMessage: async (_, { buttons }) => {
        f.model.applyEditorChange('新版本');
        return buttons.no;
    } });
    await nav.handleTabClose({ type: 'file', path: a, id: a }, { suppressFallback: true });
    assert.equal(f.documentRegistry.getDocument(a)?.getContent(), '新版本');
});

test('副栏加载中、存在外部冲突或已有写入时不允许手动覆盖', async () => {
    const { SecondaryPaneRuntime } = await import('../src/app/secondaryPaneRuntime.js');
    const f = fixture();
    const pane = Object.assign(Object.create(SecondaryPaneRuntime.prototype), {
        registry: f.documentRegistry, currentDocument: f.model, currentPath: a, activeViewMode: 'code',
        editorRegistry: { getCodeEditor: () => f.editor }, fileService: f.fileService,
        documentSessions: f.documentSessions, handleContentChange: noop,
    });
    f.model.applyEditorChange('更新');
    f.editor.isLoading = () => true;
    assert.equal(await pane.save(), false);
    f.editor.isLoading = () => false;
    f.documentSessions.markExternalConflict(a);
    assert.equal(await pane.save(), false);
    f.documentSessions.clearExternalConflict(a);
    const token = f.model.beginSave();
    assert.equal(await pane.save(), false);
    assert.deepEqual(f.writes, []);
    f.model.commitSave(token);
    f.model.applyEditorChange('最后一版');
    assert.equal(await pane.save(), true);
    assert.deepEqual(f.writes, [[a, '最后一版']]);
});

test('CSV 源码从文件读取原始引号，反复切换保留未保存的文本', async () => {
    const { createCsvTableMode } = await import('../src/modules/csvTableMode.js');
    const csv = '"001","原文"\n';
    const f = fixture({ readText: async () => csv });
    const mode = createCsvTableMode({ view: { activate: noop }, detectLanguageForPath: noop, isCsvFilePath: () => true });
    let bound;
    const args = { ...f, currentFile: '/test.csv', activeViewMode: 'spreadsheet',
        spreadsheetViewer: { currentFile: '/test.csv', sheets: [{ rows: [['001', '原文']] }] },
        codeEditor: { attachDocument(model) { bound = model; return true; } } };
    await mode.toggle(args);
    assert.equal(bound.getContent(), csv);
    bound.applyEditorChange('更新');
    assert.ok((await mode.toggle(args)).hasUnsavedChanges);
    assert.equal(bound.getContent(), '更新');
    assert.equal(f.model.getContent(), '原文');
});

test('侧栏高亮与活动文件不一致时，关闭后台临时稿只读取它自己的内容', async () => {
    const f = fixture();
    const path = f.untitledFileManager.createUntitledFile();
    const draft = f.documentRegistry.registerInMemoryDocument(path, { viewMode: 'markdown', content: '后台临时稿' });
    f.documentManager.openDocument(path, { kind: 'untitled', pinned: true, activate: false });
    f.getTabManager().activeTabId = path;
    f.tree.currentFile = path;
    const saved = [];
    const nav = createNavigationController({
        ...f, showMessage: async (_, { buttons }) => buttons.yes,
        saveUntitledFile: async (...args) => { saved.push(args); return false; },
    });
    await nav.handleTabClose({ id: path, path, type: 'file' });
    assert.deepEqual(saved, [[path, '后台临时稿']]);
    assert.equal(f.getCurrentFile(), a);
    assert.equal(f.documentRegistry.getDocument(path), draft);
    assert.equal(f.model.getContent(), '原文');
});

test('临时稿确认关闭期间有新版本时，保留临时稿并取消关闭', async () => {
    const f = fixture();
    const path = f.untitledFileManager.createUntitledFile();
    const model = f.documentRegistry.registerInMemoryDocument(path, { viewMode: 'markdown', content: '第一版' });
    f.documentManager.openDocument(path, { kind: 'untitled', pinned: true, activate: false });
    const nav = createNavigationController({ ...f, showMessage: async (_, { buttons }) => {
        model.applyEditorChange('第二版');
        return buttons.no;
    } });
    await nav.handleTabClose({ id: path, path, type: 'file' });
    assert.equal(f.documentRegistry.getDocument(path)?.getContent(), '第二版');
    assert.equal(f.getCurrentFile(), a);
    assert.deepEqual(f.writes, []);
});
