import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { quillIcon } from '../src/icons/uiIcons.js';

/**
 * 验证默认居中布局不会覆盖隐藏 Pane 的绝对定位，避免切换到其他 Viewer 后内容被挤出视口。
 */
test('Markdown 居中模式不会破坏其他文件 Viewer 的显示布局', async () => {
    const css = await readFile(new URL('../styles/markdown-toolbar.css', import.meta.url), 'utf8');

    assert.doesNotMatch(
        css,
        /\.view-pane\.markdown-pane\.content-centered\s*\{[^}]*position\s*:/,
    );
});

/**
 * 验证主、副栏默认居中，且工具栏不再提供居中开关。
 */
test('Markdown 主副栏默认居中且无工具栏居中按钮', async () => {
    const [primary, secondary, config, toolbar] = await Promise.all([
        readFile(new URL('../src/app/viewSetup.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/app/secondaryPaneRuntime.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/components/markdown-toolbar/toolbarConfig.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/components/markdown-toolbar/MarkdownToolbar.js', import.meta.url), 'utf8'),
    ]);

    assert.match(primary, /class="view-pane markdown-pane content-centered is-active"/);
    assert.match(secondary, /class="view-pane markdown-pane content-centered"/);
    assert.doesNotMatch(config, /centerContent/);
    assert.doesNotMatch(toolbar, /contentCentered['"]|toggleCenterContent/);
});

/**
 * 页边触发和手势由 markdownPageWidthDrag 测试，工具栏保留左右拖动和滚动定位。
 */
test('Markdown 页宽使用单色羽毛笔，滚动定位并避让页边菜单', async () => {
    const source = await readFile(
        new URL('../src/components/markdown-toolbar/MarkdownToolbar.js', import.meta.url),
        'utf8',
    );
    const css = await readFile(new URL('../styles/markdown-toolbar.css', import.meta.url), 'utf8');

    assert.match(source, /setupPageWidthHover\(markdownPane, handle/);
    assert.match(source, /state\.edge\s*===\s*'left'\s*\?\s*-1\s*:\s*1/);
    assert.doesNotMatch(source, /pageWidthHoverState\s*=\s*\{[^}]*clientY:\s*event\.clientY/);
    assert.match(source, /top \+ markdownPane\.scrollTop/);
    assert.match(source, /\.margin-marker:not\(\[hidden\]\)/);
    assert.match(source, /handle\.innerHTML = quillIcon\(\)/);
    assert.match(quillIcon(), /<svg viewBox="0 0 20 52" aria-hidden="true"/);
    const quill = css.match(/\.markdown-page-width-handle > svg\s*\{([^}]+)\}/)?.[1];
    assert.match(quill, /stroke:\s*currentColor/);
    assert.match(quill, /pointer-events:\s*none/);
});

/**
 * 验证隐藏的页宽手柄不会以旧文档的绝对定位坐标撑大新文档滚动范围。
 */
test('Markdown 页宽手柄隐藏后不参与滚动高度计算', async () => {
    const css = await readFile(new URL('../styles/markdown-toolbar.css', import.meta.url), 'utf8');

    assert.match(css, /\.markdown-page-width-handle\s*\{[^}]*display:\s*none;/);
    assert.match(
        css,
        /\.markdown-page-width-handle:is\(\.is-visible, \.is-dragging\)\s*\{[^}]*display:\s*block;/,
    );
});

/**
 * 验证页宽拖拽允许窄幅阅读和宽屏编辑，同时仅保留容纳手柄所需的边距。
 */
test('Markdown 页宽拖拽支持更大的缩放范围', async () => {
    const source = await readFile(
        new URL('../src/components/markdown-toolbar/MarkdownToolbar.js', import.meta.url),
        'utf8',
    );
    const css = await readFile(new URL('../styles/markdown-toolbar.css', import.meta.url), 'utf8');

    assert.match(source, /const CENTERED_WIDTH_MIN = 360/);
    assert.match(source, /contentEl\.clientWidth - padding - gutter/);
    assert.match(source, /getPropertyValue\('--markdown-centered-gutter'\)/);
    assert.match(source, /getPropertyValue\('--markdown-centered-width-limit'\)/);
    assert.match(css, /--markdown-centered-width-limit:\s*1600px/);
    assert.match(css, /--markdown-centered-gutter:\s*24px/);
    assert.match(css, /calc\(100% - var\(--markdown-centered-gutter\)\)/);
});

/** Editorial 单、双栏分别选择各自的页宽，旧共享值不再限制单栏。 */
test('Editorial 单双栏默认占满可用栏宽并各自记住手动页宽', async () => {
    const css = await readFile(new URL('../styles/skins/editorial.css', import.meta.url), 'utf8');
    assert.match(css, /\[data-app-skin='editorial'\] \.view-pane\.markdown-pane\.content-centered \.markdown-content\s*\{[^}]*var\(--markdown-editorial-single-width, 100%\)/);
    assert.match(css, /body\.is-dual-pane[^{}]*\.markdown-content\s*\{[^}]*--markdown-editorial-dual-width, 100%[^}]*padding-inline:\s*12px/);
    assert.match(css, /body\.is-dual-pane[^{}]*\.tiptap-editor\s*\{[^}]*padding-inline:\s*8px/);
});
