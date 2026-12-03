import { createMermaidConfig, resolveMermaidThemeProfile } from '../config/mermaidThemes.js';
import { MermaidRenderScheduler, MermaidViewportObserver } from './MermaidRenderScheduler.js';

let mermaidPromise = null;
let mermaidInstance = null;
let configuredThemeKey = null;
let mermaidRenderSequence = 0;
let themeRevision = 0;

// 普通图使用稳定宿主宽度。甘特图按正文宽度重新排布，窄栏用横向滚动保留日期与任务字号。
const MERMAID_RENDER_HOST_WIDTH = 1200;
const GANTT_MIN_LAYOUT_WIDTH = 480;
const GANTT_MAX_AUTO_LAYOUT_WIDTH = 2400;
const GANTT_HEADER = /^gantt[\t ]*(?:%%[^\r\n]*)?(?:\r?\n|$)/i;

// mermaid.render(id, text) 不传第三个参数时，它会把临时渲染 div 直接挂到 document.body 上。
// body 是 display:flex; flex-wrap:wrap，这个临时 div 会立刻成为 flex item，布局成右侧
// 一个 column 闪一下再被自身 remove —— 这是"打开 md 文件时右侧 200px 空 column 闪现"
// 的根因。给一个离屏 fixed 容器，让 mermaid 在它里面渲染，不再污染 body 布局。
let _mermaidHost = null;
function getMermaidRenderHost(width) {
    if (!_mermaidHost?.isConnected) {
        _mermaidHost = document.createElement('div');
        _mermaidHost.id = 'mermaid-offscreen-host';
        _mermaidHost.style.cssText = 'position:fixed;left:-9999px;top:0;height:0;visibility:hidden;pointer-events:none;overflow:hidden;';
        document.body.appendChild(_mermaidHost);
    }
    _mermaidHost.style.width = `${width || MERMAID_RENDER_HOST_WIDTH}px`;
    return _mermaidHost;
}

/** 跳过 Mermaid YAML 配置和注释，识别依赖宿主宽度的甘特图。 */
function isGanttSource(source) {
    const content = source.trimStart()
        .replace(/^---[\t ]*\r?\n[\s\S]*?\r?\n---[\t ]*(?:\r?\n|$)/, '')
        .replace(/^(?:\s*(?:%%\{[\s\S]*?\}%%|%%[^\r\n]*)(?:\r?\n|$))*/, '');
    return GANTT_HEADER.test(content.trimStart());
}

/** 使用实际内容宽度，低于可读下限时由图表容器提供滚动。 */
function getGanttLayoutWidth(element) {
    const { paddingLeft, paddingRight } = window.getComputedStyle(element);
    const availableWidth = element.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0);
    return Math.max(GANTT_MIN_LAYOUT_WIDTH, Math.floor(availableWidth));
}

/** 只根据 Mermaid 已绘制的任务尺寸扩展画布，任务条与文字由 Mermaid 重新排版。 */
function getGanttWidthForLabels(host, renderedSvg, layoutWidth) {
    if (!layoutWidth || layoutWidth >= GANTT_MAX_AUTO_LAYOUT_WIDTH) return layoutWidth;
    host.innerHTML = renderedSvg;
    try {
        const svg = host.querySelector('svg[aria-roledescription="gantt"]');
        // 文稿显式指定的画布宽度优先。
        if (svg?.viewBox.baseVal.width !== layoutWidth) return layoutWidth;
        const axisWidth = svg.querySelector('.grid .domain')?.getBBox().width || layoutWidth;
        const bars = new Map(Array.from(svg.querySelectorAll('rect.task[id]'), bar => [bar.id, bar]));
        const outside = svg.querySelectorAll('text.taskTextOutsideLeft[id], text.taskTextOutsideRight[id]');
        let width = layoutWidth;
        for (const label of outside) {
            if (label.matches('.milestoneText, .vertText')) continue;
            const bar = bars.get(label.id.replace(/-text$/, ''));
            const barWidth = bar?.width.baseVal.value;
            if (!(barWidth > 0)) continue;
            // 日期轴宽度与任务条等比扩展，预留 2 px 吸收日期坐标的取整误差。
            const extra = axisWidth * ((label.getBBox().width + 2) / barWidth - 1);
            if (Number.isFinite(extra)) width = Math.max(width, Math.ceil(layoutWidth + extra));
        }
        return Math.min(GANTT_MAX_AUTO_LAYOUT_WIDTH, width);
    } finally {
        host.replaceChildren();
    }
}

let ganttResizeObserver = null;
const requestedGanttWidths = new WeakMap();

/** 仅观察编辑区内的甘特图，宽度变化时交给现有串行队列重新排版。 */
function observeGanttWidth(element, width) {
    if (typeof ResizeObserver !== 'function' || !element.closest('[data-markdown-editor-host]')) return;
    if (!ganttResizeObserver) {
        ganttResizeObserver = new ResizeObserver(entries => {
            for (const { target } of entries) {
                if (!target.isConnected || !target.classList.contains('mermaid--gantt')) {
                    ganttResizeObserver.unobserve(target);
                    requestedGanttWidths.delete(target);
                } else if (getGanttLayoutWidth(target) !== requestedGanttWidths.get(target)) {
                    void renderMermaidIn(target);
                }
            }
        });
    }
    if (!requestedGanttWidths.has(element)) ganttResizeObserver.observe(element);
    requestedGanttWidths.set(element, width);
}

// 调度器独立管理主题缓存和渲染队列；共享配置的 Mermaid 只执行一个绘制任务。
const renderScheduler = new MermaidRenderScheduler();
const viewportObserver = new MermaidViewportObserver({
    onVisible: element => {
        element.removeAttribute('data-mermaid-deferred');
        void renderMermaidIn(element, { eager: true });
    },
});

// 把 mermaid 输出 SVG 中的 width="" / height="" 空属性清理掉。
// WebKit 在校验 SVG 属性时对空字符串值会报 console error，需要在注入 DOM 前剔除。
function stripEmptyDimensionAttrs(svgString) {
    if (!svgString) return svgString;
    return svgString.replace(/\s(width|height)\s*=\s*(["'])\s*\2/gi, '');
}

/** 把皮肤签名并入缓存键，避免跨皮肤复用带有固定颜色的 SVG。 */
function getMermaidCacheKey(code, profile, layoutWidth) {
    return `${profile.key}\u0000${layoutWidth || ''}\u0000${code}`;
}

/**
 * 为每次 Mermaid 绘制分配全新的 DOM id。
 * WebKit 在页面中已存在同名 SVG 时会让 Mermaid 的临时选择器命中旧节点，
 * 进而生成只有空 g 的 SVG，因此主题重绘不能复用元素上一次的 id。
 */
export function allocateMermaidRenderId(element) {
    mermaidRenderSequence += 1;
    const renderId = `mermaid-${Date.now().toString(36)}-${mermaidRenderSequence.toString(36)}`;
    element.setAttribute('data-mermaid-id', renderId);
    return renderId;
}

/**
 * 给缓存 SVG 换上当前实例的 id，并同步更新样式选择器与 url(#id) 引用。
 * 这样同一份 Mermaid 代码在多个位置出现时也不会产生重复 DOM id。
 */
export function rekeyCachedMermaidSvg(svg, cachedRenderId, nextRenderId) {
    if (!svg || !cachedRenderId || cachedRenderId === nextRenderId) return svg;
    return svg.split(cachedRenderId).join(nextRenderId);
}

async function loadMermaid() {
    if (mermaidInstance) {
        return mermaidInstance;
    }
    if (!mermaidPromise) {
        mermaidPromise = import('mermaid')
            .then(module => {
                const mermaid = module?.default || module;
                mermaidInstance = mermaid;
                return mermaidInstance;
            })
            .catch(error => {
                mermaidPromise = null;
                throw error;
            });
    }
    return mermaidPromise;
}

/** 让 Mermaid 原生排版状态图的 SVG 标签，避免 WebKit 的 HTML 标签尺寸波动。 */
function configureMermaid(mermaid, profile, code) {
    // Mermaid 在首次初始化时注册图表类型检测器。
    if (configuredThemeKey === null) {
        mermaid.initialize(createMermaidConfig(profile));
        configuredThemeKey = `${profile.key}:true`;
    }
    const htmlLabels = !mermaid.detectType(code).startsWith('stateDiagram');
    const key = `${profile.key}:${htmlLabels}`;
    if (configuredThemeKey === key) return;
    mermaid.initialize(createMermaidConfig(profile, htmlLabels));
    configuredThemeKey = key;
}

/**
 * 自动美化流程图：给 subgraph 和节点分配不同配色
 */
function polishFlowchart(svgElement, profile) {
    if (!svgElement.getAttribute('aria-roledescription')?.startsWith('flowchart')) return;
    const allNodes = svgElement.querySelectorAll('.node');
    if (allNodes.length === 0) return;

    const clusters = svgElement.querySelectorAll('.cluster');
    const palettes = profile.flowchartPalettes;

    // 收集每个 cluster 的范围和配色
    const clusterInfos = [];
    clusters.forEach((cluster, i) => {
        const palette = palettes[i % palettes.length];
        const rect = cluster.querySelector('rect');
        if (!rect) return;

        // cluster 边框有颜色，背景透明
        rect.style.fill = 'transparent';
        rect.style.stroke = palette.border;
        rect.style.strokeWidth = '1px';
        rect.setAttribute('rx', String(profile.clusterRadius));
        rect.setAttribute('ry', String(profile.clusterRadius));

        // 只设置分组颜色，标题位置和尺寸使用 Mermaid 原生布局。
        const labelEl = cluster.querySelector('.cluster-label');
        if (labelEl) {
            const labelText = labelEl.querySelector('.nodeLabel');
            if (labelText) {
                labelText.style.color = palette.label;
            }
        }

        // 记录 cluster 范围用于匹配节点
        clusterInfos.push({
            x: parseFloat(rect.getAttribute('x')) || 0,
            y: parseFloat(rect.getAttribute('y')) || 0,
            w: parseFloat(rect.getAttribute('width')) || 0,
            h: parseFloat(rect.getAttribute('height')) || 0,
            palette,
        });
    });

    // 节点不在 cluster DOM 内部，按位置匹配到 cluster
    for (const node of allNodes) {
        const shape = node.querySelector('rect, polygon, circle');
        if (!shape) continue;

        // 获取节点中心位置
        const nBBox = node.getBBox?.();
        if (!nBBox) continue;
        const ncx = nBBox.x + nBBox.width / 2;
        const ncy = nBBox.y + nBBox.height / 2;

        // 找包含该节点的最小 cluster
        let bestCluster = null;
        let bestArea = Infinity;
        for (const ci of clusterInfos) {
            if (ncx >= ci.x && ncx <= ci.x + ci.w && ncy >= ci.y && ncy <= ci.y + ci.h) {
                const area = ci.w * ci.h;
                if (area < bestArea) { bestArea = area; bestCluster = ci; }
            }
        }

        const p = bestCluster ? bestCluster.palette : palettes[0];
        shape.style.fill = p.nodeBg;
        shape.style.stroke = p.nodeBorder;
        shape.style.strokeWidth = profile.nodeStrokeWidth;
        shape.setAttribute('rx', String(profile.nodeRadius));
        shape.setAttribute('ry', String(profile.nodeRadius));

        // 节点文字
        const nodeLabel = node.querySelector('.nodeLabel');
        if (nodeLabel) {
            nodeLabel.style.color = p.text;
        }
    }

    // ── 连线加粗 ──
    const allPaths = svgElement.querySelectorAll('.edgePath path, .edgePaths path');
    for (const path of allPaths) {
        path.style.setProperty('stroke-width', profile.edgeStrokeWidth, 'important');
    }

    // cluster 边框加粗
    for (const cluster of clusters) {
        const rect = cluster.querySelector('rect');
        if (rect) rect.style.setProperty('stroke-width', profile.nodeStrokeWidth, 'important');
    }
}

/**
 * 美化 sequence diagram：复用 flowchart 配色，让 actor/note/labelBox 与 flowchart node 风格一致
 */
function polishSequence(svgElement, profile) {
    const actorRects = svgElement.querySelectorAll('rect.actor, g.actor rect');
    if (actorRects.length === 0) return;

    const blue   = profile.flowchartPalettes[0]; // actor
    const purple = profile.flowchartPalettes[1]; // labelBox (par/loop)
    const yellow = profile.flowchartPalettes[2]; // note

    const centerTextInRect = (rect, text) => {
        if (!rect || !text) return;
        const rectY = parseFloat(rect.getAttribute('y') || 0);
        const rectH = parseFloat(rect.getAttribute('height') || 0);
        const rectCenterY = rectY + rectH / 2;
        try {
            const b = text.getBBox();
            if (!b) return;
            const textCenterY = b.y + b.height / 2;
            const offset = rectCenterY - textCenterY;
            if (Math.abs(offset) < 0.5) return;
            const prev = text.getAttribute('transform') || '';
            text.setAttribute('transform', `${prev} translate(0, ${offset.toFixed(2)})`.trim());
        } catch (_) { /* getBBox 偶尔抛错，忽略 */ }
    };

    // ── actor 框（顶部矩形，含底部镜像）──
    actorRects.forEach(rect => {
        rect.style.fill = blue.nodeBg;
        rect.style.stroke = blue.nodeBorder;
        rect.style.strokeWidth = profile.nodeStrokeWidth;
        rect.setAttribute('rx', String(profile.sequenceRadius));
        rect.setAttribute('ry', String(profile.sequenceRadius));

        const text = rect.parentNode?.querySelector?.('text.actor');
        centerTextInRect(rect, text);
    });
    svgElement.querySelectorAll('text.actor').forEach(t => {
        t.style.fill = blue.text;
        t.style.fontWeight = '500';
    });

    // actor 之间的虚线竖线
    svgElement.querySelectorAll('line.actor-line').forEach(l => {
        l.style.stroke = profile.lineColor;
        l.style.strokeWidth = '1px';
        l.setAttribute('stroke-dasharray', '4 4');
    });

    // ── note 框 ──
    svgElement.querySelectorAll('rect.note, g.note rect').forEach(rect => {
        rect.style.fill = yellow.nodeBg;
        rect.style.stroke = yellow.nodeBorder;
        rect.style.strokeWidth = '1px';
        rect.setAttribute('rx', '4');
        rect.setAttribute('ry', '4');

        // note 文字垂直居中
        const group = rect.parentNode;
        if (!group) return;
        const texts = group.querySelectorAll('text.noteText, text');
        if (texts.length === 0) return;
        const rectY = parseFloat(rect.getAttribute('y') || 0);
        const rectH = parseFloat(rect.getAttribute('height') || 0);
        const rectCenterY = rectY + rectH / 2;
        let minY = Infinity, maxY = -Infinity;
        texts.forEach(t => {
            try {
                const b = t.getBBox();
                if (!b) return;
                if (b.y < minY) minY = b.y;
                if (b.y + b.height > maxY) maxY = b.y + b.height;
            } catch (_) {}
        });
        if (minY === Infinity) return;
        const textCenterY = (minY + maxY) / 2;
        const offset = rectCenterY - textCenterY;
        if (Math.abs(offset) < 0.5) return;
        texts.forEach(t => {
            const prev = t.getAttribute('transform') || '';
            t.setAttribute('transform', `${prev} translate(0, ${offset.toFixed(2)})`.trim());
        });
    });
    svgElement.querySelectorAll('text.noteText, g.note text').forEach(t => {
        t.style.fill = yellow.text;
    });

    // ── par/loop/alt 标签框 ──
    svgElement.querySelectorAll('rect.labelBox, polygon.labelBox').forEach(el => {
        el.style.fill = purple.nodeBg;
        el.style.stroke = purple.nodeBorder;
        el.style.strokeWidth = '1px';
        if (el.tagName === 'rect') {
            el.setAttribute('rx', '3');
            el.setAttribute('ry', '3');
        }
    });
    svgElement.querySelectorAll('text.labelText').forEach(t => {
        t.style.fill = purple.label;
        t.style.fontWeight = '600';
    });
    svgElement.querySelectorAll('text.loopText, .loopLine + text, .loopLine ~ text').forEach(t => {
        t.style.fill = purple.text;
    });
    svgElement.querySelectorAll('line.loopLine').forEach(l => {
        l.style.stroke = purple.nodeBorder;
        l.style.strokeWidth = '1px';
    });

    // ── 消息箭头 ──
    svgElement.querySelectorAll('line.messageLine0, path.messageLine0').forEach(p => {
        p.style.stroke = profile.lineColor;
        p.style.strokeWidth = '1.6px';
    });
    svgElement.querySelectorAll('line.messageLine1, path.messageLine1').forEach(p => {
        p.style.stroke = profile.lineColor;
        p.style.strokeWidth = '1.6px';
        p.setAttribute('stroke-dasharray', '5 4');
    });
    svgElement.querySelectorAll('text.messageText').forEach(t => {
        t.style.fill = profile.textColor;
    });

    // ── autonumber 圆圈 ──
    svgElement.querySelectorAll('circle').forEach(c => {
        const parent = c.parentNode;
        if (parent?.querySelector?.('text.sequenceNumber')) {
            c.style.fill = blue.nodeBorder;
            c.style.stroke = blue.nodeBorder;
        }
    });
    svgElement.querySelectorAll('text.sequenceNumber').forEach(t => {
        t.style.fill = profile.inverseTextColor;
        t.style.fontWeight = '600';
    });

    // ── 激活条 ──
    svgElement.querySelectorAll('rect.activation0, rect.activation1, rect.activation2').forEach(rect => {
        rect.style.fill = blue.bg;
        rect.style.stroke = blue.nodeBorder;
        rect.style.strokeWidth = '0.8px';
        rect.setAttribute('rx', '2');
        rect.setAttribute('ry', '2');
    });
}

/**
 * 移除 mermaid SVG 内部的背景，使其透明融入页面
 */
function stripSvgBackground(svgElement) {
    // 移除 SVG 自身的背景样式
    svgElement.style.backgroundColor = 'transparent';
    // mermaid 常用一个 rect 作为背景（通常是第一个 rect，或 class 含 background）
    const rects = svgElement.querySelectorAll('rect');
    for (const rect of rects) {
        // 只处理全尺寸背景 rect（宽高接近 viewBox 或 100%）
        const width = rect.getAttribute('width');
        const height = rect.getAttribute('height');
        if (width === '100%' || height === '100%' ||
            (parseFloat(width) > 200 && parseFloat(height) > 100 && !rect.closest('g[class*="node"]'))) {
            rect.setAttribute('fill', 'transparent');
            rect.style.fill = 'transparent';
        }
    }
}

/**
 * 自动稀疏过密的坐标轴刻度标签
 */
function thinAxisTicks(svgElement) {
    // mermaid xychart 的轴结构：.left-axis .label text / .bottom-axis .label text
    const yTickTexts = Array.from(svgElement.querySelectorAll('.left-axis .label text'));
    const xTickTexts = Array.from(svgElement.querySelectorAll('.bottom-axis .label text'));

    if (yTickTexts.length > 0 || xTickTexts.length > 0) {
        // Y 轴：根据文字长度动态决定最大数量
        const avgLen = yTickTexts.reduce((s, t) => s + (t.textContent?.length || 0), 0) / (yTickTexts.length || 1);
        const yMax = avgLen > 5 ? 6 : 8;
        thinTickGroup(yTickTexts, 'y', yMax);
        thinTickGroup(xTickTexts, 'x', 10);
        return;
    }

    // 非 xychart 类型，按坐标推断
    thinAxisTicksByPosition(svgElement);
}

function thinTickGroup(texts, axis, maxVisible) {
    if (texts.length <= maxVisible) return;

    const sorted = [...texts].sort((a, b) => {
        const attr = axis === 'y' ? 'y' : 'x';
        return parseFloat(a.getAttribute(attr) || 0) - parseFloat(b.getAttribute(attr) || 0);
    });

    // 整数步进，保证间距完全一致
    const step = Math.ceil(sorted.length / maxVisible);
    const keep = new Set();
    for (let i = 0; i < sorted.length; i += step) {
        keep.add(i);
    }

    for (let i = 0; i < sorted.length; i++) {
        if (!keep.has(i)) {
            sorted[i].textContent = '';
        }
    }

    // 同时清理对应的 tick 线段
    const ticksGroup = sorted[0]?.closest('.left-axis, .bottom-axis')?.querySelector('.ticks');
    if (ticksGroup) {
        const tickLines = Array.from(ticksGroup.querySelectorAll('line'));
        if (tickLines.length === sorted.length) {
            for (let i = 0; i < tickLines.length; i++) {
                if (!keep.has(i)) {
                    tickLines[i].setAttribute('visibility', 'hidden');
                }
            }
        }
    }
}

function thinAxisTicksByPosition(svgElement) {
    const allTexts = Array.from(svgElement.querySelectorAll('text'));
    if (allTexts.length < 8) return;

    // 按 x 坐标分组找 Y 轴标签（同一 x 上的多个 text）
    const xGroups = new Map();
    for (const t of allTexts) {
        const x = Math.round(parseFloat(t.getAttribute('x') || 0));
        if (!xGroups.has(x)) xGroups.set(x, []);
        xGroups.get(x).push(t);
    }

    for (const [, texts] of xGroups) {
        if (texts.length > 10) {
            thinTickGroup(texts, 'y', 8);
        }
    }

    // 按 y 坐标分组找 X 轴标签
    const yGroups = new Map();
    for (const t of allTexts) {
        const y = Math.round(parseFloat(t.getAttribute('y') || 0));
        if (!yGroups.has(y)) yGroups.set(y, []);
        yGroups.get(y).push(t);
    }

    for (const [, texts] of yGroups) {
        if (texts.length > 12) {
            thinTickGroup(texts, 'x', 10);
        }
    }
}

/**
 * 优化 xychart 的柱子宽度和折线平滑度
 */
function polishXYChart(svgElement, mermaidCode, profile) {
    const hasXY = svgElement.querySelector('[class*="bar-plot"], [class*="line-plot"]');
    if (!hasXY) return svgElement;

    // 克隆 SVG 去除 mermaid 绑定的事件监听
    const clone = svgElement.cloneNode(true);
    svgElement.parentNode.replaceChild(clone, svgElement);
    const svg = clone;

    // 获取绘图区域边界（从 plot group 推断）
    const plotGroup = svg.querySelector('g.plot');
    const plotRect = plotGroup ? plotGroup.getBBox() : null;
    const chartTop = plotRect ? plotRect.y : 0;
    const chartBottom = plotRect ? plotRect.y + plotRect.height : 500;

    // ── 收集每列数据 ──
    const columns = []; // [{centerX, barOrigX, barOrigW, bar, barFill, dots:[{dot, stroke}]}]

    // 柱子
    const bars = svg.querySelectorAll('[class*="bar-plot"] rect');
    const barClips = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    if (bars.length) svg.appendChild(barClips);
    for (const [index, bar] of Array.from(bars).entries()) {
        const origW = parseFloat(bar.getAttribute('width'));
        const origX = parseFloat(bar.getAttribute('x'));
        if (!(origW > 0)) continue;
        // 保持数据列中心不变；只保留柱顶圆角，柱底贴合坐标轴。
        const newW = origW * 0.45;
        const x = origX + (origW - newW) / 2;
        const y = parseFloat(bar.getAttribute('y'));
        const height = parseFloat(bar.getAttribute('height'));
        bar.setAttribute('width', newW);
        bar.setAttribute('x', x);
        bar.setAttribute('rx', '0');
        bar.setAttribute('ry', '0');
        if (Number.isFinite(y) && height > 0) {
            // 使用同一局部坐标的裁剪轮廓，保留 rect 及其填色、热区和 SVG 导出行为。
            const radius = Math.min(8, newW / 2, height / 2);
            const clipId = `${svg.id}-xychart-bar-${index}`;
            const clip = document.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
            clip.setAttribute('id', clipId);
            clip.setAttribute('clipPathUnits', 'userSpaceOnUse');
            const outline = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            outline.setAttribute('d', `M${x},${y + radius} Q${x},${y} ${x + radius},${y} H${x + newW - radius} Q${x + newW},${y} ${x + newW},${y + radius} V${y + height} H${x} Z`);
            clip.appendChild(outline);
            barClips.appendChild(clip);
            bar.setAttribute('clip-path', `url(#${clipId})`);
        }
        bar.style.opacity = String(profile.barOpacity);

        const centerX = origX + origW / 2;
        const origFill = bar.getAttribute('fill') || bar.style.fill;
        columns.push({ centerX, bar, barFill: origFill, dots: [] });
    }

    // 折线平滑 + 数据点
    const linePlots = svg.querySelectorAll('[class*="line-plot"]');
    for (const plot of linePlots) {
        const path = plot.querySelector('path');
        if (!path) continue;
        const d = path.getAttribute('d');
        if (!d) continue;

        const points = extractPoints(d);

        // 将折线点的 x 对齐到 bar 的 centerX，再平滑
        const alignedPoints = points.map(([cx, cy], idx) => {
            if (idx < columns.length) return [columns[idx].centerX, cy];
            // 超出列数的点，找最近的列
            let closest = cx, minDist = Infinity;
            for (const col of columns) {
                const dist = Math.abs(col.centerX - cx);
                if (dist < minDist) { minDist = dist; closest = col.centerX; }
            }
            return [closest, cy];
        });

        // 用对齐后的坐标重建 path 再平滑
        const alignedD = 'M' + alignedPoints.map(p => p.join(',')).join(' L');
        const smoothed = smoothLinePath(alignedD);
        if (smoothed) path.setAttribute('d', smoothed);

        const stroke = path.getAttribute('stroke') || path.style.stroke || profile.flowchartPalettes[0].nodeBorder;
        for (let pi = 0; pi < alignedPoints.length; pi++) {
            const [cx, cy] = alignedPoints[pi];
            const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            dot.setAttribute('cx', cx);
            dot.setAttribute('cy', cy);
            dot.setAttribute('r', '4');
            dot.setAttribute('fill', profile.pointFill);
            dot.setAttribute('stroke', stroke);
            dot.setAttribute('stroke-width', '2');
            dot.style.transition = 'fill 0.15s ease';
            plot.appendChild(dot);

            if (pi < columns.length) {
                columns[pi].dots.push({ dot, stroke });
            }
        }
    }

    // 如果没有 bar 但有折线点，按点的 x 创建列
    if (columns.length === 0) {
        const allDots = svg.querySelectorAll('.xychart-dot');
        // fallback: 不做列 hover
        return;
    }

    // ── 解析数据值用于 tooltip ──
    const barValues = parseChartValues(mermaidCode, 'bar');
    const lineValues = parseChartValues(mermaidCode, 'line');
    const xLabels = parseXLabels(mermaidCode);
    // ── 创建透明竖条热区，覆盖整列 ──
    const hitGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    hitGroup.setAttribute('class', 'xychart-hit-zones');
    svg.appendChild(hitGroup);

    for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        const bar = col.bar;
        const barX = parseFloat(bar.getAttribute('x'));
        const barW = parseFloat(bar.getAttribute('width'));
        const hitX = col.centerX - barW;
        const hitW = barW * 2;

        const hitRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        hitRect.setAttribute('x', hitX);
        hitRect.setAttribute('y', chartTop);
        hitRect.setAttribute('width', hitW);
        hitRect.setAttribute('height', chartBottom - chartTop);
        hitRect.setAttribute('fill', 'transparent');
        hitRect.style.cursor = 'pointer';
        hitGroup.appendChild(hitRect);

        // tooltip 只显示 bar 值（优先）或 line 值
        const tipText = barValues[i] !== undefined ? formatNumber(barValues[i])
            : lineValues[i] !== undefined ? formatNumber(lineValues[i]) : '';

        hitRect.addEventListener('mouseenter', (e) => {
            for (const { dot } of col.dots) {
                dot.setAttribute('fill', profile.hoverColor);
            }
            if (tipText) showTooltip(tipText, e);
        });
        hitRect.addEventListener('mousemove', (e) => {
            if (tipText) showTooltip(tipText, e);
        });
        hitRect.addEventListener('mouseleave', () => {
            for (const { dot } of col.dots) {
                dot.setAttribute('fill', profile.pointFill);
            }
            hideTooltip();
        });
    }

    return svg;
}

/** 从 SVG path d 属性提取坐标点 */
function extractPoints(d) {
    const points = [];
    const parts = d.replace(/([ML])/g, '\n$1').split('\n').filter(Boolean);
    for (const part of parts) {
        const cmd = part[0];
        const coords = part.slice(1).trim().split(/[\s,]+/).map(Number);
        if ((cmd === 'M' || cmd === 'L') && coords.length >= 2) {
            points.push([coords[0], coords[1]]);
        }
    }
    return points;
}

/**
 * 单调三次样条（Fritsch-Carlson）—— 保证曲线不超调
 */
function smoothLinePath(d) {
    const pts = extractPoints(d);
    const n = pts.length;
    if (n < 3) return null;

    // 计算每段的斜率 delta 和切线 m
    const dx = [], dy = [], delta = [];
    for (let i = 0; i < n - 1; i++) {
        dx[i] = pts[i + 1][0] - pts[i][0];
        dy[i] = pts[i + 1][1] - pts[i][1];
        delta[i] = dx[i] === 0 ? 0 : dy[i] / dx[i];
    }

    // 初始切线：三点中心差分
    const m = new Array(n);
    m[0] = delta[0];
    m[n - 1] = delta[n - 2];
    for (let i = 1; i < n - 1; i++) {
        if (delta[i - 1] * delta[i] <= 0) {
            m[i] = 0; // 单调性改变，切线为 0
        } else {
            m[i] = (delta[i - 1] + delta[i]) / 2;
        }
    }

    // Fritsch-Carlson 修正：保证单调性
    for (let i = 0; i < n - 1; i++) {
        if (Math.abs(delta[i]) < 1e-12) {
            m[i] = 0;
            m[i + 1] = 0;
        } else {
            const alpha = m[i] / delta[i];
            const beta = m[i + 1] / delta[i];
            // 限制在圆内以保证单调
            const s = alpha * alpha + beta * beta;
            if (s > 9) {
                const t = 3 / Math.sqrt(s);
                m[i] = t * alpha * delta[i];
                m[i + 1] = t * beta * delta[i];
            }
        }
    }

    // 生成三次贝塞尔路径
    let result = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < n - 1; i++) {
        const seg = dx[i] / 3;
        const cp1x = pts[i][0] + seg;
        const cp1y = pts[i][1] + m[i] * seg;
        const cp2x = pts[i + 1][0] - seg;
        const cp2y = pts[i + 1][1] - m[i + 1] * seg;
        result += ` C${cp1x},${cp1y} ${cp2x},${cp2y} ${pts[i + 1][0]},${pts[i + 1][1]}`;
    }
    return result;
}

const decodeMermaidCode = value => {
    if (!value) return '';
    try {
        return decodeURIComponent(value);
    } catch (_error) {
        return value;
    }
};

const encodeMermaidCode = value => {
    if (!value) return '';
    try {
        return encodeURIComponent(value);
    } catch (_error) {
        return value;
    }
};

// 从 Mermaid 节点中读取原始代码。这里必须保持无异常，避免坏属性拖垮整篇文档。
function getMermaidCodeFromElement(element) {
    if (!element) return '';
    try {
        const encodedAttr = element.getAttribute?.('data-mermaid-code') || '';
        const existingCode = decodeMermaidCode(encodedAttr);
        const sourceNode = element.querySelector?.('.mermaid-source');
        const rawSource = sourceNode ? sourceNode.textContent : element.textContent || '';
        const raw = existingCode || rawSource;
        return raw ? raw.trim() : '';
    } catch (error) {
        console.warn('[MermaidRenderer] 读取 Mermaid 代码失败', error);
        return '';
    }
}

// Mermaid 失败时只降级当前 block，不能让异常继续冒泡影响 Markdown 打开。
function showMermaidFallback(element, code, error, uniqueId = '') {
    try {
        if (error) {
            console.warn('[MermaidRenderer] 渲染失败', error);
        }
        if (uniqueId) {
            // mermaid.render 在 parse/draw 失败的 throw 路径上不会清理临时 div，
            // 会把"Syntax error"炸弹 SVG 留在 <body> 下的 #d{id}/#i{id} 里污染布局。
            document.getElementById(`d${uniqueId}`)?.remove();
            document.getElementById(`i${uniqueId}`)?.remove();
            document.getElementById(uniqueId)?.remove();
        }
        element.setAttribute('data-processed', 'true');
        element.classList.remove('mermaid--rendered');
        element.classList.add('mermaid--failed');
        element.innerHTML = '';
        const fallback = document.createElement('pre');
        fallback.className = 'mermaid-fallback';
        fallback.textContent = code || '';
        element.appendChild(fallback);
    } catch (fallbackError) {
        console.warn('[MermaidRenderer] Mermaid fallback 渲染失败', fallbackError);
    }
}

// 从 mermaid 代码中解析数值
function parseChartValues(mermaidCode, type = 'bar') {
    if (!mermaidCode) return [];
    const re = new RegExp(type + '\\s*\\[([^\\]]+)\\]');
    const match = mermaidCode.match(re);
    return match ? match[1].split(',').map(v => v.trim()) : [];
}

/**
 * 判断 Mermaid 源码是否包含可用于数值提示的图表数据。
 * 流程图同样由 rect 组成，必须先用源码类型隔离，避免把节点误判成柱形并画出竖线。
 */
export function hasInteractiveChartValues(mermaidCode) {
    return parseChartValues(mermaidCode, 'bar').length > 0 || parseChartValues(mermaidCode, 'line').length > 0;
}

function parseXLabels(mermaidCode) {
    if (!mermaidCode) return [];
    const match = mermaidCode.match(/x-axis\s*\[([^\]]+)\]/);
    return match ? match[1].split(',').map(v => v.trim().replace(/^["']|["']$/g, '')) : [];
}

// 创建浮层 tooltip 元素
function createTooltipElement() {
    let tooltip = document.getElementById('mermaid-chart-tooltip');
    if (!tooltip) {
        tooltip = document.createElement('div');
        tooltip.id = 'mermaid-chart-tooltip';
        tooltip.style.cssText = `
            position: fixed;
            background: rgba(0, 0, 0, 0.8);
            color: white;
            padding: 8px 12px;
            border-radius: var(--floating-panel-radius, 14px);
            font-size: 14px;
            pointer-events: none;
            z-index: 10000;
            display: none;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
        `;
        document.body.appendChild(tooltip);
    }
    return tooltip;
}

// 格式化数字，添加千位分隔符
function formatNumber(value) {
    const num = parseFloat(value);
    if (isNaN(num)) return value;
    return num.toLocaleString('en-US');
}

// tooltip 生命周期兜底:anchor 被从 DOM 摘掉时(例如关闭 tab),
// 没有 mouseleave 触发,通过 MutationObserver 主动 hide。
let _tooltipAnchor = null;
let _tooltipObserver = null;

// 显示 tooltip
function showTooltip(value, event) {
    const tooltip = createTooltipElement();
    tooltip.textContent = value;
    tooltip.style.display = 'block';
    tooltip.style.left = event.clientX + 10 + 'px';
    tooltip.style.top = event.clientY + 10 + 'px';
    _tooltipAnchor = event?.currentTarget || event?.target || null;
    if (_tooltipAnchor && !_tooltipObserver) {
        _tooltipObserver = new MutationObserver(() => {
            if (!_tooltipAnchor || !_tooltipAnchor.isConnected) hideTooltip();
        });
        _tooltipObserver.observe(document.body, { childList: true, subtree: true });
    }
}

// 隐藏 tooltip
function hideTooltip() {
    const tooltip = document.getElementById('mermaid-chart-tooltip');
    if (tooltip) {
        tooltip.style.display = 'none';
    }
    _tooltipAnchor = null;
    if (_tooltipObserver) {
        _tooltipObserver.disconnect();
        _tooltipObserver = null;
    }
}

// 为 mermaid 图表节点添加 hover tooltip
function addTooltipsToNodes(svgElement, mermaidCode) {
    if (!svgElement) return;
    // xychart 的 tooltip 由 polishXYChart 处理
    if (svgElement.querySelector('[class*="bar-plot"], [class*="line-plot"]')) return;

    // 流程图节点也是 rect；没有 bar/line 数据时不能创建柱形图的 hover 指示线。
    if (!hasInteractiveChartValues(mermaidCode)) return;

    // 解析图表数值
    const values = parseChartValues(mermaidCode);

    // 查找所有 rect 元素（柱状图的条）
    const rects = Array.from(svgElement.querySelectorAll('rect'));

    // 过滤掉背景和坐标轴的 rect，只保留数据条
    // 背景通常宽度很大，数据条的宽度相对小
    const dataRects = rects.filter(rect => {
        const width = parseFloat(rect.getAttribute('width') || 0);
        const height = parseFloat(rect.getAttribute('height') || 0);
        // 过滤掉背景（宽度太大）和太小的元素
        return width < 100 && height > 0;
    });

    // 按 x 坐标从左到右排序（确保顺序和数据一致）
    dataRects.sort((a, b) => {
        const xA = parseFloat(a.getAttribute('x') || 0);
        const xB = parseFloat(b.getAttribute('x') || 0);
        return xA - xB;
    });

    // 预先计算每个柱子的中心 x 坐标
    const barCenters = dataRects.map(rect => {
        const x = parseFloat(rect.getAttribute('x') || 0);
        const width = parseFloat(rect.getAttribute('width') || 0);
        return x + width / 2;
    });

    let currentHighlightIndex = -1;

    // 创建指示器竖线
    const indicator = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    indicator.setAttribute('stroke', 'rgba(0, 0, 0, 0.3)');
    indicator.setAttribute('stroke-width', '1');
    indicator.setAttribute('y1', '0');
    indicator.setAttribute('y2', svgElement.getAttribute('height') || '300');
    indicator.style.transition = 'opacity 0.1s ease-out';
    indicator.style.pointerEvents = 'none';
    indicator.style.opacity = '0';
    svgElement.appendChild(indicator);

    // 找到离鼠标最近的柱子
    function findNearestBar(mouseX) {
        let nearestIndex = 0;
        let minDistance = Infinity;

        barCenters.forEach((centerX, index) => {
            const distance = Math.abs(centerX - mouseX);
            if (distance < minDistance) {
                minDistance = distance;
                nearestIndex = index;
            }
        });

        return nearestIndex;
    }

    // 高亮指定的柱子
    function highlightBar(index) {
        // 清除之前的高亮
        if (currentHighlightIndex >= 0 && currentHighlightIndex < dataRects.length) {
            dataRects[currentHighlightIndex].style.opacity = '1';
        }

        // 设置新的高亮
        if (index >= 0 && index < dataRects.length) {
            dataRects[index].style.opacity = '0.8';
            currentHighlightIndex = index;

            // 淡出 -> 移动 -> 淡入
            const centerX = barCenters[index];

            // 淡出
            indicator.style.opacity = '0';

            // 等淡出完成后移动位置并淡入
            setTimeout(() => {
                indicator.setAttribute('x1', centerX);
                indicator.setAttribute('x2', centerX);
                indicator.style.opacity = '1';
            }, 100);
        }
    }

    // 在整个 SVG 上监听鼠标移动
    svgElement.addEventListener('mousemove', (e) => {
        // 获取 SVG 的边界
        const svgRect = svgElement.getBoundingClientRect();
        // 计算鼠标在 SVG 坐标系中的 x 位置
        const mouseX = e.clientX - svgRect.left;

        // 找到最近的柱子
        const nearestIndex = findNearestBar(mouseX);

        // 如果和当前高亮的不同，更新高亮
        if (nearestIndex !== currentHighlightIndex) {
            highlightBar(nearestIndex);
        }

        // 显示 tooltip
        if (nearestIndex >= 0 && nearestIndex < values.length) {
            showTooltip(values[nearestIndex], e);
        }
    });

    // 鼠标离开 SVG 时隐藏 tooltip 和高亮
    svgElement.addEventListener('mouseleave', () => {
        hideTooltip();
        indicator.style.opacity = '0';
        if (currentHighlightIndex >= 0 && currentHighlightIndex < dataRects.length) {
            dataRects[currentHighlightIndex].style.opacity = '1';
            currentHighlightIndex = -1;
        }
    });

    // 设置鼠标样式
    svgElement.style.cursor = 'pointer';
}

/**
 * 挂载独立 SVG 实例并恢复交互，缓存原始 SVG 不会重复累积圆点、裁剪或事件。
 * 保留 Mermaid 生成的宽度上限，避免窄图在宽页面里被放大。
 */
function mountMermaidSvg(element, cached, code, profile, layoutWidth) {
    viewportObserver.forget(element);
    element.removeAttribute('data-mermaid-deferred');
    const id = allocateMermaidRenderId(element);
    element.innerHTML = rekeyCachedMermaidSvg(cached.svg, cached.renderId, id);
    const svg = element.querySelector('svg');
    if (!svg) throw new Error('Mermaid did not return an SVG.');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.style.overflow = 'visible';
    svg.style.display = 'block';
    svg.style.background = 'transparent';
    if (!cached.pele && !layoutWidth && !svg.getAttribute('aria-roledescription')?.startsWith('stateDiagram')) {
        stripSvgBackground(svg);
        polishFlowchart(svg, profile);
        polishSequence(svg, profile);
        thinAxisTicks(svg);
        addTooltipsToNodes(polishXYChart(svg, code, profile) || svg, code);
    }
    element.style.minHeight = '';
    element.setAttribute('data-processed', 'true');
    element.setAttribute('data-mermaid-theme', profile.key);
    element.setAttribute('data-mermaid-layout-width', layoutWidth || '');
    element.classList.remove('mermaid--failed');
    element.classList.add('mermaid--rendered');
    cached.height = element.offsetHeight;
}

/** 缓存命中不加载 Mermaid；异步布局返回后只允许当前源码和主题写回。 */
async function renderSingleMermaid(element, code, profile, layoutWidth, shouldCommit) {
    let renderId = '';
    try {
        if (!shouldCommit()) return;
        const key = getMermaidCacheKey(code, profile, layoutWidth);
        let cached = renderScheduler.getCached(key);
        if (!cached) {
            try {
                const { renderPeleMermaid } = await import('virtual:mark2-mermaid-trial');
                if (!shouldCommit()) return;
                if (renderPeleMermaid) {
                    renderId = allocateMermaidRenderId(element);
                    const svg = await renderPeleMermaid(code, renderId, layoutWidth, profile, document.documentElement);
                    if (!shouldCommit()) return;
                    cached = { svg, renderId, pele: true, height: 0 };
                    renderScheduler.setCached(key, cached);
                }
            } catch (error) {
                console.warn('[MermaidRenderer] Pele 回退到官方渲染器', error);
            }
        }
        if (!cached) {
            const mermaid = await loadMermaid();
            if (!shouldCommit()) return;
            configureMermaid(mermaid, profile, code);
            renderId = allocateMermaidRenderId(element);
            const host = getMermaidRenderHost(layoutWidth);
            const first = await mermaid.render(renderId, code, host);
            let svg = stripEmptyDimensionAttrs(first.svg);
            const fittingWidth = getGanttWidthForLabels(host, svg, layoutWidth);
            if (fittingWidth > layoutWidth && shouldCommit()) {
                renderId = allocateMermaidRenderId(element);
                const fitted = await mermaid.render(renderId, code, getMermaidRenderHost(fittingWidth));
                svg = stripEmptyDimensionAttrs(fitted.svg);
            }
            if (!shouldCommit()) return;
            cached = { svg, renderId, height: 0 };
            renderScheduler.setCached(key, cached);
        }
        if (shouldCommit()) mountMermaidSvg(element, cached, code, profile, layoutWidth);
    } catch (error) {
        if (shouldCommit()) {
            element.style.minHeight = '';
            showMermaidFallback(element, code, error, renderId);
        }
    }
}

/** 当前视口及邻近区域优先，远处的图交给视口观察器。 */
function mermaidRenderPriority(element) {
    const rect = element.getBoundingClientRect();
    if (!rect.width) return 3;
    const height = window.innerHeight || document.documentElement.clientHeight;
    if (rect.bottom >= 0 && rect.top <= height) return 0;
    if (rect.bottom >= -height && rect.top <= height * 2) return 1;
    return 2;
}

/** 阅读时按视口绘制，导出通过 eager 补齐全文；重复调用共享任务，旧文档不会写回。 */
export async function renderMermaidIn(rootElement, { eager = false } = {}) {
    if (typeof window === 'undefined' || !rootElement) return;
    try {
        const profile = resolveMermaidThemeProfile(document.documentElement);
        const revision = themeRevision;
        viewportObserver.pruneDisconnected();
        const candidates = [
            ...(rootElement.matches?.('.mermaid') ? [rootElement] : []),
            ...Array.from(rootElement.querySelectorAll?.('.mermaid') || []),
        ];
        const tasks = [];
        for (const element of candidates) {
            const code = getMermaidCodeFromElement(element);
            if (!code) { element.setAttribute('data-processed', 'true'); continue; }
            const gantt = isGanttSource(code);
            element.classList.toggle('mermaid--gantt', gantt);
            const layoutWidth = gantt ? getGanttLayoutWidth(element) : 0;
            if (gantt) observeGanttWidth(element, layoutWidth);
            if (element.getAttribute('data-processed') === 'true'
                && element.getAttribute('data-mermaid-theme') === profile.key
                && (element.getAttribute('data-mermaid-layout-width') || '') === String(layoutWidth || '')
                && element.querySelector('svg') && !element.classList.contains('mermaid--failed')) {
                viewportObserver.forget(element);
                element.removeAttribute('data-mermaid-deferred');
                continue;
            }
            element.setAttribute('data-mermaid-code', encodeMermaidCode(code));
            element.setAttribute('data-processed', 'false');
            const key = getMermaidCacheKey(code, profile, layoutWidth);
            const cached = renderScheduler.getCached(key);
            // 首次打开先预留位置；主题切换保留现有 SVG，避免整篇文档闪空或滚动跳动。
            if (!element.querySelector('svg')) element.style.minHeight = `${cached?.height || 160}px`;
            if (!eager && typeof IntersectionObserver === 'function' && mermaidRenderPriority(element) > 1) {
                element.setAttribute('data-mermaid-deferred', 'true');
                viewportObserver.defer(element);
                continue;
            }
            viewportObserver.forget(element);
            element.removeAttribute('data-mermaid-deferred');
            tasks.push(renderScheduler.enqueue({ element, key: `${revision}:${key}`,
                isCurrent: () => element.isConnected && revision === themeRevision
                    && getMermaidCodeFromElement(element) === code,
                priority: () => mermaidRenderPriority(element),
                run: shouldCommit => renderSingleMermaid(element, code, profile, layoutWidth, shouldCommit),
            }));
        }
        const results = await Promise.allSettled(tasks);
        for (const result of results) {
            if (result.status === 'rejected') console.warn('[MermaidRenderer] 渲染调度失败', result.reason);
        }
        // 导出期间也可能切换外观；补齐最新主题后再允许调用方克隆静态正文。
        if (eager && revision !== themeRevision && rootElement.isConnected) {
            await renderMermaidIn(rootElement, { eager: true });
        }
    } catch (error) {
        console.warn('[MermaidRenderer] Mermaid 批量渲染失败', error);
    }
}

/** 外观变化使旧任务失效，并优先更新可见图表，保留有界主题缓存。 */
export function invalidateMermaidTheme() {
    themeRevision += 1;
    if (typeof document === 'undefined') return Promise.resolve();
    hideTooltip();
    return renderMermaidIn(document);
}
