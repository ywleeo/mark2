/** Supported translation languages, with stable Markdown codes and model-facing names. */
const TRANSLATION_LANGUAGES = Object.freeze([
    { code: 'zh-CN', label: '简体中文', promptName: '简体中文' },
    { code: 'zh-TW', label: '繁體中文', promptName: '繁体中文（台湾用语）' },
    { code: 'en', label: 'English', promptName: '英语' },
    { code: 'ja', label: '日本語', promptName: '日语' },
    { code: 'ko', label: '한국어', promptName: '韩语' },
    { code: 'es', label: 'Español', promptName: '西班牙语' },
]);

/** Validates the language at the UI, document, and model boundaries. */
export function getTranslationLanguage(code) {
    return TRANSLATION_LANGUAGES.find(language => language.code === code) || null;
}

/** Promotes the interface language and keeps a single Chinese variant in the five choices. */
export function getTranslationLanguageChoices(locale) {
    const preferred = getTranslationLanguage(locale) ?? getTranslationLanguage('en');
    const otherChineseVariant = preferred.code === 'zh-TW' ? 'zh-CN' : 'zh-TW';
    return [preferred, ...TRANSLATION_LANGUAGES.filter(({ code }) =>
        code !== preferred.code && code !== otherChineseVariant)];
}
