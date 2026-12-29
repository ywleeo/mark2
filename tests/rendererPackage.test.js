import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '@mark2/renderer';
import { createMarkdownTokenizer } from '@mark2/renderer/model';

test('reader and editor share CJK, table, math, image and task grammar', () => {
    const text = '这是一篇**文章**。\n\n![图](a.svg "图注")<!--mark2-width:50%-->\n\n- [x] done\n\n$$\nx^2\n$$\n\n| A |\n| ---: |\n| 1 |';
    const { tokens, meta } = parse('---\r\ntitle: 中文\r\n---\r\n' + text);
    assert.equal(meta.title, '中文');
    assert.deepEqual(tokens, createMarkdownTokenizer().parse(text, {}));
    const inline = tokens.flatMap(t => t.children || []);
    assert.equal(inline.find(t => t.type === 'image').attrGet('data-mark2-width'), '50');
    assert.ok(inline.some(t => t.type === 'strong_open'));
    assert.ok(tokens.some(t => t.type === 'math_block'));
    assert.equal(tokens.find(t => t.type === 'td_open').attrGet('style'), 'text-align:right');
});

test('reader preserves unsupported fences without invoking app plugins', () => {
    const source = ['~~~mermaid', 'graph TD; A-->B', '~~~'].join('\n');
    const [block] = parse(source).tokens;
    assert.equal(block.info, 'mermaid');
    assert.equal(block.content.trim(), 'graph TD; A-->B');
});
