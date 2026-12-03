/** 将编辑器选区整理为卡片预览与分页测量共用的 HTML。 */
import katex from 'katex';

const TASK_SELECTOR = 'li[data-type="taskItem"], li.task-list-item, li[data-checked]';
const FORMULA_SELECTOR = '[data-math-latex], .katex-display, .katex';
const COMPACT_TAGS = new Set([
    'p', 'br', 'hr', 'strong', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'blockquote', 'ul', 'ol', 'li', 'code', 'pre', 'a',
    'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);
const COMPACT_ATTRIBUTES = new Set(['href', 'title', 'start', 'reversed', 'value', 'align', 'colspan', 'rowspan', 'scope', 'span']);

/** 把 TipTap 或普通 Markdown 的复选框转成卡片专用的静态标记。 */
function normalizeTaskItems(root, generated) {
    for (const item of root.querySelectorAll(TASK_SELECTOR)) {
        const checkbox = item.querySelector(
            ':scope > input[type="checkbox"], :scope > label > input[type="checkbox"],'
            + ' :scope > p > input[type="checkbox"], :scope > p > label > input[type="checkbox"]',
        );
        const checked = item.getAttribute('data-checked') === 'true' || checkbox?.checked === true;
        const label = checkbox?.closest('label') || item.querySelector(':scope > label');
        checkbox?.remove();
        if (label) label.replaceWith(...label.childNodes);

        const marker = document.createElement('span');
        marker.className = 'card-task__marker';
        marker.setAttribute('aria-hidden', 'true');
        marker.textContent = checked ? '✓' : '';
        const body = document.createElement('div');
        body.className = 'card-task__body';
        body.append(...item.childNodes);
        item.classList.add('card-task');
        item.dataset.checked = String(checked);
        item.replaceChildren(marker, body);
        generated.add(item).add(marker).add(body);
    }
}

/** 提取 TeX 原文，留给 KaTeX 重建尺寸样式，避免保留文稿中的任意内联样式。 */
function collectFormulas(root, generated) {
    const formulas = [];
    for (const formula of root.querySelectorAll(FORMULA_SELECTOR)) {
        if (!root.contains(formula) || formula.parentElement?.closest(FORMULA_SELECTOR)) continue;
        const latex = formula.getAttribute('data-math-latex')
            ?? formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
        if (latex == null) continue;
        const displayMode = formula.matches('.math-block, .katex-display');
        const output = document.createElement(displayMode ? 'div' : 'span');
        output.className = displayMode ? 'card-math-block' : 'card-math-inline';
        formula.replaceWith(output);
        generated.add(output);
        formulas.push({ output, latex, displayMode });
    }
    return formulas;
}

/** 统一清理普通模板和纯文字模板，保留表格结构与任务状态。 */
export function prepareCardHtml(html, { compact = false } = {}) {
    const template = document.createElement('template');
    template.innerHTML = html || '';
    const root = template.content;
    root.querySelectorAll(compact ? 'script, style, img, video, audio, iframe' : 'script, style')
        .forEach(element => element.remove());

    const generated = new Set();
    const formulas = collectFormulas(root, generated);
    normalizeTaskItems(root, generated);

    // 从子节点向上处理，解开未知容器时不会让其后代绕过清理。
    for (const element of [...root.querySelectorAll('*')].reverse()) {
        if (generated.has(element)) {
            if (element.matches('.card-task')) {
                // 任务项保留生成的类和状态，源节点的样式与事件仍需清理。
                for (const { name } of [...element.attributes]) {
                    if (name !== 'class' && name !== 'data-checked') element.removeAttribute(name);
                }
                element.className = 'card-task';
            }
            continue;
        }
        if (element.matches('th, td')) {
            const align = element.style.textAlign;
            if (['left', 'center', 'right', 'justify'].includes(align)) element.setAttribute('align', align);
        }
        if (compact && !COMPACT_TAGS.has(element.localName)) {
            element.replaceWith(...element.childNodes);
            continue;
        }
        for (const { name, value } of [...element.attributes]) {
            if (name === 'style' || name.startsWith('on') || name === 'srcdoc'
                || (name === 'href' && /^\s*javascript:/i.test(value))
                || (compact && !COMPACT_ATTRIBUTES.has(name))) {
                element.removeAttribute(name);
            }
        }
    }

    for (const { output, latex, displayMode } of formulas) {
        try {
            katex.render(latex, output, { displayMode, throwOnError: false });
        } catch {
            output.textContent = latex;
        }
    }
    return template.innerHTML;
}
