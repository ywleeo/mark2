/** 在甘特图原生任务条内排布多行 SVG 标签，日期和任务几何仍由渲染器生成。 */
const MAX_LINES = 3;
const PADDING_X = 4;
const PADDING_Y = 3;
const SVG_NS = 'http://www.w3.org/2000/svg';
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

/** 按实际测量字号查找一行放得下的最长字素前缀。 */
function fittingPrefix(glyphs, probe, width, suffix = '') {
    let low = 0;
    let high = glyphs.length;
    while (low < high) {
        const count = Math.ceil((low + high) / 2);
        probe.textContent = glyphs.slice(0, count).join('') + suffix;
        if (probe.getComputedTextLength() <= width) low = count;
        else high = count - 1;
    }
    return low;
}

/** 英文优先在空格处折行，长单词和中日韩文本按字素折行。 */
function wrapLabel(text, probe, width, maxLines) {
    let pending = segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);
    const lines = [];
    while (pending.length && lines.length < maxLines) {
        let count = fittingPrefix(pending, probe, width);
        if (count === pending.length) return [...lines, pending.join('')];
        if (!count || lines.length === maxLines - 1) {
            probe.textContent = '…';
            if (probe.getComputedTextLength() <= width) {
                count = fittingPrefix(pending, probe, width, '…');
                lines.push(pending.slice(0, count).join('').trimEnd() + '…');
            }
            break;
        }
        let space = count;
        while (space > 0 && !/^\s$/u.test(pending[space])) space--;
        if (space > 0) count = space;
        lines.push(pending.slice(0, count).join('').trimEnd());
        pending = pending.slice(count);
        while (pending.length && /^\s$/u.test(pending[0])) pending.shift();
    }
    return lines;
}

/** 对应两种渲染器输出的普通任务，保留里程碑和日期标线的原生标签。 */
function getTasks(svg) {
    if (svg.classList.contains('pele-gantt')) {
        return [...svg.querySelectorAll('.pele-task')]
            .map(task => [task.querySelector('rect'), task.querySelector('text.pele-label'), task]);
    }
    const labels = new Map([...svg.querySelectorAll('text[id$="-text"]')].map(label => [label.id, label]));
    return [...svg.querySelectorAll('rect.task[id]:not(.milestone, .vert)')]
        .map(bar => [bar, labels.get(`${bar.id}-text`), bar]);
}

/** 写入多行文本和原生提示，条形的 x、宽度和日期位置均由渲染器保留。 */
function setTaskLabel(bar, label, hintTarget, name, geometry, lines) {
    const { box, height, lineHeight, ascent } = geometry;
    const center = box.x + box.width / 2;
    const firstY = box.y + (box.height - height - (lines.length - 1) * lineHeight) / 2 + ascent;
    label.style.textAnchor = 'middle';
    label.setAttribute('x', center);
    label.setAttribute('y', firstY);
    if (bar.closest('.pele-gantt')) {
        const solidAccent = bar.getAttribute('fill') === 'var(--_c)' && !bar.hasAttribute('fill-opacity');
        label.style.fill = solidAccent ? 'var(--_bg)' : 'var(--_fg)';
    }
    label.replaceChildren(...lines.map((line, index) => {
        const span = label.ownerDocument.createElementNS(SVG_NS, 'tspan');
        span.setAttribute('x', center);
        span.setAttribute('y', firstY + lineHeight * index);
        span.textContent = line;
        return span;
    }));
    const title = label.ownerDocument.createElementNS(SVG_NS, 'title');
    title.textContent = name;
    hintTarget.prepend(title);
    if (hintTarget === bar) label.prepend(title.cloneNode(true));
}

/** 测量不足的标签并在第二遍应用折行，隐藏宿主只保留当前图。 */
function inspectGantt(host, markup, apply) {
    host.innerHTML = markup;
    try {
        const svg = host.querySelector('svg');
        if (!svg) return apply ? markup : 0;
        let requiredHeight = 0;
        for (const [bar, label, hintTarget] of getTasks(svg)) {
            if (!bar || !label) continue;
            const name = label.textContent.trim().replace(/\s+/gu, ' ');
            const box = bar.getBBox();
            const textBox = label.getBBox();
            if (!name || box.width <= 0 || box.height <= 0
                || (textBox.x >= box.x + PADDING_X && textBox.x + textBox.width <= box.x + box.width - PADDING_X)) continue;
            const fontSize = parseFloat(getComputedStyle(label).fontSize) || 13;
            const height = textBox.height || fontSize;
            const lineHeight = Math.ceil(height * 1.08);
            const ascent = Number(label.getAttribute('y')) - textBox.y;
            const probe = label.cloneNode(false);
            probe.removeAttribute('id');
            probe.setAttribute('visibility', 'hidden');
            label.after(probe);
            const capacity = Math.max(1, Math.floor((box.height - height - PADDING_Y * 2) / lineHeight) + 1);
            const lines = wrapLabel(name, probe, Math.max(0, box.width - PADDING_X * 2), apply ? Math.min(MAX_LINES, capacity) : MAX_LINES);
            probe.remove();
            if (apply) setTaskLabel(bar, label, hintTarget, name, { box, height, lineHeight, ascent }, lines);
            else if (lines.length > capacity) {
                requiredHeight = Math.max(requiredHeight, Math.ceil(height + lineHeight * (lines.length - 1) + PADDING_Y * 2));
            }
        }
        return apply ? svg.outerHTML : requiredHeight;
    } finally {
        host.replaceChildren();
    }
}

/** 通过渲染器的 barHeight 设置统一扩展任务行，再把标签放进原生条形。 */
export async function fitGanttLabels(host, markup, renderWithHeight, shouldCommit) {
    const height = inspectGantt(host, markup, false);
    if (!shouldCommit()) return markup;
    const sized = height ? await renderWithHeight(height) : markup;
    return shouldCommit() ? inspectGantt(host, sized, true) : sized;
}
