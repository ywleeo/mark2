import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { actionIcon } from '../src/icons/uiIcons.js';
import { renderShellIcons } from '../src/icons/shellIcons.js';
import { getFileIconSvg } from '../src/utils/fileIcons.js';

test('组件使用的操作图标均有共享路径，保持单色和统一线宽', () => {
    const src = new URL('../src/', import.meta.url);
    const ids = new Set(['blank', 'quote', 'table', 'image', 'mathBlock', 'sun', 'moon']);
    for (const file of readdirSync(src, { recursive: true })) {
        if (!file.endsWith('.js') || file === 'icons/uiIcons.js') continue;
        const source = readFileSync(new URL(file, src), 'utf8');
        for (const [, id] of source.matchAll(/\b(?:actionIcon|toolbarIcon)\(['"]([^'"]+)['"]/g)) ids.add(id);
    }
    for (const id of ids) {
        const svg = actionIcon(id);
        assert.match(svg, /viewBox="0 0 24 24"/, id);
        assert.match(svg, /stroke="currentColor" stroke-width="1\.65"/, id);
        assert.match(svg, /<path d="M/, id);
    }
    assert.equal(actionIcon('unknown'), '');
});

test('窗口按钮、最大化切换和 CSS 遮罩由同一图标库生成', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const buttons = Array.from(html.matchAll(/data-shell-icon="([^"]+)"/g), ([, shellIcon]) => ({
        dataset: { shellIcon }, closest: () => null,
    }));
    const masks = new Map();
    renderShellIcons({
        querySelectorAll: () => buttons,
        documentElement: { style: { setProperty: (name, value) => masks.set(name, value) } },
    });
    for (const button of buttons) assert.match(button.innerHTML, /<path d="/, button.dataset.shellIcon);
    const maximize = buttons.find(button => button.dataset.shellIcon === 'maximize');
    assert.match(maximize.innerHTML, /class="icon-maximize"/);
    assert.match(maximize.innerHTML, /class="icon-restore"/);
    for (const id of ['file', 'check', 'warning', 'down', 'right']) {
        const url = decodeURIComponent(masks.get('--mark2-icon-' + id));
        assert.match(url, /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
        assert.ok(url.includes(actionIcon(id).match(/<path [^>]+>/)[0]));
    }
});

test('文件图标保留类型识别和列表尺寸，不把文件名写入 SVG', () => {
    const icons = ['md', 'ts', 'pdf', 'png', 'mp3', 'csv'].map(ext => {
        const svg = getFileIconSvg('private-name.' + ext, { className: 'tree-file-icon', size: 18 });
        assert.match(svg, /class="tree-file-icon file-icon--/);
        assert.match(svg, /width="18" height="18"/);
        assert.doesNotMatch(svg, /private-name/);
        return svg.match(/<path[\s\S]+<\/svg>/)[0];
    });
    assert.equal(new Set(icons).size, icons.length);
});
