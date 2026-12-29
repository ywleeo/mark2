import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMarkdownRoundTripSession, replaceFirstDocumentText } from './helpers/markdownRoundTripHarness.js';

const source = [
    '---', 'title: 编辑试验', '---', '# 草稿', '',
    '![图](<../附件/a b.svg> "图注")<!--mark2-width:75%-->', '',
    '| 一 | 二 |', '| :--- | ---: |', '| 甲 | 乙 |', '',
    '$$', '\\frac{', '$$', '',
    '```js', 'const 中文 = "' + '长'.repeat(50000) + '";', '```', '',
].join('\n');

test('切换编辑器实现时保留相对路径、长代码、不完整公式和表格列对齐', () => {
    const { documentNode, serialize } = createMarkdownRoundTripSession(source);
    assert.equal(documentNode.child(1).firstChild.attrs.displayWidth, 75);
    assert.equal(documentNode.child(2).firstChild.lastChild.attrs.markdownAlignment, 'right');
    assert.equal(documentNode.child(3).type.name, 'mathBlock');
    assert.equal(documentNode.lastChild.type.name, 'codeBlock');
    assert.equal(serialize(replaceFirstDocumentText(documentNode, '草稿', '定稿')).trimEnd(), source.replace('草稿', '定稿').trimEnd());
});
