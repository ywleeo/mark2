import { createMarkdownParser as parser, createMarkdownSerializer as serializer } from '@mark2/editor/markdownPipeline';
import { addTranslationMarkdownRule, getTranslationBlockFence } from '../features/aiWriting/TranslationMarkdown.js';
import { getTranslationLanguage } from './translator/translationLanguages.js';

// The desktop schema includes legacy HTML and the optional translation extension.
export function createMarkdownParser(schema) {
    return parser(schema, { translationRule: addTranslationMarkdownRule, allowHtml: true });
}

export function createMarkdownSerializer(schema) {
    return serializer(schema, { getTranslationBlockFence, getTranslationLanguage });
}
