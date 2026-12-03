/** 通过 Pele 的 SVG API 提供独立的沙盒渲染路径。 */
import { renderAsync } from 'pele/lazy';

const GANTT_DEFAULT_WIDTH = 960;

/** 从实际皮肤读取真实明暗颜色，避免把 Classic 的 SVG 反色前配色用于 Pele。 */
function applyPeleTheme(svg, root, editorial) {
    const styles = root.ownerDocument.defaultView.getComputedStyle(root);
    const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
    const dark = root.dataset.themeAppearance === 'dark';
    const prefix = editorial ? '--editorial-palette' : '--classic-palette';
    const paper = dark ? '#151c25' : '#ffffff';
    const ink = dark ? '#f0f3f8' : '#24292f';
    const muted = dark ? '#b5bdc9' : '#57606a';
    const surface = dark ? '#222a38' : '#f6f8fa';
    const colors = {
        bg: read(editorial ? `${prefix}-paper` : `${prefix}-md-paper`, paper),
        fg: read(`${prefix}-ink`, ink),
        muted: read(`${prefix}-muted`, muted),
        line: read(`${prefix}-muted`, muted),
        surface: read(editorial ? `${prefix}-md-surface` : `${prefix}-surface`, surface),
        'surface-alt': read(editorial ? `${prefix}-chart-secondary` : `${prefix}-inline-code`, surface),
        border: read(`${prefix}-rule`, muted),
        accent: read(`${prefix}-accent`, dark ? '#79c0ff' : '#1f6feb'),
    };
    for (const [name, color] of Object.entries(colors)) svg.style.setProperty(`--pele-${name}`, color);
}

/** 使用 Pele 的尺寸和布局参数；甘特图采用较宽的可滚动画布。 */
export async function renderPeleMermaid(code, idPrefix, layoutWidth, profile, root, ganttBarHeight) {
    const width = Math.max(GANTT_DEFAULT_WIDTH, layoutWidth);
    const styles = root.ownerDocument.defaultView.getComputedStyle(root);
    const fontFamily = styles.getPropertyValue('--editor-font-family').trim()
        || (profile.editorial ? '"Iowan Old Style", "Songti SC", Georgia, serif' : profile.themeVariables.fontFamily);
    const result = await renderAsync(code, {
        idPrefix,
        autoDirection: false,
        responsive: false,
        imageSchemes: [],
        fontFamily,
        ...(layoutWidth ? {
            maxWidth: width,
            config: { gantt: { useWidth: width, ...(ganttBarHeight ? { barHeight: ganttBarHeight } : {}) } },
        } : {}),
    });
    const document = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
    const svg = document.documentElement;
    if (svg.localName !== 'svg') throw new Error('Pele did not return a valid SVG.');
    applyPeleTheme(svg, root, profile.editorial);
    return new XMLSerializer().serializeToString(svg);
}
