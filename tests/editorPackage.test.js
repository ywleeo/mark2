import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';
import { createMarkdownParser, createMarkdownSerializer } from '@mark2/editor/markdownPipeline';
import { createMarkdownParser as desktopParser } from '../src/modules/markdownPipeline.js';
import { SourcePreservingMarkdownSerializer } from '@mark2/editor/SourcePreservingMarkdownSerializer';
import { bindImage } from '@mark2/renderer/resources';

test('standalone and desktop editors agree on standard Mark2 nodes', () => {
    const source = '# 文章\n\n![插画](relative.svg "标题")<!--mark2-width:50%-->\n\n$$\nx+1\n$$\n\n~~~js\nconsole.log(1)\n~~~\n\n| 甲 |\n| ---: |\n| 乙 |';
    const schema = createMarkdownTestSchema();
    const doc = createMarkdownParser(schema).parse(source);
    assert.ok(doc.eq(desktopParser(schema).parse(source)));
    const writer = new SourcePreservingMarkdownSerializer({ markdownSerializer: createMarkdownSerializer(schema) });
    writer.reset(source, doc);
    assert.equal(writer.serialize(doc).trimEnd(), source);
});

test('standalone parser keeps untrusted HTML inert', () => {
    const doc = createMarkdownParser(createMarkdownTestSchema()).parse(
        '<script>alert(1)</script>\n\n<details open style="color:red">\n<summary>正文</summary>\n\n文本\n</details>');
    assert.equal(doc.firstChild.type.name, 'paragraph');
    assert.equal(doc.firstChild.textContent, '<script>alert(1)</script>');
    assert.ok(!doc.lastChild.attrs.style);
});

test('unmount aborts pending image work and never assigns a late result', async () => {
    const img = { ownerDocument: { baseURI: 'https://localhost/' } };
    let resolve, signal;
    const dispose = bindImage(img, 'relative.svg', {
        resolveImage(src, ctx) {
            assert.equal(src, 'relative.svg');
            signal = ctx.signal;
            return new Promise(done => { resolve = done; });
        },
    });
    dispose();
    resolve('late.svg');
    await Promise.resolve();
    assert.equal(signal.aborted, true);
    assert.equal(img.src, undefined);
});

test('only explicit image resolvers can assign a permitted URL', async () => {
    for (const [host, expected] of [[{}, undefined], [{ resolveImage: () => 'javascript:void(0)' }, undefined],
        [{ resolveImage: () => 'ok.svg' }, 'ok.svg']]) {
        const img = { ownerDocument: { baseURI: 'https://localhost/' } };
        const dispose = bindImage(img, 'https://example.invalid/remote.png', host);
        await Promise.resolve();
        assert.equal(img.src, expected);
        dispose();
    }
});
