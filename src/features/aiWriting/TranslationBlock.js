/** Rich editor representation of a Markdown translation block. */
import { Node, mergeAttributes } from '@tiptap/core';
import { getTranslationLanguage } from '../../modules/translator/translationLanguages.js';
import { TRANSLATION_BLOCK_CLASS } from './TranslationMarkdown.js';

export const TranslationBlock = Node.create({
    name: 'translationBlock',
    priority: 110,
    group: 'block',
    content: 'block+',

    /** Stores the translation language, independent of the interface locale. */
    addAttributes() {
        return {
            targetLanguage: {
                default: null,
                parseHTML: element => getTranslationLanguage(element.getAttribute('lang'))?.code ?? null,
                renderHTML: ({ targetLanguage }) => {
                    const language = getTranslationLanguage(targetLanguage);
                    return language ? { lang: language.code } : {};
                },
            },
            legacy: { default: false, rendered: false },
        };
    },

    /** Restores translation blocks from Mark2's rendered content and clipboard. */
    parseHTML() {
        return [{ tag: `div.${TRANSLATION_BLOCK_CLASS}` }];
    },

    /** Sets the visual class in the editor without putting HTML into Markdown source. */
    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { class: TRANSLATION_BLOCK_CLASS }), 0];
    },
});
