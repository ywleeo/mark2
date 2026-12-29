import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { buildDocumentContext } from '../src/modules/ai-file-task/DocumentContextBuilder.js';
import {
    createDocumentTaskAgentTools,
    parseDocumentTaskAgentTurn,
} from '../src/modules/ai-file-task/DocumentTaskAgentTools.js';
import { DocumentTaskEngine } from '../src/modules/ai-file-task/DocumentTaskEngine.js';
import { DocumentTaskSession } from '../src/modules/ai-file-task/DocumentTaskSession.js';
import { DocumentTaskResultStore } from '../src/modules/ai-file-task/DocumentTaskResultStore.js';
import { readPdfTaskSource } from '../src/modules/ai-file-task/PdfTaskSource.js';
import { readDocumentTaskInput } from '../src/modules/ai-file-task/DocumentTaskInput.js';
import { classifyDocumentTaskRequestError, getDocumentTaskErrorKey } from '../src/modules/ai-file-task/DocumentTaskErrors.js';

test('全文分块不裁剪正文，并尽量保持围栏代码块完整', () => {
    const source = `# 开头\n\n${'正文内容。'.repeat(60)}\n\n\`\`\`js\nconst value = 1;\n\`\`\`\n\n## 结尾\n最后一句。`;
    const context = buildDocumentContext(source, { targetChars: 120 });

    assert.equal(context.chunked, true);
    assert.equal(context.chunks.join(''), source);
    assert.equal(context.originalLength, source.length);
    assert.equal(context.chunks.some(chunk => chunk.includes('```js\nconst value = 1;\n```')), true);
});

/** 构造 OpenAI-compatible 工具调用响应。 */
function createToolResponse(name, args, id = 'call-1') {
    return JSON.stringify({
        choices: [{
            message: {
                content: null,
                tool_calls: [{
                    id,
                    type: 'function',
                    function: {
                        name,
                        arguments: JSON.stringify(args),
                    },
                }],
            },
        }],
    });
}

/** 记录可序列化的请求参数，并验证取消状态回调随请求传递。 */
function snapshotRequest({ isActive, ...options }) {
    assert.equal(typeof isActive, 'function');
    assert.equal(isActive(), true);
    return structuredClone(options);
}

test('文档任务只向模型暴露能力，不提供任务类型枚举', () => {
    const tools = createDocumentTaskAgentTools();
    assert.deepEqual(tools.map(tool => tool.function.name), [
        'read_current_document',
        'read_current_draft',
        'read_initial_task',
        'run_subtask',
        'propose_document_edits',
        'create_document',
    ]);
    assert.equal(JSON.stringify(tools).includes('context_scope'), false);
    assert.equal(JSON.stringify(tools).includes('synthesize'), false);
    assert.equal(JSON.stringify(tools).includes('transform'), false);
});

test('图片对话绕过文本读取，向选中模型发送图片与问题，不要求工具能力', async () => {
    const input = await readDocumentTaskInput('/docs/photo.PNG', {
        fileService: {
            readImageBase64: async () => 'fixture',
            readText: () => assert.fail('图片不能作为文本读取'),
        },
        getFileContent: () => assert.fail('图片不使用文稿的文本快照'),
    });
    const client = {
        async complete({ messages, tools, phase }) {
            assert.equal(phase, 'image');
            assert.equal(tools, undefined);
            assert.equal(messages[1].content, '之前的提问');
            assert.deepEqual(messages.at(-1).content, [
                { type: 'text', text: '图里有什么？' },
                { type: 'image_url', image_url: { url: 'data:image/png;base64,fixture' } },
            ]);
            return { content: '有一张图。' };
        },
    };
    const engine = new DocumentTaskEngine({ client });
    assert.equal(await engine.execute({
        ...input, instruction: '图里有什么？', messages: [
            { role: 'user', content: '之前的提问' },
            { role: 'assistant', content: '之前的回答' },
        ],
    }), '有一张图。');
});

test('区分本地文件打不开、图片损坏和服务商明确拒绝图片', async () => {
    await assert.rejects(readDocumentTaskInput('/docs/obsolete.txt', {
        fileService: { readText: () => { throw new Error('stream did not contain valid UTF-8'); } },
    }), { code: 'AI_FILE_FORMAT' });
    await assert.rejects(readDocumentTaskInput('/docs/photo.jpg', {
        fileService: { readImageBase64: () => { throw new Error('Operation not permitted'); } },
    }), { code: 'AI_FILE_PERMISSION' });
    assert.equal(classifyDocumentTaskRequestError('API 请求失败: 400 This model does not support image input', { hasImage: true }).code, 'AI_IMAGE_NOT_SUPPORTED');
    assert.equal(classifyDocumentTaskRequestError('Unsupported image format', { hasImage: true }).code, 'AI_IMAGE_UNREADABLE');
    assert.equal(classifyDocumentTaskRequestError('HTTP 413 Payload too large', { hasImage: true }).code, 'AI_IMAGE_TOO_LARGE');
    assert.equal(getDocumentTaskErrorKey(new Error('internal diagnostic')), 'aiFileTask.error.sendFailed');
});

test('本轮任务的主请求和子任务复用发送时选中的模型', async () => {
    const modelSlot = { providerId: 'router', model: 'selected-model' };
    const phases = [];
    const client = {
        complete() { assert.fail('不能回落到实时模型设置'); },
        forTask(slot) {
            assert.deepEqual(slot, modelSlot);
            return {
                async complete({ phase }) {
                    phases.push(phase);
                    if (phases.length === 1) {
                        return { rawBody: createToolResponse('run_subtask', { objective: '分析文档' }) };
                    }
                    return { content: '完成', rawBody: '{"choices":[{"message":{"content":"完成"}}]}' };
                },
            };
        },
    };
    const engine = new DocumentTaskEngine({ client });
    assert.equal(await engine.execute({ instruction: '分析', modelSlot }), '完成');
    assert.deepEqual(phases, ['agent', 'subtask', 'agent']);
});

test('文档任务由模型主动读取资料，当前用户任务始终位于初始请求末尾', async () => {
    const calls = [];
    const client = {
        async complete(options) {
            calls.push(snapshotRequest(options));
            if (calls.length === 1) {
                const body = createToolResponse('read_current_document', { offset: 0, max_chars: 24000 });
                return { content: '', rawBody: body };
            }
            return { content: '根据文章内容生成的结尾。', rawBody: '{"choices":[{"message":{"content":"根据文章内容生成的结尾。"}}]}' };
        },
    };
    const engine = new DocumentTaskEngine({ client });
    const result = await engine.execute({
        filePath: '/docs/story.md',
        fileContent: '这是整篇文章的真实正文。',
        currentResult: '上一次工作稿',
        initialInstruction: '最初任务',
        instruction: '最后还能加什么内容，做一个结束',
    });

    assert.equal(result, '根据文章内容生成的结尾。');
    assert.equal(calls[0].messages.at(-1).content.endsWith('最后还能加什么内容，做一个结束'), true);
    assert.equal(calls[0].messages.some(message => message.content?.includes('真实正文')), false);
    assert.match(calls[1].messages.at(-1).content, /真实正文/);
});

test('模型可以自行规划子任务并在后续调用中综合结果', async () => {
    const calls = [];
    const client = {
        async complete(options) {
            calls.push(snapshotRequest(options));
            if (options.phase === 'subtask') {
                return { content: '子任务发现', rawBody: '{"choices":[{"message":{"content":"子任务发现"}}]}' };
            }
            if (calls.filter(call => call.phase === 'agent').length === 1) {
                return {
                    content: '',
                    rawBody: createToolResponse('run_subtask', { objective: '分析结尾方向', context: '文章摘要' }),
                };
            }
            return { content: '综合后的最终结果', rawBody: '{"choices":[{"message":{"content":"综合后的最终结果"}}]}' };
        },
    };
    const result = await new DocumentTaskEngine({ client }).execute({
        filePath: '/docs/story.md',
        fileContent: '正文',
        instruction: '完成结尾',
    });

    assert.equal(result, '综合后的最终结果');
    assert.equal(calls.some(call => call.phase === 'subtask'), true);
    assert.equal(calls.at(-1).messages.some(message => message.role === 'tool' && message.content === '子任务发现'), true);
});

test('模型可以自主创建新文档并获得真实执行结果', async () => {
    const calls = [];
    const created = [];
    const client = {
        async complete(options) {
            if (options.phase === 'create-authorization') return { content: '{"allow":true}' };
            calls.push(snapshotRequest(options));
            if (calls.length === 1) {
                return {
                    content: '',
                    rawBody: createToolResponse('create_document', {
                        filename: '修改意见.md',
                        content: '# 修改意见\n\n- 调整结尾',
                    }),
                };
            }
            return { content: '已创建新文档。', rawBody: '{"choices":[{"message":{"content":"已创建新文档。"}}]}' };
        },
    };
    const result = await new DocumentTaskEngine({ client }).execute({
        filePath: '/docs/story.md',
        fileContent: '正文',
        currentResult: '- 调整结尾',
        instruction: '把这些意见写到新文档里',
        createDocument: async (document) => {
            created.push(document);
            return { path: 'untitled://修改意见.md' };
        },
    });

    assert.equal(result, '已创建新文档。');
    assert.deepEqual(created, [{ filename: '修改意见.md', content: '# 修改意见\n\n- 调整结尾' }]);
    assert.match(calls[1].messages.at(-1).content, /untitled:\/\/修改意见\.md/);
});

test('旧创建任务和助手建议不能让 hi 自动创建新文档，拒绝后只回复当前消息', async () => {
    const created = [];
    const requests = [];
    let agentCalls = 0;
    const engine = new DocumentTaskEngine({ client: {
        async complete(options) {
            requests.push(snapshotRequest(options));
            if (options.phase === 'create-authorization') return { content: '{"allow":false}' };
            agentCalls += 1;
            if (agentCalls <= 2) return {
                content: '', rawBody: createToolResponse('create_document', { filename: '旧任务.md', content: '当前文档' }),
            };
            return { content: '你好！', rawBody: '{}' };
        },
    } });
    const result = await engine.execute({
        filePath: '/docs/card.md', fileContent: '当前文档', instruction: 'hi',
        messages: [{ role: 'user', content: '创建卡片文档' }, { role: 'assistant', content: '已创建。要不要再生成另一个版本？' }],
        createDocument: async document => { created.push(document); },
    });
    assert.equal(result, '你好！');
    assert.deepEqual(created, []);
    assert.equal(requests.filter(request => request.phase === 'create-authorization').length, 1);
    assert.equal(JSON.parse(requests.at(-1).messages.at(-1).content).ok, false);
});

test('工具调用解析不从正文猜测模型决策', () => {
    const turn = parseDocumentTaskAgentTurn(createToolResponse('read_current_draft', { offset: 2, max_chars: 10 }));
    assert.equal(turn.toolCalls[0].name, 'read_current_draft');
    assert.deepEqual(turn.toolCalls[0].args, { offset: 2, max_chars: 10 });
    assert.equal(parseDocumentTaskAgentTurn('{"choices":[{"message":{"content":"直接回答"}}]}'), null);
});

test('关闭或重新打开面板后，旧文档任务会话立即失效', () => {
    const session = new DocumentTaskSession();
    const first = session.begin('/tmp/first.md');
    assert.equal(session.isCurrent(first), true);

    session.cancel();
    assert.equal(session.isCurrent(first), false);

    const second = session.begin('/tmp/second.md');
    assert.equal(session.isCurrent(second), true);
    assert.equal(second.sourcePath, '/tmp/second.md');
});

test('状态栏 AI 按钮重复点击可切换工作稿侧栏显隐', async () => {
    const [sidebarSource, bootstrapSource] = await Promise.all([
        readFile(new URL('../src/modules/ai-file-task/AiFileTaskSidebar.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/app/appBootstrap.js', import.meta.url), 'utf8'),
    ]);

    assert.match(sidebarSource, /toggle\(\{ path \} = \{\}\)/);
    assert.match(sidebarSource, /if \(this\.isVisible\)[\s\S]*this\.close\(\)/);
    assert.match(sidebarSource, /this\.open\(\{ path \}\)/);
    assert.match(bootstrapSource, /onAiDocumentTask: \(path\) => aiFileTaskSidebar\.toggle\(\{ path \}\)/);
});

test('AI 文档任务开始时将源文档固定为独立 file tab', async () => {
    const [sidebarSource, bootstrapSource] = await Promise.all([
        readFile(new URL('../src/modules/ai-file-task/AiFileTaskSidebar.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/app/appBootstrap.js', import.meta.url), 'utf8'),
    ]);

    assert.match(sidebarSource, /this\.pinDocument\?\.\(task\.sourcePath\)/);
    assert.match(sidebarSource, /this\.onTaskStateChange\?\.\(task\.sourcePath, 'working'\)/);
    assert.match(sidebarSource, /this\.onTaskStateChange\?\.\(task\.sourcePath, 'done'\)/);
    assert.match(bootstrapSource, /pinDocument: \(path\) => documentManager\?\.pinDocument\?\.\(path, \{ activate: false \}\)/);
    assert.match(bootstrapSource, /onTaskStateChange: \(path, state\) => appState\.getTabManager\(\)\?\.setAiTaskState\?\.\(path, state\)/);
    assert.match(bootstrapSource, /createTabSidebarStateController\([\s\S]*getOpen: \(path\) => aiFileTaskSidebar\.isOpenForTab\(path\)/);
});

/** 创建可在多个仓库实例间共享的内存存储。 */
function createMemoryStore() {
    const values = new Map();
    return {
        get(key, fallback) {
            return values.has(key) ? structuredClone(values.get(key)) : fallback;
        },
        set(key, value) {
            values.set(key, structuredClone(value));
            return true;
        },
    };
}

test('AI 文档任务回答按文档持久化，并恢复原始 Markdown 和指令', () => {
    const storage = createMemoryStore();
    const firstStore = new DocumentTaskResultStore({ store: storage });
    firstStore.set('/docs/story.md', {
        content: '## 评价\n\n- 结构清晰',
        initialInstruction: '评价当前文章',
        lastInstruction: '把建议写得更具体',
        previousContent: '## 评价\n\n- 尚可',
        filename: 'story-review.md',
    });

    const restored = new DocumentTaskResultStore({ store: storage }).get('/docs/story.md');
    assert.equal(restored.content, '## 评价\n\n- 结构清晰');
    assert.equal(restored.initialInstruction, '评价当前文章');
    assert.equal(restored.lastInstruction, '把建议写得更具体');
    assert.equal(restored.previousContent, '## 评价\n\n- 尚可');
    assert.equal(restored.filename, 'story-review.md');
    assert.equal(new DocumentTaskResultStore({ store: storage }).get('/docs/other.md'), null);
});

test('AI 文档任务回答存储按最近使用顺序淘汰旧文档', () => {
    const storage = createMemoryStore();
    const resultStore = new DocumentTaskResultStore({ store: storage, maxEntries: 2 });
    resultStore.set('/docs/a.md', { content: 'A' });
    resultStore.set('/docs/b.md', { content: 'B' });
    resultStore.set('/docs/a.md', { content: 'A2' });
    resultStore.set('/docs/c.md', { content: 'C' });

    assert.equal(resultStore.get('/docs/a.md').content, 'A2');
    assert.equal(resultStore.get('/docs/b.md'), null);
    assert.equal(resultStore.get('/docs/c.md').content, 'C');
});

test('新文档任务开始时可删除已持久化的旧回答', () => {
    const storage = createMemoryStore();
    const resultStore = new DocumentTaskResultStore({ store: storage });
    resultStore.set('/docs/story.md', { content: '旧回答', instruction: '旧指令' });

    assert.equal(resultStore.remove('/docs/story.md'), true);
    assert.equal(resultStore.get('/docs/story.md'), null);
});

/** Provides a PDF.js-shaped source with an instrumented page reader. */
function mockPdf(total, readPages, itemsForPage) {
    return {
        numPages: total,
        async getPage(number) {
            readPages.push(number);
            return {
                pageNumber: number,
                getTextContent: async () => ({ items: itemsForPage(number) }),
            };
        },
    };
}

test('PDF 只读取当前页或指定的前 N 页，保留页码并限制在实际页数内', async () => {
    const readPages = [];
    const pdf = mockPdf(4, readPages, number => [{ str: `Content ${number}`, hasEOL: true }]);
    const options = { readPreview: (_path, selection) => readPdfTaskSource(pdf, {
        currentPage: 3,
        ...selection,
    }) };
    const current = await readDocumentTaskInput('/book.pdf', options);
    assert.deepEqual(readPages.splice(0), [3]);
    assert.match(current.fileContent, /PDF page 3\n\nContent 3/);
    assert.equal(current.readOnly, true);

    const first = await readDocumentTaskInput('/book.pdf', { ...options, preview: { firstPages: 2 } });
    assert.deepEqual(readPages.splice(0), [1, 2]);
    assert.match(first.fileContent, /1–2 of 4/);
    assert.doesNotMatch(first.fileContent, /Content [34]/);

    await readDocumentTaskInput('/book.pdf', { ...options, preview: { firstPages: 10 } });
    assert.deepEqual(readPages, [1, 2, 3, 4]);
});

test('扫描页在文字模式明确反馈，图像模式传递有页码的图像及可读正文', async () => {
    const readPages = [];
    const pdf = mockPdf(2, readPages, number => number === 1 ? [] : [{ str: 'Chart appendix' }]);
    await assert.rejects(readPdfTaskSource(pdf, { currentPage: 1 }), { code: 'AI_PDF_NO_TEXT' });

    const source = await readPdfTaskSource(pdf, {
        firstPages: 2,
        visual: true,
        renderImage: async page => `data:image/jpeg;base64,page${page.pageNumber}`,
    });
    const engine = new DocumentTaskEngine({
        client: {
            async complete({ messages, phase, tools }) {
                assert.equal(phase, 'image');
                assert.equal(tools, undefined);
                const content = messages.at(-1).content;
                assert.match(content[1].text, /Chart appendix/);
                assert.deepEqual(content.slice(2), [
                    { type: 'text', text: 'PDF page 1' },
                    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,page1' } },
                    { type: 'text', text: 'PDF page 2' },
                    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,page2' } },
                ]);
                return { content: 'Result' };
            },
        },
    });
    assert.equal(await engine.execute({ ...source, instruction: 'Describe the chart' }), 'Result');
});

test('只读来源不提供原文修改工具', () => {
    const tools = createDocumentTaskAgentTools({ readOnly: true });
    assert.equal(tools.some(tool => tool.function.name === 'propose_document_edits'), false);
});

test('流式和普通错误区分认证、权限和明确的服务商提示，只保留状态码', () => {
    for (const [status, detail, code, key] of [
        [401, 'unauthorized', 'AI_PROVIDER_CREDENTIALS', 'aiFileTask.error.providerCredentials'],
        [403, 'forbidden', 'AI_PROVIDER_FORBIDDEN', 'aiFileTask.error.providerForbidden'],
        [403, 'invalid_api_key', 'AI_PROVIDER_CREDENTIALS', 'aiFileTask.error.providerCredentials'],
        [403, 'insufficient_balance', 'AI_PROVIDER_BALANCE', 'ai.error.insufficientBalance'],
        [403, 'model_not_found', 'AI_MODEL_UNAVAILABLE', 'ai.error.modelUnavailable'],
        [429, 'rate_limit', 'AI_PROVIDER_LIMIT', 'aiFileTask.error.providerLimit'],
    ]) {
        const body = JSON.stringify({ error: { code: detail, message: 'fixture-private-text' } });
        for (const err of [
            classifyDocumentTaskRequestError(new Error('API 请求失败: ' + status + ' ' + body)),
            classifyDocumentTaskRequestError(body, { status }),
        ]) {
            assert.equal(err.status, status);
            assert.equal(err.code, code);
            assert.equal(getDocumentTaskErrorKey(err), key);
            assert.ok(!JSON.stringify(err).includes('fixture-private-text'));
            assert.equal(err.message, code);
        }
    }
});
