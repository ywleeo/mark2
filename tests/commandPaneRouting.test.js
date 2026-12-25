/**
 * 焦点栏命令路由测试，防止副栏命令失败后意外回退并修改主栏。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { registerCoreCommands } from '../src/app/commandSetup.js';
import { COMMAND_IDS } from '../src/core/commands/commandIds.js';

/**
 * 创建只记录命令处理器的最小 CommandManager 测试替身。
 * @returns {{handlers: Map<string,Function>, registerCommand: Function}} 测试替身。
 */
function createCommandManagerStub() {
    const handlers = new Map();
    return {
        handlers,
        registerCommand(command) {
            handlers.set(command.id, command.handler);
            return () => handlers.delete(command.id);
        },
    };
}

test('副栏源码切换返回 false 时不回退执行主栏切换器', async () => {
    const manager = createCommandManagerStub();
    let primaryFallbackCalls = 0;
    registerCoreCommands({
        commandManager: manager,
        handlers: {
            onToggleFocusedSourceView: () => false,
            onToggleMarkdownCodeView: () => {
                primaryFallbackCalls += 1;
                return true;
            },
        },
    });

    const result = await manager.handlers.get(COMMAND_IDS.VIEW_TOGGLE_SOURCE_MODE)();

    assert.equal(result, false);
    assert.equal(primaryFallbackCalls, 0);
});

test('主栏未接管焦点切换时继续使用已有视图切换链', async () => {
    const manager = createCommandManagerStub();
    let svgCalls = 0;
    registerCoreCommands({
        commandManager: manager,
        handlers: {
            onToggleFocusedSourceView: () => undefined,
            onToggleSvgCodeView: () => {
                svgCalls += 1;
                return true;
            },
        },
    });

    const result = await manager.handlers.get(COMMAND_IDS.VIEW_TOGGLE_SOURCE_MODE)();

    assert.equal(result, true);
    assert.equal(svgCalls, 1);
});

test('原生编辑命令尊重输入框，异步读写剪贴板后不改动新选区或其他文档', async t => {
    const { registerHooks } = await import('node:module');
    const imports = registerHooks({
        resolve(specifier, context, next) {
            // 导出界面会引入 Vite 样式，与编辑命令无关。
            if (specifier.endsWith('/exportSetup.js')) return { shortCircuit: true, url: 'data:text/javascript,export const EXPORT_IDS={}' };
            if (specifier.endsWith('i18n/index.js')) return { shortCircuit: true, url: 'data:text/javascript,export const t = key => key' };
            return next(specifier, context);
        },
    });
    const { createCommandHandlers } = await import('../src/app/commandHandlers.js');
    imports.deregister();
    const native = [];
    const changes = [];
    const editor = {
        currentFile: '/test.js', editor: { state: { selection: 1 } },
        undo: () => changes.push('undo'), getSelectionText: () => '选区',
        replaceSelectionWithText: text => changes.push(text),
    };
    const previous = globalThis.document;
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    t.after(() => {
        if (previous) globalThis.document = previous;
        else delete globalThis.document;
        if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
        else delete navigator.clipboard;
    });
    globalThis.document = { activeElement: { closest: () => true }, execCommand: command => native.push(command) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async () => { editor.editor.state = { selection: 2 }; },
    } });
    const handlers = createCommandHandlers({
        appState: { getActiveViewMode: () => 'code' }, editorRegistry: { getCodeEditor: () => editor },
        tryOpenClipboardFiles: async () => { editor.currentFile = '/other.js'; return false; },
    });
    handlers.onUndo();
    handlers.onRedo();
    handlers.onSelectAll();
    await handlers.onCut();
    await handlers.onCopy();
    await handlers.onPaste();
    globalThis.document.activeElement = {};
    await handlers.onCut();
    await handlers.onPaste();
    assert.deepEqual(changes, []);
    assert.deepEqual(native, ['undo', 'redo', 'selectAll', 'cut', 'copy', 'paste']);
});
