import assert from 'node:assert/strict';
import test from 'node:test';
import {
    createWritingIdeasTool,
    createWritingIdeasToolChoice,
    parseWritingIdeasToolResponse,
} from '../src/features/aiWriting/WritingIdeasTool.js';
import { getForcedToolCallCompatibility } from '../src/modules/ai-assistant/providerCompatibility.js';
import { PROVIDER_PRESETS } from '../src/modules/ai-assistant/providerPresets.js';
import { buildWritingIdeasRequestBody, buildSelectionRewriteRequestBody } from '../src/features/aiWriting/AiWritingBuilders.js';
import { buildCompletionPrompts } from '../src/features/inlineCompletion/CompletionPromptBuilder.js';
import { trackWritingIdeasActivity } from '../src/features/aiWriting/WritingIdeasActivity.js';

/**
 * 构造五条符合 function schema 的灵感。
 * @returns {Array<{type:string,text:string,why:string}>} 灵感列表
 */
function createIdeas() {
    return [
        { type: 'angle', text: '换一个叙事视角', why: '让上下文产生反差' },
        { type: 'example', text: '补充一个具体场景', why: '让观点更可感' },
        { type: 'structure', text: '先补问题再给答案', why: '延续现有节奏' },
        { type: 'question', text: '追问一个反常细节', why: '保留未解决的冲突' },
        { type: 'title', text: '把小节标题改为疑问句', why: '强化阅读动机' },
    ];
}

/**
 * 构造 OpenAI-compatible function call 响应。
 * @param {unknown} args - function arguments
 * @returns {string} API 响应体
 */
function createToolResponse(args) {
    return JSON.stringify({
        choices: [{
            message: {
                content: null,
                tool_calls: [{
                    id: 'call-writing-ideas',
                    type: 'function',
                    function: {
                        name: 'submit_writing_ideas',
                        arguments: JSON.stringify(args),
                    },
                }],
            },
        }],
    });
}

test('Ideas 通过强制 function call 约束结构化输出', () => {
    const tool = createWritingIdeasTool();
    const choice = createWritingIdeasToolChoice();

    assert.equal(tool.function.name, 'submit_writing_ideas');
    assert.match(tool.function.parameters.properties.ideas.description, /恰好 5 条/);
    assert.equal('minItems' in tool.function.parameters.properties.ideas, false);
    assert.deepEqual(choice, {
        type: 'function',
        function: { name: 'submit_writing_ideas' },
    });
});

test('DeepSeek V4 Ideas 关闭 thinking 以保留强制工具调用', () => {
    const deepSeekProvider = PROVIDER_PRESETS.find(provider => provider.id === 'deepseek');
    const flashCompatibility = getForcedToolCallCompatibility(deepSeekProvider, 'deepseek-v4-flash');

    assert.deepEqual(deepSeekProvider.models, ['deepseek-v4-flash', 'deepseek-v4-pro']);
    assert.equal(flashCompatibility.baseUrl, 'https://api.deepseek.com/beta');
    assert.equal(flashCompatibility.strictToolSchema, true);
    assert.deepEqual(flashCompatibility.body, { thinking: { type: 'disabled' } });
    assert.equal(createWritingIdeasTool({ strict: true }).function.strict, true);
    assert.equal(
        getForcedToolCallCompatibility(deepSeekProvider, 'deepseek-v4-pro-0813').strictToolSchema,
        true,
    );
    assert.deepEqual(
        getForcedToolCallCompatibility(PROVIDER_PRESETS[0], 'gpt-5.4'),
        {
            baseUrl: 'https://api.openai.com/v1',
            body: {},
            strictToolSchema: false,
        },
    );
});

test('Ideas 只从 function arguments 读取并校验五条结果', () => {
    const parsed = parseWritingIdeasToolResponse(createToolResponse({ ideas: createIdeas() }));

    assert.equal(parsed.length, 5);
    assert.equal(parsed[0].text, '换一个叙事视角');
    assert.equal(parsed[0].type, 'angle');
});

test('Ideas 不再从 message content 解析自由文本或 JSON', () => {
    const response = JSON.stringify({
        choices: [{
            message: {
                content: JSON.stringify(createIdeas()),
                tool_calls: [],
            },
        }],
    });

    assert.deepEqual(parseWritingIdeasToolResponse(response), []);
});

test('Ideas 拒绝缺少条目或字段不合法的 function arguments', () => {
    const missingItem = createIdeas().slice(0, 4);
    const invalidType = createIdeas();
    invalidType[0] = { ...invalidType[0], type: 'unknown' };

    assert.deepEqual(parseWritingIdeasToolResponse(createToolResponse({ ideas: missingItem })), []);
    assert.deepEqual(parseWritingIdeasToolResponse(createToolResponse({ ideas: invalidType })), []);
});

test('英文文稿给出灵感及理由的语言，展开保留英文原始选区', () => {
    const selectedText = 'She had one bag, and the lighthouse was still dark.';
    const request = buildWritingIdeasRequestBody({ selectedText }, {
        model: 'fixture', temperature: 0.5,
        compatibility: { strictToolSchema: true, body: { thinking: { type: 'disabled' } } },
    });
    assert.match(request.messages[0].content, /natural language of the source prose/);
    assert.ok(request.messages[1].content.includes(selectedText));
    const fields = request.tools[0].function.parameters.properties.ideas.items.properties;
    assert.match(fields.text.description, /language of the source prose/);
    assert.match(fields.why.description, /language of the source prose/);
    const completion = buildCompletionPrompts({ sourceSelection: selectedText }, { lengthHint: 'a paragraph', ideaText: '追查光源' });
    assert.match(completion.systemPrompt, /optional ideas do not determine/);
    assert.ok(completion.userPrompt.includes(`<SourceSelection>\n${selectedText}\n</SourceSelection>`));
    const rewrite = buildSelectionRewriteRequestBody({ mode: 'polish', model: 'fixture', userPrompt: selectedText });
    assert.match(rewrite.messages[0].content, /natural language of the source prose/);
});

test('灵感活动持续到最后一个片段后的静默阈值，恢复输出后重新活动', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const states = [];
    const activity = trackWritingIdeasActivity(state => states.push(state), 12);
    assert.deepEqual(states, []);
    t.mock.timers.tick(12);
    activity.receive();
    t.mock.timers.tick(9);
    activity.receive();
    t.mock.timers.tick(9);
    assert.deepEqual(states, ['quiet', 'streaming']);
    t.mock.timers.tick(3);
    activity.receive();
    assert.deepEqual(states, ['quiet', 'streaming', 'quiet', 'streaming']);
    activity.stop();
    t.mock.timers.tick(24);
    activity.receive();
    assert.equal(states.length, 4);
});
