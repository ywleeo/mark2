import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocumentIO } from '../src/core/DocumentIO.js';
import { DocumentModel, DOCUMENT_SAVE_STATE } from '../src/core/documents/DocumentModel.js';
import { createDocumentManager } from '../src/core/documents/DocumentManager.js';
import { createDocumentRegistry } from '../src/core/documents/DocumentRegistry.js';
import {
    createExternalModificationConflict,
    isExternalModificationConflict,
} from '../src/core/documents/DocumentConflict.js';
import { reconcileSavedSnapshot } from '../src/core/documents/SaveSnapshot.js';
import { createDocumentSessionManager } from '../src/modules/documentSessionManager.js';
import { createWindowFocusHandler } from '../src/modules/windowFocusHandler.js';
import { normalizeContentLoadArguments } from '../src/components/markdown-editor/ContentLoader.js';

test('窗口聚焦读取元数据失败时，保留当前文档和后台未保存文档的模型', async () => {
    const cleared = [];
    const focus = createWindowFocusHandler({
        getFileTree: () => ({ getOpenFilePaths: () => ['/dirty.md', '/clean.md'] }),
        getCurrentFile: () => '/active.md',
        fileService: { metadata: async () => { throw new Error('EACCES'); } },
        documentRegistry: {
            getCachedEntry: path => ({ hasChanges: path === '/dirty.md' }),
            clearEntry: path => cleared.push(path),
        },
    });
    await focus.checkNow();
    assert.deepEqual(cleared, ['/clean.md']);
});

test('保存期间继续编辑时，旧快照写盘后仍保持待保存状态', () => {
    const result = reconcileSavedSnapshot('写盘快照', '写盘快照\n继续输入');
    assert.equal(result.pendingChanges, true);
    assert.equal(result.savedContent, '写盘快照');
});

test('保存完成且内容未变化时可以标记为干净', () => {
    const result = reconcileSavedSnapshot('完整内容', '完整内容');
    assert.equal(result.pendingChanges, false);
});

test('DocumentModel 保存期间继续编辑时只提交保存快照的 revision', () => {
    const document = new DocumentModel({
        uri: '/tmp/revision.md',
        viewMode: 'markdown',
        content: '磁盘内容',
    });

    document.applyEditorChange('第一版');
    const token = document.beginSave('第一版');
    document.applyEditorChange('第一版\n保存期间继续输入');

    assert.equal(document.getSaveState(), DOCUMENT_SAVE_STATE.SAVING);
    assert.equal(document.commitSave(token), true);
    assert.equal(document.getOriginalContent(), '第一版');
    assert.equal(document.getContent(), '第一版\n保存期间继续输入');
    assert.equal(document.getSaveState(), DOCUMENT_SAVE_STATE.DIRTY);
});

test('DocumentModel 撤销回最近写盘内容时自动恢复 clean', () => {
    const document = new DocumentModel({
        uri: '/tmp/undo.md',
        viewMode: 'code',
        content: 'const saved = true;\n',
    });

    document.applyEditorChange('const saved = false;\n');
    assert.equal(document.dirty, true);

    document.applyEditorChange('const saved = true;\n');
    assert.equal(document.dirty, false);
    assert.equal(document.getSaveState(), DOCUMENT_SAVE_STATE.CLEAN);
    assert.equal(document.getRevision(), document.getPersistedRevision());
});

test('DocumentModel 保存失败时保留 dirty 并记录 error 状态', () => {
    const document = new DocumentModel({
        uri: '/tmp/error.md',
        viewMode: 'markdown',
        content: 'before',
    });
    document.applyEditorChange('after');
    const token = document.beginSave();
    document.failSave(token, new Error('disk full'));

    assert.equal(document.dirty, true);
    assert.equal(document.getSaveState(), DOCUMENT_SAVE_STATE.ERROR);
    assert.match(document.getLastError().message, /disk full/);
});

test('DocumentManager 只投影 DocumentModel 的 dirty 与 saving 状态', () => {
    const path = '/tmp/projected.md';
    const document = new DocumentModel({ uri: path, viewMode: 'markdown', content: 'saved' });
    let registryListener = null;
    const documentRegistry = {
        getDocument: candidate => candidate === path ? document : null,
        isDirty: candidate => candidate === path ? document.dirty : false,
        subscribe: listener => {
            registryListener = listener;
            return () => { registryListener = null; };
        },
    };
    document.subscribe(event => registryListener?.({ path, event, document }));
    const manager = createDocumentManager({
        documentRegistry,
        normalizePath: value => value,
        appState: {
            setCurrentFile() {},
        },
    });

    manager.openDocument(path, { activate: true, viewMode: 'markdown' });
    document.applyEditorChange('changed');
    assert.equal(manager.getDocumentByPath(path).dirty, true);

    const token = document.beginSave();
    assert.equal(manager.getDocumentByPath(path).syncing, true);
    document.commitSave(token);
    assert.equal(manager.getDocumentByPath(path).dirty, false);
    assert.equal(manager.getDocumentByPath(path).syncing, false);
});

test('空白活跃文档不会回退到代码编辑器或缓存里的旧内容', () => {
    const documentIO = createDocumentIO({
        getCurrentFile: () => '/tmp/empty.md',
        getActiveViewMode: () => 'markdown',
        getEditor: () => ({
            currentFile: '/tmp/empty.md',
            getMarkdown: () => '',
        }),
        getCodeEditor: () => ({
            currentFile: '/tmp/empty.md',
            getValue: () => '旧代码内容',
        }),
        documentRegistry: {
            getCachedEntry: () => ({ content: '旧缓存内容' }),
        },
    });

    assert.deepEqual(documentIO.readDocument(), {
        filePath: '/tmp/empty.md',
        content: '',
        totalLines: 0,
    });
});

test('无 session 的内存文档首次加载不会把虚拟路径当成正文', () => {
    const content = '# AI 生成文档\n\n这是实际内容。';
    assert.deepEqual(
        normalizeContentLoadArguments(null, 'untitled://AI-结果.md', content),
        {
            session: null,
            filePath: 'untitled://AI-结果.md',
            content,
        }
    );
    assert.deepEqual(
        normalizeContentLoadArguments('/docs/file.md', content),
        {
            session: null,
            filePath: '/docs/file.md',
            content,
        }
    );
});

test('外部冲突跟随路径重命名并可显式解决', () => {
    const sessions = createDocumentSessionManager();
    sessions.beginSession('/tmp/old.md');
    sessions.markExternalConflict('/tmp/old.md', { source: 'test' });

    sessions.updateSessionPath('/tmp/old.md', '/tmp/new.md');
    assert.equal(sessions.hasExternalConflict('/tmp/old.md'), false);
    assert.equal(sessions.hasExternalConflict('/tmp/new.md'), true);

    sessions.clearExternalConflict('/tmp/new.md');
    assert.equal(sessions.hasExternalConflict('/tmp/new.md'), false);
});

test('外部修改错误使用稳定错误码供自动保存停止重试', () => {
    const error = createExternalModificationConflict('/tmp/conflict.md');
    assert.equal(isExternalModificationConflict(error), true);
    assert.equal(error.filePath, '/tmp/conflict.md');
});

test('Pane 租约阻止标签关闭时销毁仍在使用的文档模型', async () => {
    const path = '/tmp/leased.md';
    const registry = createDocumentRegistry({
        fileService: {
            readText: async () => '内容',
            readSpreadsheet: async () => ({ sheets: [] }),
            readBinaryBase64: async () => '',
            metadata: async () => ({ modified_time: 1 }),
        },
        getViewModeForPath: () => 'markdown',
    });

    const document = await registry.acquireDocument(path, { ownerId: 'pane:secondary' });
    assert.equal(document.getRefCount(), 1);
    assert.equal(registry.getLeaseCount(path), 1);
    assert.equal(registry.clearEntry(path), false);
    assert.equal(registry.getDocument(path), document);

    assert.equal(registry.releaseDocument(path, 'pane:secondary'), 0);
    assert.equal(registry.clearEntry(path), true);
    assert.equal(registry.getDocument(path), null);
});

/** 放弃编辑后，共用文档模型只保留外部写入的版本并发出恢复清理所需的重载事件。 */
test('放弃修改时把最新磁盘内容同步到仍持有文档的副栏', async () => {
    const path = '/tmp/conflicted.md';
    let diskContent = '磁盘基线';
    const reads = [];
    const registry = createDocumentRegistry({
        fileService: {
            readText: async (target, options) => {
                reads.push([target, options]);
                return diskContent;
            },
            readSpreadsheet: async () => null,
            readBinaryBase64: async () => '',
            metadata: async () => ({ modified_time: 1 }),
        },
        getViewModeForPath: () => 'markdown',
    });
    const document = await registry.acquireDocument(path, { ownerId: 'pane:secondary' });
    document.applyEditorChange('当前本地草稿');
    diskContent = '外部写入';
    const events = [];
    registry.subscribe(({ event }) => events.push(event.type));

    assert.equal(await registry.discardChanges(path), true);
    assert.equal(document.getContent(), diskContent);
    assert.equal(document.dirty, false);
    assert.ok(events.includes('reload'));
    assert.deepEqual(reads.at(-1), [path, { requestAuthorization: false }]);
});

test('自动保存后的同内容磁盘刷新只更新修改时间，真正的外部改动仍重新加载', async () => {
    const path = '/tmp/undo-after-save.md';
    let diskContent = '原稿';
    let modifiedTime = 1;
    const registry = createDocumentRegistry({
        fileService: {
            readText: async () => diskContent,
            readSpreadsheet: async () => null,
            readBinaryBase64: async () => '',
            metadata: async () => ({ modified_time: modifiedTime }),
        },
        getViewModeForPath: () => 'markdown',
    });
    const document = await registry.acquireDocument(path);
    document.applyEditorChange('编辑后的原稿');
    const token = document.beginSave();
    diskContent = token.content;
    modifiedTime += 1;
    document.commitSave(token);
    const revision = document.getRevision();
    const events = [];
    document.subscribe(event => events.push(event.type));

    await registry.getFileContent(path, { skipCache: true });
    assert.equal(document.getModifiedTime(), modifiedTime);
    assert.equal(document.getRevision(), revision);
    assert.deepEqual(events, []);

    diskContent = '其他应用写入的内容';
    modifiedTime += 1;
    await registry.getFileContent(path);
    assert.equal(document.getContent(), diskContent);
    assert.ok(events.includes('reload'));
});
