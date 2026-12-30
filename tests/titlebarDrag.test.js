import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupTitlebarDrag } from '../src/utils/titlebarDrag.js';

const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, { fullscreen = false, control = false } = {}) {
    const bar = new EventTarget();
    bar.matches = selector => selector === '[data-tauri-drag-region]' && !control;
    const frames = new Map();
    const host = Object.assign(new EventTarget(), {
        screenX: 80, screenY: 100,
        requestAnimationFrame(fn) { frames.set(fn, fn); return fn; },
        cancelAnimationFrame(fn) { frames.delete(fn); },
    });
    const moves = [];
    const windowApi = {
        outerPosition: async () => ({ x: 160, y: 200 }),
        scaleFactor: async () => 2,
        isFullscreen: async () => fullscreen,
    };
    const dispose = setupTitlebarDrag(bar, windowApi, async (x, y) => { moves.push([x, y]); }, host);
    t.after(dispose);
    function send(type, dx = 0, dy = 0, props = {}) {
        const target = type === 'pointerdown' ? bar : host;
        target.dispatchEvent(Object.assign(new Event(type), {
            button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true,
            screenX: 500 + dx, screenY: 120 + dy, clientX: 420 + dx, clientY: 20 + dy, ...props,
        }));
    }
    async function flush() {
        await settle();
        for (const fn of frames.values()) fn();
        frames.clear();
        await settle();
    }
    return { host, moves, send, flush, dispose };
}

test('系统未接手时，顶栏按屏幕位移和像素倍率移动，每帧合并请求', async t => {
    const { send, moves, flush } = fixture(t);
    send('pointerdown');
    send('pointermove', 2);
    await flush();
    assert.deepEqual(moves, []);
    send('pointermove', 5);
    send('pointermove', 24, 18);
    await flush();
    assert.deepEqual(moves, [[208, 236]]);
    send('pointermove', -15, -10);
    await flush();
    assert.deepEqual(moves[1], [130, 180]);
    send('pointerup');
    send('pointermove', 32, 30);
    await flush();
    assert.equal(moves.length, 2);
});

test('系统已拖动窗口时不二次移动，异步检查期间移动也不接手', async t => {
    const { send, moves, flush, host } = fixture(t);
    send('pointerdown');
    send('pointermove', 18, 10, { clientX: 420, clientY: 20 });
    await flush();
    send('pointerdown');
    send('pointermove', 18, 10);
    host.screenX += 18;
    await flush();
    assert.deepEqual(moves, []);
});

test('按钮、全屏、右键、双击及中断的手势均不触发补偿移动', async t => {
    for (const options of [{ control: true }, { fullscreen: true }, { button: 2 },
        { stop: 'pointerup' }, { stop: 'pointercancel' }, { stop: 'blur' }, { stop: 'dispose' }]) {
        const { send, moves, flush, dispose } = fixture(t, options);
        send('pointerdown');
        send('pointerup');
        send('pointerdown', 0, 0, { button: options.button ?? 0 });
        send('pointermove', 20, 5);
        if (options.stop === 'dispose') dispose();
        else if (options.stop) send(options.stop);
        await flush();
        assert.deepEqual(moves, []);
    }
});
