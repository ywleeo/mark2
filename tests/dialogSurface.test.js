import test from 'node:test';
import assert from 'node:assert/strict';
import { mountDialog } from '../src/components/dialogSurface.js';
import { Dropdown } from '../src/components/Dropdown.js';

function key(target, key, modifiers = {}) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...modifiers });
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

function control() {
    return Object.assign(new EventTarget(), {
        isConnected: true, tabIndex: 0,
        focus() { document.activeElement = this; },
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
        matches() { return Boolean(this.disabled); },
        getClientRects() { return this.hidden ? [] : [{}]; },
        classList: { add() {}, remove() {} },
    });
}

function setup(t) {
    const background = control();
    const body = control();
    globalThis.document = { activeElement: background, body, querySelectorAll: () => [background] };
    globalThis.getComputedStyle = () => ({ visibility: 'visible' });
    t.after(() => {
        delete globalThis.document;
        delete globalThis.getComputedStyle;
    });
    return { background, body };
}

test('弹窗限制 Tab 范围，跳过隐藏和禁用项，退出后还原焦点', t => {
    const { background, body } = setup(t);
    const dialog = control(), first = control(), last = control();
    dialog.querySelectorAll = () => [Object.assign(control(), { disabled: true }), first,
        last, Object.assign(control(), { hidden: true })];
    const release = mountDialog(dialog, { initialFocus: first, dismiss: () => release() });
    assert.equal(background.inert, true);
    assert.equal(key(body, 'Tab', { shiftKey: true }), true);
    assert.equal(document.activeElement, last);
    key(body, 'Tab');
    assert.equal(document.activeElement, first);
    assert.equal(key(body, 'Escape', { isComposing: true }), false);
    assert.equal(background.inert, true);
    key(body, 'Escape');
    assert.equal(background.inert, false);
    assert.equal(document.activeElement, background);
    assert.equal(key(body, 'Escape'), false);
});

test('Esc 只关闭最上层弹窗，先返回父层再返回文稿', t => {
    const { background, body } = setup(t);
    const parent = control(), trigger = control(), child = control();
    const closeParent = mountDialog(parent, { initialFocus: trigger, dismiss: () => closeParent() });
    const closeChild = mountDialog(child, { dismiss: () => closeChild() });
    assert.equal(parent.inert, true);
    key(body, 'Escape');
    assert.equal(parent.inert, false);
    assert.equal(background.inert, true);
    assert.equal(document.activeElement, trigger);
    key(body, 'Escape');
    assert.equal(document.activeElement, background);
});

test('下拉仅确认时提交，方向键跳过禁用和隐藏项，输入法与取消不改变选择', t => {
    setup(t);
    const trigger = control(), select = control();
    select.closest = () => null;
    select.value = 'a';
    let changes = 0;
    select.addEventListener('change', () => changes++);
    const options = ['a', 'b', 'c', 'd'].map(id => Object.assign(control(), {
        id, dataset: { value: id }, hidden: id === 'c', hasAttribute: () => id === 'b',
    }));
    const picker = Object.assign(Object.create(Dropdown.prototype), {
        trigger, select, isOpen: true, _optionEls: options, _cleanups: [],
        _revealOption() {}, _syncTriggerLabel() {},
        close() { this.isOpen = false; this._setHighlight(null); this.trigger.focus(); },
    });
    picker._bindEvents();
    picker._setHighlight(options[0]);
    key(trigger, 'ArrowDown');
    assert.equal(trigger['aria-activedescendant'], 'd');
    assert.equal(select.value, 'a');
    key(trigger, 'Enter', { keyCode: 229 });
    assert.equal(picker.isOpen, true);
    key(trigger, 'Escape');
    assert.equal(document.activeElement, trigger);
    assert.equal(changes, 0);
    picker.isOpen = true;
    key(trigger, 'End');
    key(trigger, 'Enter');
    assert.equal(select.value, 'd');
    assert.equal(changes, 1);
});
