import { Dropdown } from './Dropdown.js';

const layers = [];
let background = [];
const focusable = 'button, input, textarea, select, a[href], [tabindex], [contenteditable="true"]';

/** 自绘弹窗共用的焦点边界。每次 Tab 重新查找，兼容设置页切换及异步表单。 */
export function mountDialog(dialog, { dismiss, initialFocus, label }) {
    Dropdown.closeActive();
    const layer = { dialog, previous: document.activeElement };
    if (!layers.length) {
        background = [...document.querySelectorAll('body > :is(#titlebar, #sidebar, #sidebarResizer, .content-wrapper):not([inert])')];
        for (const element of background) element.inert = true;
    } else {
        layers.at(-1).dialog.inert = true;
    }
    layers.push(layer);
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    if (label) dialog.setAttribute('aria-label', label);
    dialog.tabIndex = -1;
    (initialFocus || dialog).focus({ preventScroll: true });

    function handleKey(event) {
        if (layers.at(-1) !== layer || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        if (event.target.closest?.('dialog[open]')) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            dismiss();
        } else if (event.key === 'Tab') {
            const items = [...dialog.querySelectorAll(focusable)].filter(item =>
                item.tabIndex >= 0 && !item.matches(':disabled') && item.getClientRects().length
                && getComputedStyle(item).visibility !== 'hidden');
            const index = items.indexOf(document.activeElement);
            if (index < 0 || index === (event.shiftKey ? 0 : items.length - 1)) {
                event.preventDefault();
                (items.at(event.shiftKey ? -1 : 0) || dialog).focus();
            }
        }
    }

    // 下拉与快捷键录制先消费自己的按键。动态表单移除焦点元素时事件会落到 body。
    document.body.addEventListener('keydown', handleKey);
    return () => {
        document.body.removeEventListener('keydown', handleKey);
        Dropdown.closeActive(dialog);
        const index = layers.indexOf(layer);
        if (index < 0) return;
        layers.splice(index, 1);
        dialog.inert = false;
        if (index < layers.length) {
            // 下层先被销毁时，把原来的返回目标交给上一层。
            layers[index].previous = layer.previous;
            return;
        }
        if (layers.length) layers.at(-1).dialog.inert = false;
        else {
            for (const element of background) element.inert = false;
            background = [];
        }
        if (layer.previous?.isConnected) layer.previous.focus({ preventScroll: true });
    };
}
