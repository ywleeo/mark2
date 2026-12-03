/** Mermaid 必须跟随 Editorial 皮肤，并保持 Classic 现有行为。 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createMermaidConfig, resolveMermaidThemeProfile } from '../src/config/mermaidThemes.js';
import {
    allocateMermaidRenderId,
    hasInteractiveChartValues,
    rekeyCachedMermaidSvg,
} from '../src/utils/mermaidRenderer.js';

/** 创建包含渲染器所需 dataset 与可选配色变量的根节点替身。 */
function createThemeRoot(
    appSkin,
    themeAppearance,
    colorScheme = appSkin === 'editorial' ? 'terracotta' : 'default',
    variables = {},
) {
    return {
        dataset: { appSkin, themeAppearance, colorScheme },
        style: {
            getPropertyValue(name) {
                return variables[name] || '';
            },
        },
    };
}

/** Classic 皮肤继续使用原配色，避免新皮肤影响默认主题。 */
test('Classic Mermaid 保留原有蓝色主题', () => {
    const profile = resolveMermaidThemeProfile(createThemeRoot('classic', 'dark'));
    assert.equal(profile.key, 'classic-default-dark');
    assert.equal(profile.editorial, false);
    assert.equal(profile.flowchartPalettes[0].nodeBorder, '#4a90f4');
    assert.equal(profile.themeVariables.primaryColor, '#eef4ff');
});

/** Classic 配色也必须进入缓存键，并从同一组 CSS 语义变量取色。 */
test('Classic Mermaid 跟随皮肤配色变量', () => {
    const forest = resolveMermaidThemeProfile(createThemeRoot('classic', 'light', 'forest', {
        '--classic-palette-accent': '#2f7d5a',
        '--classic-palette-chart-primary': '#cce9d9',
        '--classic-palette-chart-primary-border': '#2f7d5a',
        '--classic-palette-chart-series': '#2f7d5a, #477b96, #94752e, #7b5c88',
    }));

    assert.equal(forest.key, 'classic-forest-light');
    assert.equal(forest.themeVariables.activationBorderColor, '#2f7d5a');
    assert.equal(forest.flowchartPalettes[0].nodeBg, '#cce9d9');
    assert.match(forest.themeVariables.xyChart.plotColorPalette, /#2f7d5a/);
});

/** Classic 切换明暗模式时应分别缓存 SVG，并为标签、箭头和任务使用可读配色。 */
test('Classic Mermaid 按明暗外观区分缓存并生成可读配色', () => {
    const light = resolveMermaidThemeProfile(createThemeRoot('classic', 'light', 'default', {
        '--classic-palette-ink': '#24292f',
        '--classic-palette-md-paper': '#ffffff',
        '--classic-palette-muted': '#57606a',
        '--classic-palette-chart-grid': '#e2e8f0',
        '--classic-palette-chart-theme-secondary': '#f3eeff',
        '--classic-palette-chart-secondary-border': '#8b6cf6',
    }));
    const dark = resolveMermaidThemeProfile(createThemeRoot('classic', 'dark', 'default', {
        '--classic-palette-ink': '#f0f3f8',
        '--classic-palette-md-paper': '#151c25',
    }));

    assert.equal(light.key, 'classic-default-light');
    assert.notEqual(light.key, dark.key);
    const { themeVariables } = createMermaidConfig(light);
    assert.equal(themeVariables.edgeLabelBackground, '#ffffff');
    assert.equal(themeVariables.labelBackgroundColor, '#ffffff');
    assert.equal(themeVariables.arrowheadColor, '#57606a');
    assert.equal(themeVariables.primaryTextColor, '#24292f');
    assert.equal(themeVariables.signalColor, '#24292f');
    assert.equal(themeVariables.sequenceNumberColor, '#ffffff');
    assert.equal(themeVariables.gridColor, '#e2e8f0');
    assert.equal(themeVariables.activeTaskBkgColor, '#f3eeff');
    assert.equal(themeVariables.activeTaskBorderColor, '#8b6cf6');
    assert.equal(dark.themeVariables.textColor, '#24292f');
    assert.equal(dark.themeVariables.edgeLabelBackground, '#ffffff');
});

/** Editorial 浅色和深色必须分别使用纸墨配色，不能回退到默认蓝色。 */
test('Editorial Mermaid 根据明暗外观生成纸墨主题', () => {
    const light = resolveMermaidThemeProfile(createThemeRoot('editorial', 'light'));
    const dark = resolveMermaidThemeProfile(createThemeRoot('editorial', 'dark'));

    assert.equal(light.key, 'editorial-terracotta-light');
    assert.equal(dark.key, 'editorial-terracotta-dark');
    assert.equal(light.themeVariables.primaryBorderColor, '#9c4b37');
    assert.equal(dark.themeVariables.primaryBorderColor, '#dc866e');
    assert.equal(light.flowchartPalettes[0].nodeBg, '#eadfd3');
    assert.equal(dark.flowchartPalettes[0].nodeBg, '#3a322d');
    assert.notEqual(light.themeVariables.pie1, '#5b8ff9');
    assert.notEqual(dark.themeVariables.pie1, '#5b8ff9');
});

/** 配色变化必须进入 Mermaid 缓存键，并由同一组 CSS 语义变量驱动。 */
test('Editorial Mermaid 跟随皮肤配色变量', () => {
    const pine = resolveMermaidThemeProfile(createThemeRoot('editorial', 'light', 'pine', {
        '--editorial-palette-accent': '#47745e',
        '--editorial-palette-chart-primary': '#dbe8df',
        '--editorial-palette-chart-primary-border': '#47745e',
        '--editorial-palette-chart-series': '#47745e, #8b7445, #5e7480, #7d687f',
    }));

    assert.equal(pine.key, 'editorial-pine-light');
    assert.equal(pine.themeVariables.primaryBorderColor, '#47745e');
    assert.equal(pine.flowchartPalettes[0].nodeBg, '#dbe8df');
    assert.match(pine.themeVariables.xyChart.plotColorPalette, /#47745e/);
});

/** Mermaid 初始化参数应把同一主题扩展到流程图、时序图和统计图。 */
test('Editorial Mermaid 配置覆盖主要图表类型', () => {
    const profile = resolveMermaidThemeProfile(createThemeRoot('editorial', 'light'));
    const config = createMermaidConfig(profile);

    assert.equal(config.theme, 'base');
    assert.equal(config.htmlLabels, true);
    assert.equal(createMermaidConfig(profile, false).htmlLabels, false);
    assert.equal(config.gantt.useMaxWidth, false);
    assert.equal(config.gantt.fontSize, 13);
    assert.equal(config.themeVariables.actorBorder, '#9c4b37');
    assert.equal(config.themeVariables.noteBorderColor, '#a47b43');
    assert.match(config.themeVariables.xyChart.plotColorPalette, /#9c4b37/);
    assert.match(config.themeVariables.fontFamily, /--editor-font-family/);
});

/** Editorial 深色甘特图使用主题中的任务底色和网格色，避免浅底配浅字。 */
test('Editorial 甘特图为深浅外观提供完成项和交替分组颜色', () => {
    const light = resolveMermaidThemeProfile(createThemeRoot('editorial', 'light')).themeVariables;
    const dark = resolveMermaidThemeProfile(createThemeRoot('editorial', 'dark')).themeVariables;

    assert.equal(light.doneTaskBkgColor, '#e7e2dc');
    assert.equal(dark.doneTaskBkgColor, '#333733');
    assert.equal(dark.altSectionBkgColor, '#2c312d');
    assert.equal(dark.gridColor, '#596158');
});

/** Editorial 深色 SVG 使用原生深色配色，不能再经过 Classic 的反色滤镜。 */
test('Editorial Mermaid 绕过 Classic 深色反色滤镜并支持分享导出', async () => {
    const [editorCss, editorialCss, imageModalCss, shareBuilder] = await Promise.all([
        readFile(new URL('../styles/editor.css', import.meta.url), 'utf8'),
        readFile(new URL('../styles/themes/editorial.css', import.meta.url), 'utf8'),
        readFile(new URL('../styles/image-modal.css', import.meta.url), 'utf8'),
        readFile(new URL('../src/modules/share/sharePageBuilder.js', import.meta.url), 'utf8'),
    ]);

    assert.match(editorCss, /data-theme-appearance='dark'\]:not\(\[data-app-skin='editorial'\]\).*\.mermaid svg/);
    assert.match(editorialCss, /\.mermaid svg\s*\{\s*filter: none !important;/);
    assert.match(imageModalCss, /\.image-modal-img\.is-svg:not\(\.preserve-svg-colors\)/);
    assert.match(imageModalCss, /\.image-modal-img\.is-svg\.preserve-svg-colors\s*\{\s*filter: none;/);
    assert.match(editorialCss, /font-family: var\(--editor-font-family/);
    assert.match(shareBuilder, /data-app-skin="\$\{settings\.skin\}" data-color-scheme="\$\{colorScheme\}" data-theme-appearance/);
});


/** 流程图矩形不是柱形数据，hover 时不应创建图表指示竖线。 */
test('Mermaid 数值提示只识别含 bar 或 line 数据的图表', () => {
    assert.equal(hasInteractiveChartValues('flowchart LR\nA[开始] --> B[结束]'), false);
    assert.equal(hasInteractiveChartValues('xychart-beta\nbar [12, 18, 9]'), true);
    assert.equal(hasInteractiveChartValues('xychart-beta\nline [2, 5, 8]'), true);
});

/** WebKit 主题重绘必须使用新 id，避免 Mermaid 命中页面里的旧 SVG 后生成空图。 */
test('Mermaid 每次重绘都分配新 id，并安全复用缓存 SVG', () => {
    const attributes = new Map([['data-mermaid-id', 'mermaid-old']]);
    const element = {
        setAttribute(name, value) {
            attributes.set(name, value);
        },
    };

    const firstId = allocateMermaidRenderId(element);
    const secondId = allocateMermaidRenderId(element);
    assert.notEqual(firstId, 'mermaid-old');
    assert.notEqual(firstId, secondId);
    assert.equal(attributes.get('data-mermaid-id'), secondId);

    const cachedSvg = '<svg id="mermaid-old"><style>#mermaid-old .node{fill:red}</style><path marker-end="url(#mermaid-old-arrow)"/></svg>';
    const rekeyedSvg = rekeyCachedMermaidSvg(cachedSvg, 'mermaid-old', firstId);
    assert.doesNotMatch(rekeyedSvg, /mermaid-old/);
    assert.match(rekeyedSvg, new RegExp(`<svg id="${firstId}"`));
    assert.match(rekeyedSvg, new RegExp(`url\\(#${firstId}-arrow\\)`));
});
