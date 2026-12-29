/** 文档历史、临时文档生命周期、路径身份与侧栏投影回归测试。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentHistory } from '../src/modules/document-library/DocumentHistory.js';
import { buildDocumentLibraryEntries } from '../src/modules/document-library/documentLibraryModel.js';
import { DocumentLibraryDrag } from '../src/modules/document-library/DocumentLibraryDrag.js';
import { extractDocumentTitle, manuscriptPreview, DocumentTitleReader } from '../src/modules/document-library/documentTitle.js';
import { createDocumentContextActions, getDocumentContextActions, documentRenameDestination }
    from '../src/modules/document-library/documentLibraryActions.js';
import { COMMAND_IDS } from '../src/core/commands/commandIds.js';
import { DocumentModel } from '../src/core/documents/DocumentModel.js';
import { createDocumentManager } from '../src/core/documents/DocumentManager.js';
import { prepareDocumentOpen, openLibraryDocument, getDocumentCloseTarget, isDocumentWorkspace, resolveLinkPreviewReturnPath }
    from '../src/modules/document-library/documentNavigation.js';
import { getUntitledCloseContent } from '../src/modules/navigation/untitledClose.js';

/** 可在多个实例间共享的持久化替身，不涉及磁盘文件操作。 */
function storage() {
    let state = {};
    return { get: () => structuredClone(state), set: (_key, value) => { state = structuredClone(value); return true; } };
}

test('最近记录只迁移文件且只执行一次，移除记录后重启不重新导入', () => {
    const store = storage();
    const history = new DocumentHistory({ store });
    const items = [
        { path: '/docs', type: 'folder', lastOpenedAt: 30 },
        { path: '/docs/a.md', type: 'file', lastOpenedAt: 10 },
        { path: '/docs/b.md', type: 'file', lastOpenedAt: 20 },
        { path: 'untitled://a.md', type: 'file', lastOpenedAt: 40 },
    ];
    history.migrateRecent(items);
    assert.deepEqual(history.list().map(record => record.path), ['/docs/b.md', '/docs/a.md']);
    history.remove('/docs/a.md');
    const reopened = new DocumentHistory({ store });
    reopened.migrateRecent(items);
    assert.deepEqual(reopened.list().map(record => record.path), ['/docs/b.md']);
});

/** 验证链接预览经过文档生命周期后不进入侧栏，显式打开时可以转为普通文档。 */
test('链接预览不进入文档目录，连续预览保留来源', () => {
    const history = new DocumentHistory({ store: storage() });
    const documents = createDocumentManager();
    const notePath = '/docs/notes.md';
    const videoPath = '/docs/clip.mp4';
    const pdfPath = '/docs/spec.pdf';
    documents.subscribe(({ type, path, document }) => {
        if (type === 'activate') history.touch(path, { previewReturnPath: document.previewReturnPath });
    });
    documents.openDocument(notePath, { pinned: false });
    const origin = resolveLinkPreviewReturnPath(notePath, documents.getActiveDocument(), videoPath);
    documents.openDocument(videoPath, { pinned: false, previewReturnPath: origin });

    const video = documents.getActiveDocument();
    assert.equal(video.previewReturnPath, notePath);
    assert.equal(resolveLinkPreviewReturnPath(videoPath, video, pdfPath), notePath);
    assert.equal(resolveLinkPreviewReturnPath(videoPath, video, notePath), null);
    assert.deepEqual(history.list().map(record => record.path), [notePath]);

    documents.openDocument(videoPath, { previewReturnPath: null });
    assert.equal(documents.getActiveDocument().previewReturnPath, null);
    assert.deepEqual(history.list().map(record => record.path), [videoPath, notePath]);
});

test('超过 50 个文档仍完整保留，点击与未保存的编辑不改变顺序，新增进入顶部', () => {
    let clock = 0;
    const store = storage();
    const history = new DocumentHistory({ store, now: () => ++clock });
    for (let i = 0; i < 80; i += 1) history.touch(`/docs/${i}.md`);
    const order = history.list().map(record => record.path);
    history.touch('/docs/0.md');
    assert.equal(history.list().length, 80);
    assert.deepEqual(history.list().map(record => record.path), order);
    history.setTitle('/docs/0.md', '新标题');
    assert.deepEqual(history.list().map(record => record.path), order);
    history.touch('/docs/1.md', { preserveExisting: true });
    assert.deepEqual(history.list().map(record => record.path), order);
    history.touch('/docs/new.md');
    assert.equal(history.list()[0].path, '/docs/new.md');
    assert.deepEqual(new DocumentHistory({ store }).list(), history.list());
});

test('真实保存完成才置顶，切换、改标题与未保存的编辑不重排，重启保留保存顺序', () => {
    let clock = 100;
    const store = storage();
    const history = new DocumentHistory({ store, now: () => ++clock });
    const a = new DocumentModel({ uri: '/docs/a.md', viewMode: 'markdown', content: 'A' });
    const b = new DocumentModel({ uri: '/docs/b.md', viewMode: 'code', content: 'B' });
    for (const doc of [a, b]) {
        history.touch(doc.uri);
        doc.subscribe(event => history.recordSave(doc.uri, event));
    }
    const initialOrder = history.list().map(record => record.path);
    history.touch(a.uri);
    history.setTitle(a.uri, '第一篇');
    a.applyEditorChange('A changed');
    assert.deepEqual(history.list().map(record => record.path), initialOrder);
    const saving = a.beginSave();
    assert.deepEqual(history.list().map(record => record.path), initialOrder);
    a.commitSave(saving);
    assert.deepEqual(history.list().map(record => record.path), [a.uri, b.uri]);
    assert.equal(history.list()[0].title, '第一篇');
    assert.ok(history.list()[0].lastSavedAt > 0);
    b.applyEditorChange('B changed');
    b.commitSave(b.beginSave());
    assert.deepEqual(history.list().map(record => record.path), [b.uri, a.uri]);
    // 没修改的重复保存和随后点击 A 都不能把 A 再移到顶部。
    const aSavedAt = history.list()[1].lastSavedAt;
    a.commitSave(a.beginSave());
    history.touch(a.uri);
    assert.deepEqual(history.list().map(record => record.path), [b.uri, a.uri]);
    assert.equal(history.list()[1].lastSavedAt, aSavedAt);
    assert.deepEqual(new DocumentHistory({ store }).list(), history.list());
});

test('保存失败不置顶，写盘期间继续编辑仍只在快照写盘成功后置顶', () => {
    const history = new DocumentHistory({ store: storage() });
    const doc = new DocumentModel({ uri: '/docs/a.md', viewMode: 'markdown', content: 'old' });
    history.touch(doc.uri);
    history.touch('/docs/b.md');
    doc.subscribe(event => history.recordSave(doc.uri, event));
    doc.applyEditorChange('first');
    doc.failSave(doc.beginSave(), new Error('disk full'));
    assert.equal(history.list()[0].path, '/docs/b.md');
    const token = doc.beginSave();
    doc.applyEditorChange('second');
    assert.equal(history.list()[0].path, '/docs/b.md');
    doc.commitSave(token);
    assert.equal(doc.dirty, true);
    assert.equal(doc.getOriginalContent(), 'first');
    assert.equal(history.list()[0].path, doc.uri);
    history.touch('/docs/c.md');
    doc.commitSave(token); // 已提交令牌不会再次产生 saved 事件。
    assert.equal(history.list()[0].path, '/docs/c.md');
});

test('内容重载与临时文档不参与保存排序，未知的已保存路径可加入目录', () => {
    const history = new DocumentHistory({ store: storage() });
    history.touch('/docs/existing.md');
    history.recordSave('/docs/other.md', { type: 'reload', contentChanged: true });
    history.recordSave('untitled://draft.md', { type: 'saved', contentChanged: true });
    assert.deepEqual(history.list().map(record => record.path), ['/docs/existing.md']);
    history.recordSave('/docs/new.md', { type: 'saved', contentChanged: true });
    assert.deepEqual(history.list().map(record => record.path), ['/docs/new.md', '/docs/existing.md']);
});

test('拖拽后的顺序重启可恢复，保存和重命名保留位置，新文档仍加入顶部', () => {
    const store = storage();
    const history = new DocumentHistory({ store, now: () => 10 });
    const paths = ['a.md', 'hidden-one.md', 'hidden-two.md', 'b.md'].map(name => `/docs/${name}`);
    for (const path of [...paths].reverse()) history.touch(path);
    const [a, hiddenOne, hiddenTwo, b] = paths;
    assert.equal(history.reorder(a, a, 'after'), false);
    assert.equal(history.reorder('untitled://draft.md', b, 'before'), false);
    assert.equal(history.reorder(b, hiddenTwo, 'after'), false);
    assert.equal(history.reorder(a, b, 'after'), true);
    assert.deepEqual(history.list().map(record => record.path), [hiddenOne, hiddenTwo, b, a]);

    const reopened = new DocumentHistory({ store, now: () => 20 });
    reopened.recordSave(a, { type: 'saved', contentChanged: true });
    assert.equal(reopened.list().at(-1).lastSavedAt, 20);
    reopened.rename(a, '/docs/renamed.md');
    reopened.touch('/docs/new.md');
    assert.deepEqual(reopened.list().map(record => record.path),
        ['/docs/new.md', hiddenOne, hiddenTwo, b, '/docs/renamed.md']);
    assert.equal(reopened.reorder(b, hiddenOne, 'before'), true);
    assert.deepEqual(reopened.list().map(record => record.path),
        ['/docs/new.md', b, hiddenOne, hiddenTwo, '/docs/renamed.md']);
});

test('侧栏漏收抬手后，悬停和下一次按下都不会沿用上一篇文档的拖拽候选', t => {
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
    t.after(() => {
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else delete globalThis.window;
    });
    const list = new EventTarget();
    list.classList = { remove() {} };
    list.hasPointerCapture = () => false;
    list.setPointerCapture = () => assert.fail('悬停不能捕获指针');
    const drops = [];
    const drag = new DocumentLibraryDrag(list, drop => drops.push(drop));
    t.after(() => drag.destroy());
    const first = { dataset: { path: '/first.md' }, classList: { remove() {} } };
    const second = { dataset: { path: '/second.md' }, classList: { remove() {} } };
    /** 模拟同一个主指针按下文档标题。 */
    const press = row => drag.begin({ isPrimary: true, button: 0, pointerId: 1, clientX: 0, clientY: 0,
        target: { closest: () => ({ closest: () => row }) } });

    press(first);
    drag.move({ pointerId: 1, buttons: 0, clientX: 0, clientY: 40 });
    assert.equal(drag.state, null);
    press(first);
    press(second);
    assert.equal(drag.state.row, second);
    drag.release({ pointerId: 1 });
    assert.deepEqual(drops, [null, null, null]);
    assert.equal(drag.blocksActivation({ type: 'pointerup' }), false);
});

test('文档模式连续打开复用预览，不增加固定 tab，也不清掉既有文档与未保存草稿', () => {
    const manager = createDocumentManager();
    manager.openDocument('/docs/classic.md', { pinned: true });
    manager.openDocument('untitled://draft.md', { pinned: true, kind: 'untitled' });
    const originalPaths = manager.getOpenPaths();
    const tree = { addToOpenFiles: path => manager.openDocument(path, { pinned: true, activate: false }) };
    prepareDocumentOpen(tree, '/docs/first.md', true);
    assert.deepEqual(manager.getOpenPaths(), originalPaths);
    manager.openDocument('/docs/first.md', { pinned: false });
    prepareDocumentOpen(tree, '/docs/second.md', true);
    assert.deepEqual(manager.getOpenPaths(), originalPaths);
    manager.openDocument('/docs/second.md', { pinned: false });
    assert.equal(manager.getDocumentByPath('/docs/first.md'), null);
    assert.equal(manager.getActivePath(), '/docs/second.md');
    assert.deepEqual(manager.getOpenPaths(), originalPaths);
    assert.ok(manager.getDocumentByPath('untitled://draft.md'));
    assert.ok(manager.getDocumentByPath('/docs/classic.md'));
});

test('Classic 打开仍固定 tab，工作区模式在切换后重新读取，临时文档不当作磁盘文件', () => {
    const manager = createDocumentManager();
    const tree = { addToOpenFiles: path => manager.openDocument(path, { pinned: true, activate: false }) };
    const root = { dataset: { workspaceProfile: 'writing' } };
    assert.equal(isDocumentWorkspace(root), true);
    root.dataset.workspaceProfile = 'general';
    assert.equal(isDocumentWorkspace(root), false);
    prepareDocumentOpen(tree, '/docs/classic.md', isDocumentWorkspace(root));
    prepareDocumentOpen(tree, 'untitled://draft.md', false);
    assert.deepEqual(manager.getOpenPaths(), ['/docs/classic.md']);
});

test('列表关闭预览使用 shared 分支，临时草稿与固定文档使用原有 file 分支', () => {
    assert.deepEqual(getDocumentCloseTarget('/docs/preview.md', { pinned: false }),
        { path: '/docs/preview.md', id: 'shared-preview', type: 'shared' });
    assert.deepEqual(getDocumentCloseTarget('untitled://draft.md', { pinned: true }),
        { path: 'untitled://draft.md', id: 'untitled://draft.md', type: 'file' });
    assert.deepEqual(getDocumentCloseTarget('/docs/classic.md', { pinned: true }),
        { path: '/docs/classic.md', id: '/docs/classic.md', type: 'file' });
});

test('后台草稿关闭只读取目标自己的内容，不读取另一篇文章的活动编辑器', () => {
    const doc = new DocumentModel({ uri: 'untitled://draft.md', viewMode: 'markdown', content: '自己的草稿' });
    const deps = { path: doc.uri, isActive: false,
        documentRegistry: { getDocument: path => path === doc.uri ? doc : null },
        untitledFileManager: { getContent: () => '旧草稿缓存' },
        getActiveContent: () => { throw new Error('不能读取另一篇文章'); } };
    assert.equal(getUntitledCloseContent(deps), '自己的草稿');
    doc.applyEditorChange('');
    assert.equal(getUntitledCloseContent(deps), '');
    assert.equal(getUntitledCloseContent({ ...deps, documentRegistry: null }), '旧草稿缓存');
});

test('活动草稿关闭使用尚未同步到模型的实时输入', () => {
    assert.equal(getUntitledCloseContent({ path: 'untitled://active.md', isActive: true,
        getActiveContent: () => '最新输入',
        documentRegistry: { getDocument: () => ({ getContent: () => '旧快照' }) } }), '最新输入');
});

test('侧栏显示正文标题并保持文档顺序', () => {
    const params = {
        records: [{ path: '/docs/a.md', title: '城市交通的三种选择', lastUsedAt: 10 },
            { path: '/docs/b.md', title: '春天的第一封信', lastUsedAt: 20 }],
    };
    const entries = buildDocumentLibraryEntries(params);
    assert.equal(entries[0].label, '城市交通的三种选择');
    assert.equal(entries[1].label, '春天的第一封信');
    assert.deepEqual(buildDocumentLibraryEntries({ ...params, activePath: '/docs/b.md' }).map(entry => entry.path), ['/docs/a.md', '/docs/b.md']);
});

test('标题提取忽略元数据、注释和代码，支持 ATX、Setext 和无标题首句', () => {
    assert.equal(extractDocumentTitle('---\ntitle: 元数据\n---\n<!-- # 假标题 -->\n```md\n# 代码\n```\n引言。\n\n# **文章标题** #'), '文章标题');
    assert.equal(extractDocumentTitle('文章标题\n===\n正文'), '文章标题');
    assert.equal(extractDocumentTitle('## 小标题\n正文'), '小标题');
    assert.equal(extractDocumentTitle('这是[第一句话](https://example.com)。这是第二句。'), '这是第一句话。');
    assert.equal(extractDocumentTitle('The first sentence. A second one.'), 'The first sentence.');
    assert.equal(extractDocumentTitle('```js\nconst a = 1;\n```\n'), '');
    assert.equal(extractDocumentTitle('<!-- comment -->\n\n'), '');
});

test('标题读取并发受限，迟到的磁盘结果不覆盖最新编辑，卸载后不回写', async () => {
    const jobs = new Map();
    const seen = [];
    const reader = new DocumentTitleReader({
        readContent: path => new Promise(resolve => jobs.set(path, resolve)),
        onTitle: (path, title) => seen.push({ path, title }),
    });
    for (const path of ['a', 'b', 'c', 'd']) reader.ensure(path);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(jobs.size, 3);
    reader.update('a', '# 最新编辑');
    jobs.get('a')('# 磁盘旧内容');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reader.titles.get('a'), '最新编辑');
    assert.equal(jobs.size, 4);
    reader.destroy();
    jobs.get('b')('# 迟到结果');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(seen, [{ path: 'a', title: '最新编辑' }]);
});

test('Windows 路径按身份去重，重命名合并已有目标记录，POSIX 大小写保持独立', () => {
    const history = new DocumentHistory({ store: storage(), now: () => 100 });
    history.touch('C:/Docs/A.md');
    history.touch('c:\\docs\\a.md');
    assert.equal(history.list().length, 1);
    history.touch('C:/Docs/B.md');
    history.rename('C:/Docs/A.md', 'C:/Docs/B.md');
    assert.equal(history.list().length, 1);
    history.touch('/docs/A.md');
    history.touch('/docs/a.md');
    assert.equal(history.list().length, 3);
});

test('关闭 tab 不移除历史，未命名文档不持久化，列表移除不触及正文', () => {
    const store = storage();
    const history = new DocumentHistory({ store });
    history.touch('/docs/article.md');
    assert.equal(history.touch('untitled://untitled-1.md'), false);
    const records = history.list();
    const openDocuments = [{ path: 'untitled://untitled-1.md', dirty: true }];
    assert.equal(buildDocumentLibraryEntries({ records, openDocuments }).length, 2);
    assert.equal(buildDocumentLibraryEntries({ records, openDocuments: [] }).length, 1);
    history.remove('/docs/article.md');
    assert.deepEqual(history.list(), []);
    assert.equal(openDocuments[0].dirty, true);
});

test('同名文档按路径区分当前选中和未保存状态', () => {
    const rows = buildDocumentLibraryEntries({
        records: [{ path: '/work/文章.md', lastUsedAt: 20 }, { path: '/notes/文章.md', lastUsedAt: 10 }],
        openDocuments: [{ path: '/work/文章.md', dirty: true }], activePath: '/work/文章.md',
    });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].label, '文章.md');
    assert.equal(rows[0].dirty, true);
    assert.equal(rows[0].active, true);
    assert.equal(rows[1].dirty, false);
    assert.equal(rows[1].active, false);
});

test('索引快照不共享引用，存储失败会回报且保留当前内存记录', () => {
    const history = new DocumentHistory({ store: { get: () => ({}), set: () => false } });
    let notified;
    history.subscribe(event => { notified = event; });
    assert.equal(history.touch('/docs/a.md'), false);
    assert.equal(notified.persisted, false);
    history.list()[0].path = '/changed.md';
    assert.equal(history.list()[0].path, '/docs/a.md');
});

/** 文件操作替身，记录精确目标，成功或取消结果可由测试控制。 */
function contextFixture(overrides = {}) {
    const calls = [];
    const history = new DocumentHistory({ store: storage() });
    history.touch('/docs/current.md');
    history.touch('/docs/other.md');
    history.setTitle('/docs/other.md', '另一篇文章');
    const dependencies = {
        history,
        select: async path => { calls.push(['select', path]); return true; },
        close: async path => calls.push(['close', path]),
        saveDocument: async path => calls.push(['save-primary', path]),
        executeCommand: async (id, payload) => calls.push(['command', id, payload]),
        requestName: async () => 'renamed.md',
        fileService: { exists: async () => false },
        fileTree: {
            renameFile: async (path, name) => calls.push(['rename', path, name]),
            promptMoveTo: async path => { calls.push(['move', path]); return '/archive/other.md'; },
            confirmAndDelete: async path => { calls.push(['delete', path]); return true; },
        },
        ...overrides,
    };
    return { calls, history, dependencies, run: createDocumentContextActions(dependencies) };
}

test('右键菜单中临时文档可关闭，已保存文档可分栏打开和从列表移除', async () => {
    assert.deepEqual(getDocumentContextActions('untitled://draft.md'), ['save', 'close']);
    assert.deepEqual(getDocumentContextActions('/docs/other.md'),
        ['open-secondary', 'rename', 'move', 'copy-path', 'reveal', 'remove', 'delete']);
    const fixture = contextFixture();
    for (const action of ['rename', 'move', 'delete', 'reveal', 'copy-path', 'open-secondary', 'remove']) {
        await fixture.run(action, 'untitled://draft.md');
    }
    await fixture.run('open', '/docs/other.md');
    await fixture.run('close', '/docs/other.md');
    assert.deepEqual(fixture.calls, []);
    await fixture.run('close', 'untitled://draft.md');
    assert.deepEqual(fixture.calls, [['close', 'untitled://draft.md']]);
});

test('非活动文档的右键操作绑定目标路径，复制、分栏、移除都不激活当前文档', async () => {
    const { run, calls, history } = contextFixture();
    for (const action of ['copy-path', 'open-secondary', 'reveal', 'remove']) await run(action, '/docs/other.md');
    assert.deepEqual(calls, [
        ['command', COMMAND_IDS.WORKSPACE_COPY_PATH, { path: '/docs/other.md', targetType: 'file' }],
        ['command', COMMAND_IDS.VIEW_OPEN_IN_SECONDARY, { path: '/docs/other.md', targetType: 'file' }],
        ['command', COMMAND_IDS.WORKSPACE_REVEAL_IN_FINDER, { path: '/docs/other.md', targetType: 'file' }],
    ]);
    assert.deepEqual(history.list().map(record => record.path), ['/docs/current.md']);
});

test('重命名已关闭的文档也同步历史标题与位置，同名文件不能被覆盖', async () => {
    const { run, calls, history } = contextFixture();
    await run('rename', '/docs/other.md');
    assert.deepEqual(calls, [['rename', '/docs/other.md', 'renamed.md']]);
    assert.equal(history.list()[0].path, '/docs/renamed.md');
    assert.equal(history.list()[0].title, '另一篇文章');
    const occupied = contextFixture({ fileService: { exists: async () => true } });
    await assert.rejects(occupied.run('rename', '/docs/other.md'), { code: 'document-name-exists' });
    assert.deepEqual(occupied.calls, []);
    assert.equal(occupied.history.list()[0].path, '/docs/other.md');
    assert.equal(documentRenameDestination('/docs/other.md', '../escape.md'), null);
    assert.equal(documentRenameDestination('/docs/other.md', '..'), null);
    assert.equal(documentRenameDestination('C:\\Docs\\old.md', '中文.md'), 'C:\\Docs\\中文.md');
});

test('移动和删除仅在成功后更新索引，取消或文件操作失败保留记录', async () => {
    const cancelled = contextFixture();
    cancelled.dependencies.fileTree.promptMoveTo = async () => undefined;
    cancelled.dependencies.fileTree.confirmAndDelete = async () => undefined;
    await cancelled.run('move', '/docs/other.md');
    await cancelled.run('delete', '/docs/other.md');
    assert.equal(cancelled.history.list()[0].path, '/docs/other.md');
    cancelled.dependencies.fileTree.renameFile = async () => { throw new Error('permission denied'); };
    await assert.rejects(cancelled.run('rename', '/docs/other.md'), /permission denied/);
    assert.equal(cancelled.history.list()[0].path, '/docs/other.md');
    const moved = contextFixture();
    await moved.run('move', '/docs/other.md');
    assert.equal(moved.history.list()[0].path, '/archive/other.md');
    assert.equal(moved.history.list()[0].title, '另一篇文章');
    const deleted = contextFixture();
    await deleted.run('delete', '/docs/other.md');
    assert.deepEqual(deleted.history.list().map(record => record.path), ['/docs/current.md']);
});

test('临时文档保存先激活精确目标，打开失败时不会保存另一篇文档', async () => {
    const { run, calls } = contextFixture();
    await run('save', 'untitled://draft.md');
    assert.deepEqual(calls, [['select', 'untitled://draft.md'], ['save-primary', 'untitled://draft.md']]);
    const unavailable = contextFixture({ select: async () => false });
    await unavailable.run('save', 'untitled://draft.md');
    assert.deepEqual(unavailable.calls, []);
});


test('文稿库重开成功后静默同步文件树，切换被阻止时不改选中项', async () => {
    const selected = [];
    let current = '/docs/b.md';
    const deps = {
        fileTree: {
            addToOpenFiles() {},
            selectFile: (path, opts) => selected.push({ path, opts }),
        },
        handleFileSelect: async () => {},
        getCurrentPath: () => current,
    };
    assert.equal(await openLibraryDocument('/docs/a.md', deps), false);
    assert.deepEqual(selected, []);
    deps.handleFileSelect = async path => { current = path; };
    assert.equal(await openLibraryDocument('/docs/a.md', deps), true);
    assert.deepEqual(selected, [{ path: '/docs/a.md', opts: { silent: true, preserveFocus: true } }]);
});

test('Editorial 只在文稿库列出未打开的磁盘文件，关闭后恢复原排序和标题', () => {
    const records = [{ path: '/work/1.md', title: '风' }, { path: '/work/2.md', title: '雨' }];
    const openDocuments = [{ path: '/work/1.md' }, { path: 'untitled://3.md' }];
    const closed = docs => buildDocumentLibraryEntries({ records, openDocuments: docs })
        .filter(entry => !entry.open).map(entry => entry.label);
    assert.deepEqual(closed(openDocuments), ['雨']);
    assert.deepEqual(closed([]), ['风', '雨']);
});

test('手稿摘录清理元数据、标题、代码、图片和链接，不重复首句', () => {
    const source = '---\nauthor: 示例\n---\n# 春天\n## 花园\n~~~js\ntext\n~~~\n![花](a.png)\n[院子](a.md)里开了**一朵花**。';
    assert.deepEqual(manuscriptPreview(source), { title: '春天', excerpt: '院子里开了一朵花。' });
    assert.deepEqual(manuscriptPreview('春天\n===\n> 午后的雨。'), { title: '春天', excerpt: '午后的雨。' });
    assert.deepEqual(manuscriptPreview('第一句。第二句。'), { title: '第一句。', excerpt: '第二句。' });
    assert.equal(manuscriptPreview('\n\n海边散步。今天有风。').excerpt, '今天有风。');
    assert.equal(manuscriptPreview('海边\n散步。\n\n今天有风。').excerpt, '今天有风。');
    assert.equal(manuscriptPreview('# 只有标题').excerpt, '');
    assert.equal(manuscriptPreview('第一句。').excerpt, '');
});

test('标题不变时更新正文摘录，草稿与已关闭的文稿都可以显示摘录', () => {
    const updates = [];
    const reader = new DocumentTitleReader({ onTitle: path => updates.push(path) });
    const path = '/work/note.md';
    const draft = 'untitled://1.md';
    reader.update(path, '# 日记\n今天下雨。');
    reader.update(path, '# 日记\n今天晴了。');
    reader.update(path, '# 日记\n今天晴了。');
    reader.update(draft, '# 明天\n再去海边。');
    assert.deepEqual(updates, [path, path, draft]);
    const entries = buildDocumentLibraryEntries({ records: [{ path }], openDocuments: [{ path: draft }],
        titles: reader.titles, excerpts: reader.excerpts });
    assert.deepEqual(entries.map(e => [e.label, e.excerpt, e.open]), [['日记', '今天晴了。', false], ['明天', '再去海边。', true]]);
});
