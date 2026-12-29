import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// 不读用户配置，不调用系统对话框、剪贴板或网络。
const hooks = registerHooks({
    resolve(id, context, next) {
        if (id.endsWith('i18n/index.js')) {
            return { shortCircuit: true, url: "data:text/javascript,export const t=k=>k;export const getLocale=()=>'en'" };
        }
        if (id.endsWith('services/storage.js')) {
            return { shortCircuit: true, url: 'data:text/javascript,export const createStore=()=>({migrateFrom(){},get:(k,v)=>v,set(){},remove(){}})' };
        }
        return next(id, context);
    },
});
const { createSetupPrompt, isChatConfigured } = await import('../src/modules/setupPrompt.js');
const { shareCurrentDocument } = await import('../src/modules/share/shareDocument.js');
const { AiFileTaskSidebar } = await import('../src/modules/ai-file-task/AiFileTaskSidebar.js');
const { aiService } = await import('../src/modules/ai-assistant/aiService.js');
const { createWindowLifecycle } = await import('../src/app/windowLifecycle.js');
hooks.deregister();

function setup(accept) {
    const prompts = [];
    const tabs = [];
    const settingsDialog = { open: async (_, tab) => tabs.push(tab) };
    const { openSettingsDialog, setSettingsDialogCtor } = createWindowLifecycle({
        appState: { getSettingsDialog: () => settingsDialog, getEditorSettings: () => ({}) },
    });
    setSettingsDialogCtor(class {});
    const promptSetup = createSetupPrompt({
        confirm: async (_, options) => { prompts.push(options); return accept; },
        openSettingsDialog,
    });
    return { prompts, tabs, promptSetup, openSettingsDialog };
}

test('缺少 Gist Token 时不读取正文，重复触发只提示一次，确认后直达分享页', async () => {
    const f = setup(true);
    const share = () => shareCurrentDocument({ getMarkdown: assert.fail, promptSetup: f.promptSetup });
    assert.deepEqual(await Promise.all([share(), share()]), [null, null]);
    assert.deepEqual(f.prompts.map(p => p.okLabel), ['setup.gistAction']);
    assert.deepEqual(f.tabs, ['share']);
    await f.openSettingsDialog();
    assert.deepEqual(f.tabs, ['share', 'general']);
});

test('取消配置不打开设置，下一次操作仍能提示；Gist 权限错误也能进入配置', async () => {
    const f = setup(false);
    await f.promptSetup('ai');
    await f.promptSetup('share', { invalid: true });
    assert.deepEqual(f.tabs, []);
    assert.deepEqual(f.prompts.map(p => p.title), ['setup.aiTitle', 'share.apiKeyInvalid']);
    const accepted = setup(true);
    await accepted.promptSetup('share', { invalid: true });
    assert.deepEqual(accepted.tabs, ['share']);
});

test('未配置 AI 时从对话入口直达 AI 页，清除配置后发送保留原输入', async () => {
    const f = setup(true);
    let pending;
    const sidebar = new AiFileTaskSidebar({ promptSetup(tab) { return pending = f.promptSetup(tab); } });
    sidebar.open = assert.fail;
    assert.equal(sidebar.toggle({ path: '/sample.md' }), false);
    await pending;
    assert.deepEqual(f.tabs, ['ai']);
    assert.equal(f.prompts[0].okLabel, 'setup.aiAction');
    const input = { value: '未提交的问题' };
    sidebar.currentPath = '/sample.md';
    sidebar.root = { querySelector: () => input };
    sidebar.captureDraftEditor = () => {};
    sidebar.readCurrentInput = assert.fail;
    await sidebar.run();
    assert.equal(input.value, '未提交的问题');
    assert.deepEqual(f.tabs, ['ai', 'ai']);
});

test('对话沿用补全模型回退，服务商密钥必须匹配，不影响已配置用户开关侧栏', t => {
    const original = aiService.config;
    t.after(() => { aiService.config = original; });
    const provider = { id: 'example', name: 'Example', isCustom: true, baseUrl: 'https://example.invalid', apiKey: 'test' };
    const slot = { providerId: provider.id, model: 'demo' };
    aiService.config = { providers: [provider] };
    assert.equal(isChatConfigured(aiService), false);
    aiService.config.completionModel = slot;
    assert.equal(isChatConfigured(aiService), true);
    const sidebar = new AiFileTaskSidebar({ promptSetup: assert.fail });
    sidebar.open = () => { sidebar.isVisible = true; };
    sidebar.close = () => { sidebar.isVisible = false; };
    assert.equal(sidebar.toggle({ path: '/sample.md' }), true);
    aiService.config.documentTaskModel = { providerId: 'missing', model: 'demo' };
    assert.equal(isChatConfigured(aiService), false);
    assert.equal(sidebar.toggle({ path: '/sample.md' }), false);
    aiService.config.documentTaskModel = slot;
    provider.apiKey = ' ';
    assert.equal(isChatConfigured(aiService), false);
});

test('认证失败后保留提问，显示状态码，轻点一次直达设置且不重发', async t => {
    const original = aiService.config;
    const originalDocument = globalThis.document;
    t.after(() => {
        aiService.config = original;
        if (originalDocument) globalThis.document = originalDocument;
        else delete globalThis.document;
    });
    aiService.config = {
        providers: [{ id: 'deepseek', apiKey: 'fixture' }],
        documentTaskModel: { providerId: 'deepseek', model: 'deepseek-v4-flash' },
    };
    const f = setup(true);
    let sent = 0;
    const sidebar = new AiFileTaskSidebar({
        openAiSettings: () => f.openSettingsDialog('ai'),
        service: { runTask: async () => {
            sent++;
            throw Object.assign(new Error('private'), { code: 'AI_PROVIDER_CREDENTIALS', status: 401 });
        } },
    });
    const input = { value: 'hi' };
    const status = { dataset: {}, appendChild(el) { this.button = el; } };
    const listeners = {};
    globalThis.document = {
        createElement: () => ({ dataset: {}, closest(selector) { return selector === '[data-action]' ? this : null; } }),
        addEventListener() {},
    };
    sidebar.root = {
        querySelector: selector => ({
            '[name="instruction"]': input, '[data-ref="status"]': status, '[data-ref="pdf-visual"]': { checked: false },
        })[selector],
        addEventListener(type, handler) { listeners[type] = handler; },
    };
    sidebar.currentPath = '/sample.md';
    sidebar.currentDocumentId = '';
    for (const method of ['captureDraftEditor','flushPersist','renderConversation','syncActions','setBusy','syncComposer']) {
        sidebar[method] = () => {};
    }
    sidebar.readCurrentInput = async () => ({});
    sidebar.bindEvents();
    await sidebar.run();
    assert.equal(input.value, 'hi');
    assert.equal(status.textContent, 'aiFileTask.error.providerCredentials (HTTP 401)');
    assert.equal(status.button.textContent, 'setup.openAiSettings');
    assert.deepEqual(f.tabs, []);
    const event = { target: status.button, button: 0, pointerType: 'mouse', preventDefault() {}, stopPropagation() {} };
    listeners.pointerup(event);
    listeners.click(event);
    assert.deepEqual(f.tabs, ['ai']);
    assert.deepEqual(f.prompts, []);
    assert.equal(sent, 1);
});
