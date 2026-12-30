import { stripFolio } from './folioExport.js';
import { desktopDir, join } from '@tauri-apps/api/path';
import { getBundledStyles, getThemeStyles } from '../config/bundled-styles.js';
import { detectMimeType, resolveImagePath } from './imageResolver.js';
import { getAppServices } from '../services/appServices.js';
import { renderMermaidIn } from './mermaidRenderer.js';

// 截图四周留白 —— 避免内容贴边
const PNG_PAD_X = 48;
const PNG_PAD_TOP = 40;
const PNG_PAD_BOTTOM = 28;

// 手机图导出参数（429px 逻辑宽，@3x 输出 1287px）
const MOBILE_TOTAL_WIDTH = 429;
const MOBILE_PAD_X = 2;
const MOBILE_PAD_TOP = 44;
const MOBILE_PAD_BOTTOM = 28;

export function formatTimestampForFilename(date) {
    const pad = (value) => String(value).padStart(2, '0');
    const year = date.getFullYear();
    const month = pad(date.getMonth() + 1);
    const day = pad(date.getDate());
    const hours = pad(date.getHours());
    const minutes = pad(date.getMinutes());
    const seconds = pad(date.getSeconds());
    return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

export async function buildDefaultScreenshotPath() {
    const timestamp = formatTimestampForFilename(new Date());
    const fileName = `Mark2-Screenshot-${timestamp}.png`;

    try {
        const desktop = await desktopDir();
        if (desktop && desktop.length > 0) {
            return await join(desktop, fileName);
        }
    } catch (error) {
        console.warn('无法获取桌面路径，使用默认文件名', error);
    }

    return fileName;
}

export async function buildDefaultCardImagePath(label) {
    const timestamp = formatTimestampForFilename(new Date());
    const normalized = (label || 'Card').toString().trim();
    const slug = normalized
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'card';
    const fileName = `Mark2-Card-${slug}-${timestamp}.png`;

    try {
        const desktop = await desktopDir();
        if (desktop && desktop.length > 0) {
            return await join(desktop, fileName);
        }
    } catch (error) {
        console.warn('无法获取桌面路径，使用默认文件名', error);
    }

    return fileName;
}

export async function buildDefaultPdfPath() {
    const timestamp = formatTimestampForFilename(new Date());
    const fileName = `Mark2-Export-${timestamp}.pdf`;

    try {
        const desktop = await desktopDir();
        if (desktop && desktop.length > 0) {
            return await join(desktop, fileName);
        }
    } catch (error) {
        console.warn('无法获取桌面路径，使用默认文件名', error);
    }

    return fileName;
}

function resolveCaptureElement(viewElement) {
    const activePane = viewElement.querySelector('.view-pane.is-active');
    if (!activePane) {
        return viewElement;
    }

    // Map each view pane to the DOM nodes that preserve its intended padding/margins
    const selectorsByPane = {
        markdown: ['.markdown-content', '[data-markdown-editor-host]', '.tiptap-editor'],
        code: ['.code-editor-pane', '.code-editor__instance', '.cm-editor'],
        image: ['.image-viewer-content', '.image-viewer'],
        media: ['.media-viewer__content', '.media-viewer'],
        spreadsheet: ['.spreadsheet-viewer__body', '.spreadsheet-viewer'],
        pdf: ['.pdf-viewer__body', '.pdf-viewer'],
        unsupported: ['.unsupported-viewer-content', '.unsupported-viewer'],
    };

    const paneKey = activePane.dataset?.pane || '';
    const selectors = selectorsByPane[paneKey] || [];
    for (const selector of selectors) {
        const match = activePane.matches(selector) ? activePane : activePane.querySelector(selector);
        if (match) {
            return match;
        }
    }

    return activePane;
}

function applyCenteredExportStyles({
    viewElement,
    captureContainer,
    wrapper,
    clone,
    scrollWidth,
}) {
    const viewportWidth = viewElement.clientWidth || 1000;
    const containerWidth = Math.max(scrollWidth, viewportWidth) + PNG_PAD_X * 2;

    captureContainer.style.width = `${containerWidth}px`;
    wrapper.style.width = `${containerWidth}px`;

    // 居中模式：用 block + margin auto 代替 flex 居中，
    // 避免 SVG foreignObject 渲染 flex 时产生异常空白
    clone.style.display = 'block';
    clone.style.maxWidth = '800px';
    clone.style.width = '100%';
    clone.style.minHeight = 'auto';
    clone.style.height = 'auto';
    clone.style.marginLeft = 'auto';
    clone.style.marginRight = 'auto';

    const tiptapEditor = clone.querySelector('.tiptap-editor');
    if (tiptapEditor) {
        tiptapEditor.style.maxWidth = '800px';
        tiptapEditor.style.width = '100%';
        tiptapEditor.style.minHeight = 'auto';
        tiptapEditor.style.height = 'auto';
    }

    const markdownContent = clone.querySelector('.markdown-content');
    if (markdownContent) {
        markdownContent.style.minHeight = 'auto';
        markdownContent.style.height = 'auto';
    }
}

function buildContentWrapper({ clone, isCentered }) {
    const contentWrapper = document.createElement('div');
    contentWrapper.style.display = 'block';
    contentWrapper.style.width = '100%';
    contentWrapper.style.boxSizing = 'border-box';

    if (isCentered) {
        // 居中模式：用 margin auto 水平居中，不使用 flex
        clone.style.marginLeft = 'auto';
        clone.style.marginRight = 'auto';
    }

    contentWrapper.appendChild(clone);
    return contentWrapper;
}

function buildExportFooter({ isCentered }) {
    // 统一 footer 容器，显式控制虚线和品牌标记的层级，避免导出图里出现虚线被中途遮断。
    const footer = document.createElement('div');
    footer.style.position = 'relative';
    footer.style.width = '100%';
    footer.style.marginTop = '5px';
    footer.style.minHeight = '32px';
    footer.style.boxSizing = 'border-box';

    const separator = document.createElement('div');
    separator.style.position = 'absolute';
    separator.style.left = '0';
    separator.style.right = '0';
    separator.style.top = '50%';
    separator.style.transform = 'translateY(-50%)';
    separator.style.height = '0';
    separator.style.borderTop = '1px dashed rgba(125, 125, 125, 0.2)';
    separator.style.zIndex = '1';

    const brandingWrapper = document.createElement('div');
    brandingWrapper.style.position = 'relative';
    brandingWrapper.style.zIndex = '2';
    brandingWrapper.style.display = 'flex';
    brandingWrapper.style.justifyContent = 'flex-end';
    brandingWrapper.style.paddingRight = '30px';
    brandingWrapper.style.paddingTop = '42px';

    const brandingLabel = document.createElement('span');
    brandingLabel.textContent = 'MARK2';
    brandingLabel.style.display = 'inline-block';
    brandingLabel.style.padding = '2px 8px';
    brandingLabel.style.fontSize = '9px';
    brandingLabel.style.fontWeight = '600';
    brandingLabel.style.fontStyle = 'italic';
    brandingLabel.style.fontFamily =
        "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
    brandingLabel.style.letterSpacing = '0.03em';
    brandingLabel.style.color = '#ffffff';
    brandingLabel.style.background = '#de3d3deb';
    brandingWrapper.appendChild(brandingLabel);

    if (isCentered) {
        footer.style.marginTop = 'auto';
    }

    footer.appendChild(separator);
    footer.appendChild(brandingWrapper);
    return footer;
}


export async function captureViewContent(options = {}) {
    const isMobile = !!options.mobile;
    const viewElement = document.getElementById('viewContent');
    if (!viewElement) {
        throw new Error('无法找到 viewContent 元素');
    }

    const captureElement = resolveCaptureElement(viewElement);
    // 阅读时离屏图可能尚未绘制，截图整篇文档前先补齐。
    await renderMermaidIn(captureElement, { eager: true });

    const transparentValues = new Set(['rgba(0, 0, 0, 0)', 'transparent']);
    const getBackground = (element) => {
        const color = window.getComputedStyle(element).backgroundColor;
        return color && !transparentValues.has(color) ? color : null;
    };

    const bodyBackground = getBackground(document.body);
    const backgroundColor =
        getBackground(captureElement) ||
        getBackground(viewElement) ||
        bodyBackground ||
        '#ffffff';

    const padX = isMobile ? MOBILE_PAD_X : PNG_PAD_X;
    const padTop = isMobile ? MOBILE_PAD_TOP : PNG_PAD_TOP;
    const padBottom = isMobile ? MOBILE_PAD_BOTTOM : PNG_PAD_BOTTOM;
    const scale = isMobile ? 3 : Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);

    const scrollWidth = Math.ceil(
        Math.max(
            captureElement.scrollWidth,
            captureElement.offsetWidth,
            captureElement.clientWidth
        )
    );

    const contentWidth = isMobile ? MOBILE_TOTAL_WIDTH - padX * 2 : scrollWidth;
    const outerWidth = isMobile ? MOBILE_TOTAL_WIDTH : scrollWidth + padX * 2;

    const wrapper = document.createElement('div');
    wrapper.style.position = 'fixed';
    wrapper.style.left = '-100000px';
    wrapper.style.top = '0';
    wrapper.style.padding = '0';
    wrapper.style.margin = '0';
    wrapper.style.background = backgroundColor;
    wrapper.style.width = `${outerWidth}px`;
    wrapper.style.pointerEvents = 'none';
    wrapper.style.zIndex = '-1';

    const clone = stripFolio(captureElement.cloneNode(true));
    await embedImagesAsBase64(clone);
    clone.style.paddingBottom = '0px';
    clone.style.marginBottom = '0px';
    clone.style.width = `${contentWidth}px`;
    clone.style.maxWidth = `${contentWidth}px`;
    clone.style.boxSizing = 'border-box';

    // 隐藏不需要导出的 UI 元素
    clone.querySelectorAll('.code-copy-button').forEach(btn => { btn.style.display = 'none'; });

    const captureContainer = document.createElement('div');
    captureContainer.style.display = 'block';
    captureContainer.style.width = `${outerWidth}px`;
    captureContainer.style.boxSizing = 'border-box';
    captureContainer.style.padding = `${padTop}px ${padX}px ${padBottom}px`;

    const centeredPane = document.querySelector('.view-pane.markdown-pane.content-centered');
    const isCentered = !isMobile && centeredPane !== null;

    if (isMobile) {
        clone.style.display = 'block';
        const tiptapEditor = clone.querySelector('.tiptap-editor');
        if (tiptapEditor) {
            tiptapEditor.style.maxWidth = `${contentWidth}px`;
            tiptapEditor.style.width = '100%';
            tiptapEditor.style.minHeight = 'auto';
            tiptapEditor.style.height = 'auto';
        }
        const markdownContent = clone.querySelector('.markdown-content');
        if (markdownContent) {
            markdownContent.style.minHeight = 'auto';
            markdownContent.style.height = 'auto';
        }
    } else if (isCentered) {
        applyCenteredExportStyles({
            viewElement,
            captureContainer,
            wrapper,
            clone,
            scrollWidth,
        });
    }

    const contentWrapper = buildContentWrapper({ clone, isCentered, viewElement });
    captureContainer.appendChild(contentWrapper);

    const footer = buildExportFooter({ isCentered });
    captureContainer.appendChild(footer);

    wrapper.appendChild(captureContainer);
    document.body.appendChild(wrapper);

    await new Promise(resolve => requestAnimationFrame(resolve));
    await new Promise(resolve => requestAnimationFrame(resolve));

    try {
        await document.fonts?.ready;

        // SVG foreignObject 序列化后的 dataUrl 过大时 WebKit 会拒绝加载，
        // 实测 ~12000px 高度就逼近阈值。超限直接提示用户改用 PDF 导出。
        const totalHeight = captureContainer.offsetHeight;
        if (totalHeight > 12000) {
            throw new Error(
                `内容过长（${totalHeight}px），超出单张 PNG 导出上限。建议改用 PDF 导出，或将文档拆分后再导出。`
            );
        }

        const { domToPng } = await import('modern-screenshot');
        return await domToPng(captureContainer, {
            backgroundColor,
            scale,
        });
    } finally {
        if (wrapper.parentNode) {
            wrapper.parentNode.removeChild(wrapper);
        }
    }
}

export async function collectContentForPdf(activeViewMode, options = {}) {
    const viewElement = document.getElementById('viewContent');
    if (!viewElement) {
        throw new Error('无法找到 viewContent 元素');
    }

    const contentElement = resolveExportContentRoot(viewElement, activeViewMode);
    // PDF 不能依赖用户是否滚动浏览过每一张图。
    await renderMermaidIn(contentElement, { eager: true });
    const cssContent = await collectAllStyles(options);

    const clone = sanitizeExportNode(stripFolio(contentElement.cloneNode(true)));
    await embedImagesAsBase64(clone);

    let htmlContent;
    let pageWidth;
    if (options.pageFormat === 'a4') {
        // A4 格式：使用系统原生分页，不做前端分页计算
        const a4Footer = `<div class="mark2-a4-footer"><span class="mark2-a4-footer__label">MARK2</span></div>`;
        htmlContent = `<div class="mark2-export-wrapper mark2-export-wrapper--a4">${clone.outerHTML}${a4Footer}</div>`;
        pageWidth = Math.round((96 / 25.4) * 210); // A4 宽度 210mm
    } else {
        const branding = buildBrandingMarkup();
        htmlContent = `<div class="mark2-export-wrapper">${clone.outerHTML}${branding}</div>`;
        pageWidth = viewElement.clientWidth || 800;
    }

    const htmlAttributes = collectHtmlAttributes();
    return { htmlContent, cssContent, pageWidth, htmlAttributes };
}

async function collectAllStyles(options = {}) {
    const styles = [];

    const bundledStyles = getBundledStyles();
    if (bundledStyles) {
        styles.push(bundledStyles);
    }

    // 获取当前主题样式（从预加载的主题模块中获取，避免 Vite 开发模式下 fetch 返回 JS 模块）
    const themeLink = document.getElementById('markdown-theme-stylesheet');
    // 生产构建后的 CSS 文件名带 hash，优先读取加载器写入的稳定主题标识。
    const themeName = themeLink?.dataset.themeName || 'default';
    const themeStyles = getThemeStyles(themeName);
    if (themeStyles) {
        styles.push(themeStyles);
    }
    // PDF 始终使用白色纸张；Editorial 只保留字体与内容配色，不导出应用背景。
    const isEditorial = themeName === 'editorial';
    const exportBackground = '#ffffff';
    const exportFontOverride = isEditorial
        ? `:root { --editor-font-family: 'Iowan Old Style', 'Songti SC', 'Noto Serif CJK SC', Georgia, serif; }`
        : `:root { --editor-font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important; }
.tiptap-editor, .ProseMirror, .tiptap-editor *, .ProseMirror * {
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
}`;

    // Include runtime-injected <style> tags (e.g., editor/theme plugins).
    // 过滤掉包含主题选择器的样式，避免覆盖用户选择的主题
    const runtimeStyles = collectRuntimeStyles();
    if (runtimeStyles) {
        styles.push(runtimeStyles);
    }

    styles.push(`
html, body {
    height: auto !important;
    min-height: auto !important;
    overflow: visible !important;
}
body {
    margin: 0;
    padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    line-height: 1.6;
    background: ${exportBackground};
}
.view-pane {
    height: auto !important;
    position: static !important;
}
.mark2-export-wrapper {
    max-width: 900px;
    margin: 0 auto;
    width: 100%;
    box-sizing: border-box;
    padding: 106px 66px;
    background: ${exportBackground} !important;
}
/* 主题可以给编辑器根节点铺应用背景；PDF 只保留正文内部的语义底色。 */
.mark2-export-wrapper > .markdown-content,
.mark2-export-wrapper > .tiptap-editor,
.mark2-export-wrapper > .ProseMirror,
.mark2-export-wrapper > .cm-editor,
.mark2-export-wrapper > .tiptap-editor > .ProseMirror {
    background-color: transparent !important;
    background-image: none !important;
}
.mark2-export-wrapper .tiptap-editor,
.mark2-export-wrapper .ProseMirror,
.mark2-export-wrapper .cm-editor {
    max-width: 100% !important;
    width: 100% !important;
    box-sizing: border-box;
}
.mark2-export-wrapper > *:first-child,
.mark2-export-wrapper .tiptap-editor > *:first-child,
.mark2-export-wrapper .ProseMirror > *:first-child {
    margin-top: 0 !important;
    padding-top: 0 !important;
}
.code-copy-button {
    display: none !important;
}
/* 覆盖编辑器布局样式，避免 flex 和 min-height 导致导出高度膨胀 */
.markdown-content {
    display: block !important;
    min-height: auto !important;
    flex: none !important;
}
.tiptap-editor {
    min-height: auto !important;
    flex: none !important;
}
[data-markdown-editor-host] {
    display: block !important;
    position: static !important;
}
${exportFontOverride}
.mark2-export-branding {
    text-align: right;
    padding: 15mm 0 0 0;
}
.mark2-export-branding__label {
    display: inline-block;
    background: #ff3b30;
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    font-style: italic;
    letter-spacing: 0.3px;
    padding: 2px 10px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}
@page {
    margin: 20mm 6mm 20mm 6mm;
}
    `);

    if (options.pageFormat === 'a4') {
        styles.push(`
@page {
    size: A4;
    /* 左右 0：让 wrapper 自己的 padding 控制内容内边距（CSS layout 比 @page 更稳，
       不受 Chrome 打印对话框的 Margins 选项干扰）。 */
    margin: 20mm 0 25mm 0;
}
@media screen {
    html {
        background: #e8e8e8;
    }
    body {
        margin: 0;
        padding: 40px 0;
        background: #e8e8e8;
    }
    .mark2-export-wrapper--a4 {
        max-width: 210mm;
        margin: 0 auto;
        padding: 20mm 15mm;
        background: ${exportBackground};
        box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        box-sizing: border-box;
    }
}
@media print {
    html,
    body {
        margin: 0;
        padding: 0;
        background: #ffffff !important;
    }
    .mark2-export-wrapper--a4 {
        max-width: 100%;
        margin: 0;
        padding: 0 0.68in;
        background: #ffffff !important;
        box-shadow: none;
        box-sizing: border-box;
    }
    /* TipTap 把表头渲染在 tbody 中，避免分页时只把表头留在页底。 */
    .mark2-export-wrapper--a4 .tiptap-editor table tr:has(> th):not(:has(> td)) {
        break-after: avoid;
    }
}
.mark2-export-wrapper--a4 .tiptap-editor,
.mark2-export-wrapper--a4 .ProseMirror {
    max-width: 100% !important;
    width: 100% !important;
}
.mark2-export-wrapper--a4 img {
    max-width: 100%;
    height: auto;
    page-break-inside: avoid;
}
.mark2-export-wrapper--a4 pre,
.mark2-export-wrapper--a4 code {
    white-space: pre-wrap;
    word-wrap: break-word;
}
.mark2-export-wrapper--a4 h1,
.mark2-export-wrapper--a4 h2,
.mark2-export-wrapper--a4 h3,
.mark2-export-wrapper--a4 h4,
.mark2-export-wrapper--a4 h5,
.mark2-export-wrapper--a4 h6 {
    page-break-after: avoid;
}
.mark2-export-wrapper--a4 p,
.mark2-export-wrapper--a4 li {
    orphans: 2;
    widows: 2;
}
/* PDF 没有横向滚动，表格列宽须按纸面正文重新计算。 */
.mark2-export-wrapper--a4 .tiptap-editor .tableWrapper {
    overflow: visible;
    contain: none;
}
.mark2-export-wrapper--a4 .tiptap-editor table {
    width: 100% !important;
    min-width: 0 !important;
    table-layout: auto;
}
.mark2-export-wrapper--a4 .tiptap-editor table col {
    width: auto !important;
    min-width: 0 !important;
}
.mark2-export-wrapper--a4 .tiptap-editor table :is(th, td) {
    min-width: 0 !important;
    white-space: normal;
    overflow-wrap: anywhere;
}
.mark2-export-wrapper--a4 .tiptap-editor table :is(th, td) code {
    overflow-wrap: anywhere;
}
/* 多列表格缩小单元格留白，给数字和短表头留出更多空间。 */
.mark2-export-wrapper--a4 .tiptap-editor .tableWrapper--scrollable {
    font-size: calc(var(--editor-font-size, 16px) * 0.78);
    line-height: 1.4;
}
.mark2-export-wrapper--a4 .tiptap-editor .tableWrapper--scrollable :is(th, td) {
    padding: 4px 3px;
}
.mark2-a4-footer {
    text-align: right;
    padding-top: 10mm;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}
@media screen {
    .mark2-a4-footer {
        display: none;
    }
}
.mark2-a4-footer__label {
    display: inline-block;
    background: #ff3b30 !important;
    color: #ffffff !important;
    font-weight: 700;
    font-size: 10px;
    font-style: italic;
    letter-spacing: 0.3px;
    padding: 2px 10px;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}
        `);
    }

    if (isEditorial) {
        styles.push(`
.mark2-export-branding__label,
.mark2-a4-footer__label {
    background: transparent !important;
    color: #9c4b37 !important;
    font-family: Georgia, serif;
    font-style: normal;
    letter-spacing: 0.18em;
    padding: 0;
}
        `);
    }

    // 样式段之间需要真实换行，否则紧随其后的 @page 规则会被浏览器忽略。
    return styles.join('\n');
}

function collectRuntimeStyles() {
    if (typeof document === 'undefined') {
        return '';
    }

    const styleNodes = Array.from(document.querySelectorAll('style'));
    return styleNodes
        .map(node => node.textContent || '')
        .filter(Boolean)
        // 过滤掉包含主题变量定义的样式（避免 Vite 注入的主题样式覆盖用户选择的主题）
        .filter(css => !css.includes(':root[data-theme-appearance='))
        .join('\n');
}

function collectHtmlAttributes() {
    if (typeof document === 'undefined') {
        return {};
    }

    const htmlElement = document.documentElement;
    const appearance = htmlElement.getAttribute('data-theme-appearance');
    const appearancePreference = htmlElement.getAttribute('data-theme-appearance-preference');
    const appSkin = htmlElement.getAttribute('data-app-skin');
    const colorScheme = htmlElement.getAttribute('data-color-scheme');
    const inlineStyle = htmlElement.style?.cssText;
    const attributes = {};

    if (appearance) {
        attributes['data-theme-appearance'] = 'light';
    }
    if (appearancePreference) {
        attributes['data-theme-appearance-preference'] = 'light';
    }
    if (appSkin) {
        attributes['data-app-skin'] = appSkin;
    }
    if (colorScheme) {
        attributes['data-color-scheme'] = colorScheme;
    }
    if (inlineStyle) {
        attributes.style = normalizeHtmlStyleForExport(inlineStyle);
    }

    return attributes;
}

function normalizeHtmlStyleForExport(styleText) {
    const declarations = styleText
        .split(';')
        .map(item => item.trim())
        .filter(Boolean)
        .filter(item => !item.startsWith('color-scheme'));
    declarations.push('color-scheme: light');
    return declarations.join('; ') + ';';
}

function resolveExportContentRoot(viewElement, activeViewMode) {
    if (activeViewMode === 'markdown') {
        return (
            viewElement.querySelector('.tiptap-editor') ||
            viewElement.querySelector('.tiptap-editor .ProseMirror') ||
            viewElement
        );
    }
    if (activeViewMode === 'code') {
        return (
            viewElement.querySelector('.cm-editor .cm-content') ||
            viewElement.querySelector('.cm-editor') ||
            viewElement
        );
    }
    return (
        viewElement.querySelector('.tiptap-editor') ||
        viewElement.querySelector('.tiptap-editor .ProseMirror') ||
        viewElement
    );
}

function sanitizeExportNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) {
        return node;
    }
    // PDF / 卡片导出无法播视频，把 video-block 退化成可点击的链接
    downgradeVideoBlocksForExport(node);
    const stack = [node];
    while (stack.length) {
        const current = stack.pop();
        current.removeAttribute?.('contenteditable');
        current.removeAttribute?.('spellcheck');
        current.removeAttribute?.('role');
        current.removeAttribute?.('aria-label');
        current.removeAttribute?.('data-placeholder');
        if (current.childNodes) {
            for (const child of current.childNodes) {
                if (child.nodeType === Node.ELEMENT_NODE) {
                    stack.push(child);
                }
            }
        }
    }
    return node;
}

function downgradeVideoBlocksForExport(root) {
    const blocks = Array.from(root.querySelectorAll('.video-block, [data-type="video-block"]'));
    for (const block of blocks) {
        const videoEl = block.querySelector('video');
        const rawSrc = videoEl?.dataset?.originalSrc
            || block.getAttribute('data-src')
            || videoEl?.getAttribute('src')
            || '';
        const link = document.createElement('a');
        link.className = 'video-block-fallback';
        link.href = rawSrc || '#';
        link.textContent = rawSrc ? `▶ 视频：${rawSrc}` : '▶ 视频（无源）';
        block.replaceWith(link);
    }
}



function buildBrandingMarkup() {
    return `
<div class="mark2-export-branding">
    <span class="mark2-export-branding__label">MARK2</span>
</div>
    `.trim();
}

async function embedImagesAsBase64(element) {
    const images = Array.from(element.querySelectorAll('img'));
    if (images.length === 0) return;

    const tasks = images.map(async (img) => {
        const src = img.getAttribute('src') || '';
        const imagePath = img.getAttribute('data-image-path');
        const originalSrc = img.getAttribute('data-original-src');

        try {
            // 本地图片：优先使用 data-image-path，其次用 data-original-src 解析
            let localPath = imagePath;
            if (!localPath && originalSrc && !/^https?:\/\//i.test(originalSrc)) {
                const currentFile = getAppServices().workspace.getCurrentFile();
                localPath = resolveImagePath(originalSrc, currentFile);
            }

            if (localPath) {
                const base64 = await getAppServices().file.readImageBase64(localPath);
                const mime = detectMimeType(localPath);
                const dataUri = `data:${mime};base64,${base64}`;
                await setImageSrcAndWaitLoad(img, dataUri);
                return;
            }

            // 外部图片：优先用当前 src (可能是 img-proxy:// 代理 URL, 绕 CORS),
            // 失败再回退到 originalSrc 直接请求。
            const fetchCandidates = [];
            if (/^(https?|img-proxy):/i.test(src)) fetchCandidates.push(src);
            if (originalSrc && originalSrc !== src && /^https?:/i.test(originalSrc)) {
                fetchCandidates.push(originalSrc);
            }
            for (const candidate of fetchCandidates) {
                try {
                    const response = await fetch(candidate);
                    if (!response.ok) continue;
                    const blob = await response.blob();
                    const base64 = await blobToBase64(blob);
                    await setImageSrcAndWaitLoad(img, base64);
                    return;
                } catch (_err) {
                    // 尝试下一个候选
                }
            }
            if (fetchCandidates.length > 0) return;

            // 无效图片：设置透明占位符避免加载错误
            const transparentPixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
            img.setAttribute('src', transparentPixel);
        } catch (error) {
            console.warn('[exportUtils] 嵌入图片失败:', src || imagePath, error);
        }
    });

    await Promise.all(tasks);
}

function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function setImageSrcAndWaitLoad(img, src) {
    return new Promise((resolve) => {
        const cleanup = () => {
            img.removeEventListener('load', onLoad);
            img.removeEventListener('error', onError);
        };
        const onLoad = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); resolve(); };
        img.addEventListener('load', onLoad);
        img.addEventListener('error', onError);
        img.setAttribute('src', src);
    });
}
