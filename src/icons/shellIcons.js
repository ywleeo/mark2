import { actionIcon } from './uiIcons.js';

/** 静态窗口按钮和 CSS 状态标记也从同一套路径生成，皮肤只决定颜色。 */
export function renderShellIcons(root) {
    for (const button of root.querySelectorAll('[data-shell-icon]')) {
        const id = button.dataset.shellIcon;
        if (id === 'maximize') {
            button.innerHTML = actionIcon('maximize', { className: 'icon-maximize' })
                + actionIcon('restore', { className: 'icon-restore' });
        } else {
            button.innerHTML = actionIcon(id, { size: button.closest('.status-bar') ? 14 : 16 });
        }
    }

    // 伪元素不能插入 DOM。只编码内置图形，避免在多个样式表里再维护一份路径。
    for (const id of ['file', 'check', 'warning', 'right', 'down']) {
        // 原生 select 使用背景图，独立的 SVG 图片无法继承外层文字颜色。
        const icon = actionIcon(id).trim();
        const svg = id === 'down' ? icon.replace('currentColor', '#888') : icon;
        root.documentElement.style.setProperty(`--mark2-icon-${id}`, `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
    }
}
