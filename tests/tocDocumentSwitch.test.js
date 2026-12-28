import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hook = registerHooks({
    resolve(id, context, next) {
        if (id.endsWith('i18n/index.js')) {
            return { url: 'data:text/javascript,export const t=k=>k', shortCircuit: true };
        }
        return next(id, context);
    },
});
const { TocPanel } = await import('../src/components/TocPanel.js');
hook.deregister();

function element() {
    return Object.assign(new EventTarget(), {
        children: [], style: {}, classList: { add() {}, remove() {} },
        setAttribute(key, value) { this[key] = value; },
        appendChild(child) { this.children.push(child); },
        replaceChildren(...children) { this.children = children; },
    });
}

function editor(title, ready = true) {
    const events = new EventTarget();
    return {
        documentReady: ready,
        state: { doc: { descendants(visit) {
            if (title) visit({ type: { name: 'heading' }, attrs: { level: 1 }, textContent: title }, 0);
        } } },
        on: events.addEventListener.bind(events),
        off: events.removeEventListener.bind(events),
        emit: name => events.dispatchEvent(new Event(name)),
    };
}

function setup(t) {
    const content = element();
    const empty = element();
    const titles = () => content.children[0]?.children.map(row => row.title) ?? [];
    const shown = [];
    globalThis.document = Object.assign(new EventTarget(), {
        querySelector: () => null,
        getElementById: () => null,
        createElement: element,
    });
    document.addEventListener('toc-visibility-changed', event => {
        if (event.detail.isVisible) shown.push(titles());
    });
    const panel = new TocPanel();
    panel.container = Object.assign(element(), {
        querySelector: name => name === '.toc-panel__content' ? content : empty,
    });
    t.after(() => { panel.destroy(); delete globalThis.document; });
    return { panel, titles, shown, empty };
}

test('切换文稿后点击大纲，显示的第一帧已是新标题，取消上一稿的更新计时器', t => {
    const { panel, shown } = setup(t);
    const first = editor('第一篇');
    panel.setEditor(first);
    panel.show();
    first.emit('update');
    assert.ok(panel.updateDebounceTimer);
    panel.hide();
    assert.equal(panel.updateDebounceTimer, null);
    panel.setEditor(editor('第二篇'));
    panel.show(true);
    assert.deepEqual(shown, [['第一篇'], ['第二篇']]);
    assert.equal(panel.updateDebounceTimer, null);
});

test('正文未就绪不提示无标题，快速换稿只接收当前编辑器的就绪事件', t => {
    const { panel, titles, empty } = setup(t);
    panel.setEditor(editor('第一篇'));
    panel.show();
    const second = editor('第二篇', false);
    panel.setEditor(second);
    const third = editor('第三篇', false);
    panel.setEditor(third);
    second.documentReady = true;
    second.emit('mark2:document-ready');
    assert.deepEqual(titles(), []);
    assert.equal(empty.style.display, 'none');
    assert.equal(panel.clickCleanups.length, 0);
    third.documentReady = true;
    third.emit('mark2:document-ready');
    assert.deepEqual(titles(), ['第三篇']);
    panel.setEditor(editor(''));
    assert.deepEqual(titles(), []);
    assert.equal(empty.style.display, 'flex');
});
