import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import MarkdownIt from 'markdown-it';
import {
    buildTranslationBlock,
    collectDocumentTranslationTargets,
    resolveTranslationInsertionPosition,
} from '../src/features/aiWriting/TranslationInsertion.js';
import { addTranslationMarkdownRule, upgradeTranslationMarkdownSource } from '../src/features/aiWriting/TranslationMarkdown.js';
import { getTranslationLanguage, getTranslationLanguageChoices } from '../src/modules/translator/translationLanguages.js';
import { TRANSLATION_SYSTEM_PROMPT } from '../src/modules/translator/translationPolicy.js';
import { parseTranslationBatch, takeTranslationBatch } from '../src/modules/translator/translationBatch.js';
import { getLowEffortChatCompatibility } from '../src/modules/ai-assistant/providerCompatibility.js';
import { SourcePreservingMarkdownSerializer } from '../src/components/markdown-editor/SourcePreservingMarkdownSerializer.js';
import { createMarkdownParser, createMarkdownSerializer } from '../src/modules/markdownPipeline.js';
import { createMarkdownTestSchema } from './helpers/markdownRoundTripHarness.js';

test('译文样式保存后可重开和普通 Markdown 渲染，保留段落及行内格式', () => {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const serializer = createMarkdownSerializer(schema);
    const state = EditorState.create({ doc: parser.parse('Source text.') });
    const translation = buildTranslationBlock(state, 'First **line**\n\n[Second line](https://example.com)', text => parser.parse(text), 'en');
    assert.equal(buildTranslationBlock(state, ' ', text => parser.parse(text)), null);
    const saved = serializer.serialize(state.tr.insert(state.doc.content.size, translation).doc);
    const reopened = parser.parse(saved);
    assert.match(saved, /::: translation en\n/);
    assert.doesNotMatch(saved, /<div|<!--/);
    assert.equal(reopened.lastChild.type.name, 'translationBlock');
    assert.equal(reopened.lastChild.attrs.targetLanguage, 'en');
    assert.equal(reopened.lastChild.childCount, 2);
    assert.equal(serializer.serialize(reopened), saved);
    assert.deepEqual(collectDocumentTranslationTargets(reopened).map(target => target.markdown), ['Source text.']);
    assert.match(new MarkdownIt().use(addTranslationMarkdownRule).render(saved),
        /<div class="mark2-translation" lang="en">\s*<p>First <strong>line<\/strong><\/p>\s*<p><a href="https:\/\/example\.com">Second line<\/a><\/p>/);
});

/** 译文插到选区所在顶层块之后，不能劈开原始段落。 */
test('Toolbar 翻译定位到选区段落下方', () => {
    const schema = new Schema({
        nodes: {
            doc: { content: 'block+' },
            paragraph: { content: 'text*', group: 'block' },
            text: { group: 'inline' },
        },
    });
    const first = schema.node('paragraph', null, [schema.text('第一句。第二句。')]);
    const second = schema.node('paragraph', null, [schema.text('下一段。')]);
    const doc = schema.node('doc', null, [first, second]);

    assert.equal(resolveTranslationInsertionPosition(doc, 4), first.nodeSize);
    assert.equal(resolveTranslationInsertionPosition(doc, doc.content.size), doc.content.size);
});

/** 翻译方向由主要语言决定，覆盖中文与任意非中文语言。 */
test('Toolbar 翻译提示词支持中文翻英和任意语言翻中', () => {
    assert.match(TRANSLATION_SYSTEM_PROMPT, /targetLanguage 指定时.*必须使用该目标语言/s);
    assert.equal(getTranslationLanguage('ja').promptName, '日语');
    assert.equal(getTranslationLanguage('unsupported'), null);
    assert.match(TRANSLATION_SYSTEM_PROMPT, /中文（简体或繁体）.*英文/s);
    assert.match(TRANSLATION_SYSTEM_PROMPT, /不是中文.*简体中文/s);
    assert.match(TRANSLATION_SYSTEM_PROMPT, /只输出译文/);
});

test('翻译菜单把界面语言排在首位，繁体中文使用独立的 Markdown 语言代码', () => {
    for (const [locale, expected] of [
        ['en', ['en', 'zh-CN', 'ja', 'ko', 'es']],
        ['zh-CN', ['zh-CN', 'en', 'ja', 'ko', 'es']],
        ['zh-TW', ['zh-TW', 'en', 'ja', 'ko', 'es']],
    ]) {
        assert.deepEqual(getTranslationLanguageChoices(locale).map(language => language.code), expected);
    }
    assert.equal(getTranslationLanguageChoices('unsupported')[0].code, 'en');
    assert.match(getTranslationLanguage('zh-TW').promptName, /繁体中文/);

    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const serializer = createMarkdownSerializer(schema);
    const source = '::: translation zh-TW\n\n這是譯文。\n\n:::';
    const doc = parser.parse(source);
    assert.equal(doc.firstChild.attrs.targetLanguage, 'zh-TW');
    assert.equal(serializer.serialize(doc).trimEnd(), source);
});

test('短文的多个段落合成一次请求，较长输入受批量字节预算限制', () => {
    const targets = Array.from({ length: 30 }, (_, index) => ({ markdown: `Paragraph ${index}` }));
    assert.deepEqual(takeTranslationBatch(targets, 0), targets.slice(0, 24));
    assert.deepEqual(takeTranslationBatch(targets, 24), targets.slice(24));
    const long = { markdown: '文字'.repeat(1500) };
    assert.deepEqual(takeTranslationBatch([long, long], 0), [long]);
});

test('批量译文按编号回填，拒绝缺段、重复编号和空译文', () => {
    assert.deepEqual(parseTranslationBatch('{"translations":[{"id":2,"text":"第二"},{"id":1,"text":"第一"}]}', 2),
        ['第一', '第二']);
    for (const invalid of [
        '{"translations":[{"id":1,"text":"第一"}]}',
        '{"translations":[{"id":1,"text":"第一"},{"id":1,"text":"第二"}]}',
        '{"translations":[{"id":1,"text":"第一"},{"id":2,"text":" "}]}',
    ]) assert.throws(() => parseTranslationBatch(invalid, 2));
});

test('DeepSeek 官方翻译请求使用低档推理，批量请求同时启用 JSON 输出', () => {
    const official = { baseUrl: 'https://api.deepseek.com/v1' };
    assert.deepEqual(getLowEffortChatCompatibility(official, 'deepseek-flash'), { reasoning_effort: 'low' });
    assert.deepEqual(getLowEffortChatCompatibility(official, 'deepseek-v4.1-flash-1017', { json: true }), {
        reasoning_effort: 'low', response_format: { type: 'json_object' },
    });
    assert.deepEqual(getLowEffortChatCompatibility({ baseUrl: 'https://example.com/v1' }, 'deepseek-flash'), {});
});

/** 旧状态栏入口和浮动面板必须彻底退出 UI。 */
test('翻译入口只保留在 Toolbar AI 菜单', async () => {
    const [html, featureSetup, policy] = await Promise.all([
        readFile(new URL('../index.html', import.meta.url), 'utf8'),
        readFile(new URL('../src/app/featureSetup.js', import.meta.url), 'utf8'),
        readFile(new URL('../src/components/markdown-toolbar/AiWritingToolbarPolicy.js', import.meta.url), 'utf8'),
    ]);

    assert.doesNotMatch(html, /statusBarTranslator|translatorPanel|translator\.css/);
    assert.doesNotMatch(featureSetup, /translator/);
    assert.match(policy, /action:\s*'translate'[\s\S]*?scene:\s*'translation'/);
});

test('旧译文标记原位转换为 Markdown，引用内的代码与普通 HTML 保持原样', () => {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const source = [
        '> Source.',
        '>',
        '> <div class="mark2-translation">',
        '>',
        '> **译文**。',
        '>',
        '> </div><!-- /mark2-translation -->',
        '',
        '<div class="article-note">普通内容</div>',
        '',
        '```html',
        '<div class="mark2-translation">',
        '</div><!-- /mark2-translation -->',
        '```',
    ].join('\n');
    const doc = parser.parse(source);
    const migrated = upgradeTranslationMarkdownSource(source, doc);
    assert.match(migrated, /> ::: translation\n>\n> \*\*译文\*\*。\n>\n> :::/);
    assert.match(migrated, /<div class="article-note">普通内容<\/div>/);
    assert.match(migrated, /```html\n<div class="mark2-translation">/);
    const translated = parser.parse(migrated).firstChild.lastChild;
    assert.equal(translated.type.name, 'translationBlock');
    assert.equal(translated.textContent, '译文。');
    assert.equal(translated.attrs.legacy, false);
});

test('译文标记不会吞掉代码块中的冒号或相邻正文', () => {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const serializer = createMarkdownSerializer(schema);
    const source = '::: translation ja\n\n```text\n:::\n```\n\n翻訳\n\n:::\n\nOriginal.';
    const doc = parser.parse(source);
    assert.equal(doc.firstChild.type.name, 'translationBlock');
    assert.equal(doc.firstChild.firstChild.textContent, ':::');
    assert.equal(doc.lastChild.textContent, 'Original.');
    const saved = serializer.serialize(doc);
    assert.match(saved, /^:::: translation ja/);
    assert.equal(parser.parse(saved).lastChild.textContent, 'Original.');
});

test('编辑译文正文中的 translation 不会替换 Markdown 开始标记', () => {
    const schema = createMarkdownTestSchema();
    const parser = createMarkdownParser(schema);
    const serializer = new SourcePreservingMarkdownSerializer({ markdownSerializer: createMarkdownSerializer(schema) });
    const source = '::: translation en\n\ntranslation\n\n:::';
    const original = parser.parse(source);
    serializer.reset(source, original);
    const state = EditorState.create({ doc: original });
    const edited = state.tr.insertText('Text', 2, 13).doc;
    const saved = serializer.serialize(edited);
    assert.match(saved, /^::: translation en\n\nText\n\n:::/);
    assert.equal(parser.parse(saved).firstChild.attrs.targetLanguage, 'en');
});
