/**
 * 应用皮肤注册表：两套皮肤共用文稿工作区，配色方案决定颜色与装饰。
 * 经典皮肤保留用户既有的 Markdown 主题设置，避免升级后改变原有外观。
 */
export const APP_SKINS = Object.freeze({
    classic: Object.freeze({
        markdownTheme: null,
        workspaceProfile: 'general',
        defaultColorScheme: 'default',
        colorSchemes: Object.freeze([
            Object.freeze({
                id: 'default',
                labelKey: 'settings.colorSchemeClassicBlackWhite',
                preview: Object.freeze(['#f6f6f6', '#242424', '#363636']),
                previewPage: '#ffffff',
            }),
            Object.freeze({
                id: 'forest',
                labelKey: 'settings.colorSchemeClassicForest',
                preview: Object.freeze(['#e8f0ea', '#1d201d', '#3b5c48']),
                previewPage: '#f7faf6',
            }),
            Object.freeze({
                id: 'violet',
                labelKey: 'settings.colorSchemeClassicViolet',
                preview: Object.freeze(['#f0ecf6', '#211e24', '#5a416f']),
                previewPage: '#fbf9fd',
            }),
        ]),
    }),
    editorial: Object.freeze({
        markdownTheme: 'editorial',
        workspaceProfile: 'general',
        defaultColorScheme: 'terracotta',
        colorSchemes: Object.freeze([
            Object.freeze({
                id: 'terracotta',
                labelKey: 'settings.colorSchemeEditorialTerracotta',
                preview: Object.freeze(['#f3eee4', '#342e27', '#9c4b37']),
            }),
            Object.freeze({
                id: 'pine',
                labelKey: 'settings.colorSchemeEditorialPine',
                preview: Object.freeze(['#f1f0ec', '#1d201d', '#3b5c48']),
                previewPage: '#faf9f6',
            }),
            Object.freeze({
                id: 'indigo',
                labelKey: 'settings.colorSchemeEditorialIndigo',
                preview: Object.freeze(['#e8eff8', '#203650', '#295788']),
                previewPage: '#f5f9ff',
            }),
        ]),
    }),
});

/** 将持久化的皮肤值限制在已内置的皮肤内。 */
export function normalizeAppSkin(value) {
    return typeof value === 'string' && Object.hasOwn(APP_SKINS, value)
        ? value
        : 'classic';
}

/** 根据整体皮肤选择实际显示和导出使用的 Markdown 主题。 */
export function resolveMarkdownTheme(skin, preferredTheme) {
    const entry = APP_SKINS[normalizeAppSkin(skin)];
    return entry.markdownTheme || preferredTheme || 'default';
}

/** 根据应用皮肤解析工作区行为配置，与颜色及 Markdown 排版主题解耦。 */
export function resolveWorkspaceProfile(skin) {
    return APP_SKINS[normalizeAppSkin(skin)].workspaceProfile;
}

/** 返回指定皮肤允许展示的配色方案元数据。 */
export function getAppColorSchemes(skin) {
    return APP_SKINS[normalizeAppSkin(skin)].colorSchemes;
}

/**
 * 规范化各皮肤独立保存的配色选择，未知值回退到对应皮肤默认方案。
 * @param {object|null|undefined} candidate - 持久化的皮肤到配色映射。
 * @returns {Record<string, string>} 完整且受控的配色映射。
 */
export function normalizeAppColorSchemes(candidate) {
    return Object.fromEntries(Object.entries(APP_SKINS).map(([skinId, skin]) => {
        const requested = candidate && typeof candidate === 'object' ? candidate[skinId] : null;
        const supported = skin.colorSchemes.some(scheme => scheme.id === requested);
        return [skinId, supported ? requested : skin.defaultColorScheme];
    }));
}

/** 根据当前皮肤解析实际生效的配色方案。 */
export function resolveAppColorScheme(skin, colorSchemes) {
    const normalizedSkin = normalizeAppSkin(skin);
    return normalizeAppColorSchemes(colorSchemes)[normalizedSkin];
}
