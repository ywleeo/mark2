/** 全文翻译按真实 Markdown 节点执行，本地替身可逐个控制模型响应。 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { EditorState } from '@tiptap/pm/state';
import { createMarkdownParser, createMarkdownSerializer } from '../src/modules/markdownPipeline.js';
import { allowTranslationWrite, acquireTranslationEditLock, isTranslationEditLocked, observeTranslationEditLock } from '../src/features/aiWriting/TranslationEditLock.js';
import { buildDocumentTranslationTransaction, resolveTranslationInsertionPosition } from '../src/features/aiWriting/TranslationInsertion.js';
import { selectionRewritePluginKey } from '../src/features/aiWriting/SelectionRewritePlugin.js';
import { TranslationBatchSizeError } from '../src/modules/translator/translationBatch.js';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';

const imports = registerHooks({
    /** 隔离字典和在线 AI 请求，保留真实状态插件及 Markdown 读写。 */
    resolve(specifier, context, nextResolve) {
        if (!context.parentURL?.endsWith('/SelectionRewriteManager.js')) return nextResolve(specifier, context);
        const doubles = {
            '../../i18n/index.js': 'data:text/javascript,export const t = (key, params) => JSON.stringify({ key, ...params });',
            '../../modules/translator/translator.js': 'data:text/javascript,export const translateBatch = (texts, context, language) => globalThis.mockDocumentTranslation(texts, context, language); export const translate = (text, context, language) => globalThis.mockDocumentTranslation(text, context, language);',
        };
        if (specifier === './AiWritingService.js') {
            const builders = new URL('../src/features/aiWriting/AiWritingBuilders.js', import.meta.url).href;
            const source = `export { buildSelectionRewriteContext } from ${JSON.stringify(builders)};
                export const requestSelectionRewrite = () => { throw new Error('Unexpected rewrite'); };`;
            return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
        }
        if (doubles[specifier]) return { url: doubles[specifier], shortCircuit: true };
        return nextResolve(specifier, context);
    },
});
const { SelectionRewriteManager } = await import('../src/features/aiWriting/SelectionRewriteManager.js')
    .finally(() => imports.deregister());

/** 用真实解析器、事务和状态插件连接翻译任务；模型响应由各用例释放。 */
function fixture(t, source) {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const serializer = createMarkdownSerializer(schema);
    const requests = [];
    const writes = [];
    globalThis.mockDocumentTranslation = (texts, context, language) => new Promise((resolve, reject) =>
        requests.push({ texts, context, language, resolve, reject }));
    const editor = {
        state: null,
        /** 安装实际的进度装饰插件。 */
        registerPlugin(plugin) {
            this.state = EditorState.create({ doc: parser.parse(source), plugins: [plugin] });
        },
    };
    editor.view = {
        get state() { return editor.state; },
        /** 通过真实 ProseMirror 事务推进文档和装饰。 */
        dispatch(transaction) { editor.state = editor.state.apply(transaction); },
        focus() {},
    };
    const manager = new SelectionRewriteManager({
        editor,
        getMarkdown: () => serializer.serialize(editor.state.doc),
        serializeMarkdown: doc => serializer.serialize(doc),
        /** 选区译文沿用同一种容器，插在选区终点所在顶层块后。 */
        insertTranslationAfterRange(from, to, translation, targetLanguage) {
            return this.insertDocumentTranslations([{
                insertAt: resolveTranslationInsertionPosition(editor.state.doc, to), translation, targetLanguage,
            }]);
        },
        /** 使用产品的事务构建器，将整批译文一次写入。 */
        insertDocumentTranslations(entries) {
            const result = buildDocumentTranslationTransaction(editor.state, entries, text => parser.parse(text));
            if (!result) return null;
            const { transaction, ...insertion } = result;
            editor.view.dispatch(transaction);
            writes.push(entries.map(entry => entry.translation));
            return insertion;
        },
    });
    manager.setup();
    t.after(() => {
        manager.destroy();
        delete globalThis.mockDocumentTranslation;
    });
    return { manager, editor, requests, writes,
        status: () => JSON.parse(selectionRewritePluginKey.getState(editor.state).message),
        markdown: () => serializer.serialize(editor.state.doc) };
}

/** 让模型 Promise 的续体完成，再检查是否发出下一次请求。 */
async function flush() {
    await new Promise(resolve => setImmediate(resolve));
}

test('全文一次发送多段并成批写入，保持标题、列表和行内标记', async t => {
    const source = '# Title\n\n**First** paragraph.\n\n- List item\n\n| A |\n| --- |\n| Cell |\n\n```js\nconst x = 1;\n```';
    const { manager, editor, requests, writes, status, markdown } = fixture(t, source);
    assert.equal(manager.executeForCurrentSelection('translate', 'zh-CN'), true);
    assert.equal(manager.executeForDocument(), false);
    assert.deepEqual(requests.map(request => request.texts), [['Title', '**First** paragraph.', 'List item', '| A |\n| --- |\n| Cell |']]);
    assert.deepEqual(status(), { key: 'aiWriting.translateDocumentProgress', current: '1–4', total: 4 });
    const decorations = manager.plugin.props.decorations(editor.state).find();
    assert.equal(decorations.length, 1);
    assert.equal(decorations[0].from, decorations[0].to);
    assert.equal(selectionRewritePluginKey.getState(editor.state).scope, 'document');
    assert.equal(requests[0].language, 'zh-CN');
    requests[0].resolve(['标题', '第一段。', '列表条目', '| 标题 |\n| --- |\n| 单元格 |']);
    await flush();
    assert.match(markdown(), /^# Title\n\n::: translation zh-CN\n\n标题/);
    assert.match(markdown(), /\*\*First\*\* paragraph\.\n\n::: translation zh-CN\n\n第一段。/);
    assert.deepEqual(writes, [['标题', '第一段。', '列表条目', '| 标题 |\n| --- |\n| 单元格 |']]);
    assert.equal(requests.length, 1);
    assert.deepEqual(status(), { key: 'aiWriting.translateDocumentDone', total: 4 });
    const saved = markdown();
    const reopened = createMarkdownParser(createMarkdownTestSchema()).parse(saved);
    assert.equal(reopened.child(4).firstChild.lastChild.attrs.targetLanguage, 'zh-CN');
    assert.match(saved, /\| Cell \|[\s\S]+\| 单元格 \|[\s\S]+const x = 1;/);
});

test('批量输出不完整时拆小重试，停止或失败后保留已完成的批次', async t => {
    const { manager, requests, writes, status } = fixture(t, 'First\n\nSecond');
    manager.executeForDocument();
    requests[0].reject(new TranslationBatchSizeError('Output truncated'));
    await flush();
    assert.deepEqual(requests[1].texts, ['First']);
    assert.equal(requests[1].context.after, 'Second');
    requests[1].resolve(['第一']);
    await flush();
    manager.cancel();
    requests[2].resolve(['已停止的结果']);
    await flush();
    assert.deepEqual(writes, [['第一']]);
    manager.executeForDocument();
    assert.deepEqual(requests[3].texts, ['Second']);
    assert.equal(requests[3].context.before, 'First');
    assert.deepEqual(requests[3].context.referenceTranslations, [{ source: 'First', translation: '第一' }]);
    requests[3].reject(new Error('服务暂不可用'));
    await flush();
    assert.deepEqual(status(), { key: 'aiWriting.translateDocumentInterrupted', completed: 1, total: 2, reason: '服务暂不可用' });
    manager.executeForDocument();
    requests[4].resolve(['第二']);
    await flush();
    assert.deepEqual(writes, [['第一'], ['第二']]);
});

test('选区翻译附带原文前后文和章节标题，同时只插入目标译文', async t => {
    const { manager, editor, requests, markdown } = fixture(t,
        '# Crossings\n\nMara handed the watch to Jo.\n\nShe wound it.\n\nThe watch began to tick.');
    const doc = editor.state.doc;
    let target;
    doc.descendants((node, position) => {
        if (node.isTextblock && node.textContent === 'She wound it.') {
            target = { from: position + 1, to: position + node.nodeSize - 1 };
        }
    });
    assert.equal(manager.executeForSelectionRange('translate', target, 'zh-CN'), true);
    assert.equal(requests[0].texts, 'She wound it.');
    assert.equal(requests[0].language, 'zh-CN');
    assert.match(requests[0].context.before, /Mara handed the watch to Jo/);
    assert.match(requests[0].context.after, /The watch began to tick/);
    assert.equal(requests[0].context.outline, '# Crossings');
    requests[0].resolve('她给表上了发条。');
    await flush();
    assert.match(markdown(), /She wound it\.\n\n::: translation zh-CN\n\n她给表上了发条。/);
    assert.match(markdown(), /:::\n\nThe watch began to tick\./);
    assert.equal(requests.length, 1);
});

test('外部内容同步会停止后续插入，离开文档会忽略迟到的错误', async t => {
    const { manager, editor, requests, writes, status } = fixture(t, 'First\n\nSecond');
    manager.executeForDocument();
    editor.view.dispatch(allowTranslationWrite(editor.state.tr.insertText('Edited ', 1)));
    requests[0].resolve(['第一', '第二']);
    await flush();
    assert.equal(status().key, 'aiWriting.translateDocumentInterrupted');
    assert.equal(requests.length, 1);
    assert.deepEqual(writes, []);
    manager.executeForDocument();
    assert.deepEqual(requests[1].texts, ['Edited First', 'Second']);
    manager.cancel({ discardDocumentProgress: true });
    requests[1].reject(new Error('Old error'));
    await flush();
    assert.equal(selectionRewritePluginKey.getState(editor.state).status, 'idle');
    assert.deepEqual(writes, []);
});

test('更换目标语言时，不沿用已暂停作业的段落位置或参考译文', async t => {
    const { manager, requests, markdown } = fixture(t, 'First\n\nSecond');
    assert.equal(manager.executeForDocument('ja'), true);
    assert.equal(requests[0].language, 'ja');
    requests[0].reject(new TranslationBatchSizeError());
    await flush();
    assert.equal(requests[1].language, 'ja');
    requests[1].resolve(['最初']);
    await flush();
    manager.cancel();

    assert.equal(manager.executeForDocument('es'), true);
    assert.deepEqual(requests[3].texts, ['First', 'Second']);
    assert.equal(requests[3].language, 'es');
    assert.deepEqual(requests[3].context.referenceTranslations, []);
    requests[3].resolve(['Primero', 'Segundo']);
    await flush();
    assert.match(markdown(), /::: translation ja/);
    assert.match(markdown(), /::: translation es/);
});

test('全文重译合并同语种译文，保留其他语言，并在缩短旧块后正确处理下一批', async t => {
    const { manager, requests, markdown } = fixture(t, [
        '# Source title',
        '::: translation en\n\nVery long first translation.\n\n:::',
        '::: translation ja\n\n題名\n\n:::',
        '::: translation en\n\nVery long duplicate.\n\n:::',
        'Another source.',
        '::: translation en\n\nPrevious second translation.\n\n:::',
    ].join('\n\n'));
    assert.equal(manager.executeForDocument('en'), true);
    requests[0].reject(new TranslationBatchSizeError());
    await flush();
    requests[1].resolve(['Title']);
    await flush();
    assert.deepEqual(requests[2].texts, ['Another source.']);
    requests[2].resolve(['Second']);
    await flush();
    const saved = markdown();
    assert.equal((saved.match(/::: translation en/g) || []).length, 2);
    assert.doesNotMatch(saved, /Very long|Previous second/);
    assert.match(saved, /::: translation ja\n\n題名/);
    assert.match(saved, /Another source\.\n\n::: translation en\n\nSecond/);
});

test('表格批次拒绝行列不匹配的模型结果，保留完整原文', async t => {
    const { manager, requests, markdown, status } = fixture(t, '| 項目 | 件数 |\n| :--- | ---: |\n| 配信 | 3 |');
    assert.equal(manager.executeForDocument('en'), true);
    requests[0].resolve(['| Item |\n| --- |\n| Dispatch |']);
    await flush();
    assert.equal(status().key, 'aiWriting.translateDocumentInterrupted');
    assert.doesNotMatch(markdown(), /::: translation/);
    assert.match(markdown(), /\| 配信 \| 3 \|/);
});

test('译文表格沿用原表的列对齐', async t => {
    const { manager, editor, requests } = fixture(t, '| 項目 | 件数 |\n| :--- | ---: |\n| 配信 | 3 |');
    assert.equal(manager.executeForDocument('en'), true);
    requests[0].resolve(['| Item | Count |\n| --- | --- |\n| Delivery | 3 |']);
    await flush();
    const original = editor.state.doc.firstChild;
    const translated = editor.state.doc.lastChild.firstChild;
    assert.equal(translated.type.name, 'table');
    assert.equal(translated.firstChild.firstChild.attrs.markdownAlignment, original.firstChild.firstChild.attrs.markdownAlignment);
    assert.equal(translated.firstChild.lastChild.attrs.markdownAlignment, 'right');
    assert.equal(translated.lastChild.firstChild.textContent, 'Delivery');
});

test('全文翻译期间阻挡普通编辑，只写入译文，停止和完成后恢复编辑', async t => {
    const { manager, editor, requests, markdown } = fixture(t, 'First\n\nSecond');
    assert.equal(manager.executeForDocument('en'), true);
    assert.equal(manager.plugin.props.editable(editor.state), false);
    editor.view.dispatch(editor.state.tr.insertText('Blocked ', 1));
    assert.doesNotMatch(markdown(), /Blocked/);
    manager.cancel();
    assert.equal(manager.plugin.props.editable(editor.state), true);
    requests[0].resolve(['Stale', 'Stale']);
    await flush();
    assert.doesNotMatch(markdown(), /Stale/);

    assert.equal(manager.executeForDocument('en'), true);
    requests[1].resolve(['First translation', 'Second translation']);
    await flush();
    assert.match(markdown(), /First translation/);
    assert.equal(manager.plugin.props.editable(editor.state), true);
    editor.view.dispatch(editor.state.tr.insertText('Allowed ', 1));
    assert.match(markdown(), /^Allowed /);
});

test('共享文档的翻译锁只有一个持有者，所有订阅视图同步解锁', () => {
    const document = {};
    const secondDocument = {};
    const updates = [];
    const unsubscribe = observeTranslationEditLock(document, locked => updates.push(locked));
    const release = acquireTranslationEditLock(document);
    assert.equal(isTranslationEditLocked(document), true);
    assert.equal(isTranslationEditLocked(secondDocument), false);
    assert.equal(acquireTranslationEditLock(document), null);
    release();
    release();
    assert.equal(isTranslationEditLocked(document), false);
    assert.deepEqual(updates, [true, false]);
    unsubscribe();
});
