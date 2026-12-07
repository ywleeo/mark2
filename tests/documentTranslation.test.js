/** 全文翻译按真实 Markdown 节点执行，本地替身可逐个控制模型响应。 */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { EditorState } from '@tiptap/pm/state';
import { createMarkdownParser, createMarkdownSerializer } from '../src/modules/markdownPipeline.js';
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
            '../../modules/translator/translator.js': 'data:text/javascript,export const translateBatch = (texts, context) => globalThis.mockDocumentTranslation(texts, context); export const translate = (text, context) => globalThis.mockDocumentTranslation(text, context);',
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
    globalThis.mockDocumentTranslation = (texts, context) => new Promise((resolve, reject) =>
        requests.push({ texts, context, resolve, reject }));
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
        insertTranslationAfterRange(from, to, translation) {
            return this.insertDocumentTranslations([{
                insertAt: resolveTranslationInsertionPosition(editor.state.doc, to), translation,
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
    const { manager, requests, writes, status, markdown } = fixture(t, source);
    assert.equal(manager.executeForCurrentSelection('translate'), true);
    assert.equal(manager.executeForDocument(), false);
    assert.deepEqual(requests.map(request => request.texts), [['Title', '**First** paragraph.', 'List item']]);
    assert.deepEqual(status(), { key: 'aiWriting.translateDocumentProgress', current: '1–3', total: 3 });
    requests[0].resolve(['标题', '第一段。', '列表条目']);
    await flush();
    assert.match(markdown(), /^# Title\n\n<div class="mark2-translation">\n\n标题/);
    assert.match(markdown(), /\*\*First\*\* paragraph\.\n\n<div class="mark2-translation">\n\n第一段。/);
    assert.deepEqual(writes, [['标题', '第一段。', '列表条目']]);
    assert.equal(requests.length, 1);
    assert.deepEqual(status(), { key: 'aiWriting.translateDocumentDone', total: 3 });
    const saved = markdown();
    const reopened = createMarkdownParser(createMarkdownTestSchema()).parse(saved);
    assert.equal(reopened.child(4).firstChild.lastChild.attrs.class, 'mark2-translation');
    assert.match(saved, /\| Cell \|[\s\S]+const x = 1;/);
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
    assert.equal(manager.executeForSelectionRange('translate', target), true);
    assert.equal(requests[0].texts, 'She wound it.');
    assert.match(requests[0].context.before, /Mara handed the watch to Jo/);
    assert.match(requests[0].context.after, /The watch began to tick/);
    assert.equal(requests[0].context.outline, '# Crossings');
    requests[0].resolve('她给表上了发条。');
    await flush();
    assert.match(markdown(), /She wound it\.\n\n<div class="mark2-translation">\n\n她给表上了发条。/);
    assert.match(markdown(), /<\/div><!-- \/mark2-translation -->\n\nThe watch began to tick\./);
    assert.equal(requests.length, 1);
});

test('等待结果时编辑文档会停止后续插入，离开文档会忽略迟到的错误', async t => {
    const { manager, editor, requests, writes, status } = fixture(t, 'First\n\nSecond');
    manager.executeForDocument();
    editor.view.dispatch(editor.state.tr.insertText('Edited ', 1));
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
