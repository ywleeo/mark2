/** 编辑器偏好的默认值、持久化和界面应用。 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { createStore } from '../services/storage.js';
import {
    normalizeAppColorSchemes,
    normalizeAppSkin,
    resolveAppColorScheme,
    resolveMarkdownTheme,
    resolveWorkspaceProfile,
} from '../config/appSkins.js';
import { setWritingModeState } from '../modules/writing-modes/writingModeState.js';
import { isMac } from './platform.js';

const store = createStore('editor');
store.migrateFrom('mark2:editorSettings', 'settings');

const VALID_APPEARANCES = new Set(['light', 'dark', 'system']);

export const defaultEditorSettings = {
    skin: 'classic',
    colorSchemes: Object.freeze({ classic: 'default', editorial: 'terracotta' }),
    theme: 'default',
    appearance: 'system',
    fontSize: 16,
    lineHeight: 1.6,
    letterSpacing: 0,
    fontFamily: '',
    fontWeight: 400,
    codeTheme: 'auto',
    codeFontSize: 14,
    codeLineHeight: 1.5,
    codeFontFamily: '',
    codeFontWeight: 400,
    tabFontSize: 12,
    showTabCloseButton: true,
    sidebarFontSize: 12,
    tocFontSize: 12,
    showTocOnOpen: false,
    autoSave: true,
    allowAutoUpdate: true,
    focusMode: false,
    typewriterMode: false,
};

export const editorialTypography = Object.freeze({ fontSize: 15, lineHeight: 1.85 });

function clamp(value, min, max) {
    if (!Number.isFinite(value)) {
        return min;
    }
    return Math.min(Math.max(value, min), max);
}

function normalizeFontWeight(weight) {
    const allowed = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    if (allowed.includes(weight)) {
        return weight;
    }

    const nearest = allowed.reduce((closest, current) => {
        return Math.abs(current - weight) < Math.abs(closest - weight) ? current : closest;
    }, 400);

    return nearest;
}

/** 将存储或表单传入的设置规范化，缺失的字段使用默认值。 */
export function normalizeEditorSettings(candidate) {
    const prefs = {
        ...defaultEditorSettings,
        colorSchemes: normalizeAppColorSchemes(defaultEditorSettings.colorSchemes),
    };

    if (candidate && typeof candidate === 'object') {
        prefs.skin = normalizeAppSkin(candidate.skin);
        if (prefs.skin === 'editorial') Object.assign(prefs, editorialTypography);
        prefs.colorSchemes = normalizeAppColorSchemes(candidate.colorSchemes);

        if (typeof candidate.theme === 'string') {
            const theme = candidate.theme.trim() || 'default';
            prefs.theme = theme;
        }

        if (typeof candidate.appearance === 'string') {
            const normalizedAppearance = candidate.appearance.trim().toLowerCase();
            if (VALID_APPEARANCES.has(normalizedAppearance)) {
                prefs.appearance = normalizedAppearance;
            }
        }

        if (candidate.fontSize !== undefined) {
            const size = Number(candidate.fontSize);
            if (Number.isFinite(size)) {
                prefs.fontSize = clamp(size, 10, 48);
            }
        }

        if (candidate.lineHeight !== undefined) {
            const height = Number(candidate.lineHeight);
            if (Number.isFinite(height)) {
                const clampedHeight = clamp(height, 1.0, 3.0);
                prefs.lineHeight = Number(clampedHeight.toFixed(2));
            }
        }

        if (candidate.letterSpacing !== undefined) {
            const spacing = Number(candidate.letterSpacing);
            if (Number.isFinite(spacing)) {
                prefs.letterSpacing = Number(clamp(spacing, -2, 10).toFixed(2));
            }
        }

        if (typeof candidate.fontFamily === 'string') {
            const trimmedFamily = candidate.fontFamily.trim();
            if (
                trimmedFamily &&
                !trimmedFamily.includes(',') &&
                !/["']/.test(trimmedFamily) &&
                /\s/.test(trimmedFamily)
            ) {
                prefs.fontFamily = `'${trimmedFamily.replace(/'/g, "\\'")}'`;
            } else {
                prefs.fontFamily = trimmedFamily;
            }
        }

        if (candidate.fontWeight !== undefined) {
            const weight = Number(candidate.fontWeight);
            if (Number.isFinite(weight)) {
                prefs.fontWeight = normalizeFontWeight(weight);
            }
        }

        if (candidate.codeFontSize !== undefined) {
            const size = Number(candidate.codeFontSize);
            if (Number.isFinite(size)) {
                prefs.codeFontSize = clamp(size, 10, 48);
            }
        }

        if (candidate.codeLineHeight !== undefined) {
            const height = Number(candidate.codeLineHeight);
            if (Number.isFinite(height)) {
                const clampedHeight = clamp(height, 1.0, 3.0);
                prefs.codeLineHeight = Number(clampedHeight.toFixed(2));
            }
        }

        if (typeof candidate.codeTheme === 'string') {
            const theme = candidate.codeTheme.trim() || 'auto';
            prefs.codeTheme = theme;
        }

        if (typeof candidate.codeFontFamily === 'string') {
            prefs.codeFontFamily = candidate.codeFontFamily.trim();
        }

        if (candidate.codeFontWeight !== undefined) {
            const weight = Number(candidate.codeFontWeight);
            if (Number.isFinite(weight)) {
                prefs.codeFontWeight = normalizeFontWeight(weight);
            }
        }

        if (candidate.tabFontSize !== undefined) {
            const size = Number(candidate.tabFontSize);
            if (Number.isFinite(size)) {
                prefs.tabFontSize = clamp(size, 9, 24);
            }
        }

        if (candidate.showTabCloseButton !== undefined) {
            prefs.showTabCloseButton = candidate.showTabCloseButton !== false;
        }

        if (candidate.sidebarFontSize !== undefined) {
            const size = Number(candidate.sidebarFontSize);
            if (Number.isFinite(size)) {
                prefs.sidebarFontSize = clamp(size, 9, 24);
            }
        }

        if (candidate.tocFontSize !== undefined) {
            const size = Number(candidate.tocFontSize);
            if (Number.isFinite(size)) {
                prefs.tocFontSize = clamp(size, 9, 24);
            }
        }

        if (typeof candidate.showTocOnOpen === 'boolean') {
            prefs.showTocOnOpen = candidate.showTocOnOpen;
        }

        if (candidate.autoSave !== undefined) {
            prefs.autoSave = candidate.autoSave !== false;
        }

        if (candidate.allowAutoUpdate !== undefined) {
            prefs.allowAutoUpdate = candidate.allowAutoUpdate !== false;
        }

        if (candidate.focusMode !== undefined) {
            prefs.focusMode = candidate.focusMode === true;
        }

        if (candidate.typewriterMode !== undefined) {
            prefs.typewriterMode = candidate.typewriterMode === true;
        }
    }

    return prefs;
}

// 给编辑器/SaveManager 查询用：autoSave 关掉时所有定时/隐式自动保存都不再触发。
// 手动 cmd+S 走的是显式 saveCurrentFile，不经这里。
export function isAutoSaveEnabled() {
    return lastAppliedSettings.autoSave !== false;
}

// 自动更新开关只控制下载/安装，不影响检查新版本和新版提示。
export function isAutoUpdateAllowed() {
    return loadEditorSettings().allowAutoUpdate !== false;
}

export function loadEditorSettings() {
    const parsed = store.get('settings', null);
    return parsed ? normalizeEditorSettings(parsed) : { ...defaultEditorSettings };
}

export function saveEditorSettings(settings) {
    store.set('settings', normalizeEditorSettings(settings));
}

export function applyEditorSettings(settings) {
    const prefs = normalizeEditorSettings(settings);
    const root = document.documentElement;

    lastAppliedSettings = { ...prefs };
    ensureSystemAppearanceListener();

    const appearancePreference = prefs.appearance || 'system';
    const resolvedAppearance = resolveAppearance(appearancePreference);
    currentAppearancePreference = appearancePreference;

    root.dataset.themeAppearance = resolvedAppearance;
    root.dataset.themeAppearancePreference = appearancePreference;
    root.dataset.appSkin = prefs.skin;
    root.dataset.colorScheme = resolveAppColorScheme(prefs.skin, prefs.colorSchemes);
    root.dataset.workspaceProfile = resolveWorkspaceProfile(prefs.skin);
    document.dispatchEvent(new CustomEvent('workspace-profile-changed', {
        detail: { profile: root.dataset.workspaceProfile },
    }));
    root.style.setProperty('color-scheme', resolvedAppearance);

    // macOS 的 setTheme 作用于整个应用，传 null 让原生文件面板跟随系统。
    // Windows 仍需同步原生窗口主题来更新菜单栏颜色。
    const nativeTheme = isMac || appearancePreference === 'system' ? null : resolvedAppearance;
    getCurrentWindow().setTheme(nativeTheme).catch(() => {});

    loadTheme(resolveMarkdownTheme(prefs.skin, prefs.theme));

    root.style.setProperty('--editor-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--editor-line-height', prefs.lineHeight.toString());
    root.style.setProperty('--editor-letter-spacing', `${prefs.letterSpacing}px`);
    root.style.setProperty('--editor-font-weight', prefs.fontWeight.toString());

    if (prefs.fontFamily && prefs.fontFamily.length > 0) {
        root.style.setProperty('--editor-font-family', prefs.fontFamily);
    } else {
        root.style.removeProperty('--editor-font-family');
    }

    root.style.setProperty('--code-font-size', `${prefs.codeFontSize}px`);
    root.style.setProperty('--code-line-height', prefs.codeLineHeight.toString());
    root.style.setProperty('--code-font-weight', prefs.codeFontWeight.toString());

    if (prefs.codeFontFamily && prefs.codeFontFamily.length > 0) {
        root.style.setProperty('--code-font-family', prefs.codeFontFamily);
    } else {
        root.style.removeProperty('--code-font-family');
    }

    root.style.setProperty('--tab-font-size', `${prefs.tabFontSize}px`);
    root.dataset.tabCloseButtonVisibility = prefs.showTabCloseButton === false
        ? 'hidden'
        : 'visible';
    root.style.setProperty('--sidebar-font-size', `${prefs.sidebarFontSize}px`);
    root.style.setProperty('--toc-font-size', `${prefs.tocFontSize}px`);

    setWritingModeState({
        focusMode: prefs.focusMode,
        typewriterMode: prefs.typewriterMode,
    });
    root.dataset.focusMode = prefs.focusMode ? 'active' : 'inactive';
    root.dataset.typewriterMode = prefs.typewriterMode ? 'active' : 'inactive';
    syncNativeWritingModeMenuState(prefs);

    notifyAppearanceChange(
        resolvedAppearance,
        appearancePreference,
        prefs.skin,
        root.dataset.colorScheme,
    );
}

/**
 * 同步 Tauri 原生菜单的勾选状态；普通浏览器预览下调用失败会被静默忽略。
 * @param {object} prefs - 已规范化的编辑器偏好。
 */
function syncNativeWritingModeMenuState(prefs) {
    if (typeof window === 'undefined') return;
    void invoke('set_writing_mode_menu_state', {
        focusMode: prefs.focusMode === true,
        typewriterMode: prefs.typewriterMode === true,
    }).catch(() => {});
}

let prefersDarkMediaQuery = null;
let prefersDarkMediaQueryHandler = null;
let lastAppliedSettings = { ...defaultEditorSettings };
let currentAppearancePreference = defaultEditorSettings.appearance;
let lastNotifiedAppearance = null;
let lastNotifiedPreference = null;
let lastNotifiedSkin = null;
let lastNotifiedColorScheme = null;
const appearanceListeners = new Set();

const themeAssets = import.meta.glob('../../styles/themes/*.css', {
    query: '?url',
    import: 'default',
    eager: true,
});

const themeUrlByName = Object.entries(themeAssets).reduce((acc, [path, url]) => {
    const match = path.match(/\/([^/]+)\.css$/);
    if (match && match[1]) {
        acc[match[1]] = url;
    }
    return acc;
}, {});

function resolveAppearance(preference) {
    if (preference === 'light' || preference === 'dark') {
        return preference;
    }
    return getSystemAppearance();
}

function getSystemAppearance() {
    if (!prefersDarkMediaQuery && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        prefersDarkMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    }

    if (!prefersDarkMediaQuery) {
        return 'light';
    }

    return prefersDarkMediaQuery.matches ? 'dark' : 'light';
}

function ensureSystemAppearanceListener() {
    if (prefersDarkMediaQuery && prefersDarkMediaQueryHandler) {
        return;
    }

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !prefersDarkMediaQuery) {
        prefersDarkMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    }

    if (!prefersDarkMediaQuery || prefersDarkMediaQueryHandler) {
        return;
    }

    prefersDarkMediaQueryHandler = () => {
        if (currentAppearancePreference === 'system') {
            applyEditorSettings(lastAppliedSettings);
        }
    };

    if (typeof prefersDarkMediaQuery.addEventListener === 'function') {
        prefersDarkMediaQuery.addEventListener('change', prefersDarkMediaQueryHandler);
    } else if (typeof prefersDarkMediaQuery.addListener === 'function') {
        prefersDarkMediaQuery.addListener(prefersDarkMediaQueryHandler);
    }
}

function notifyAppearanceChange(resolvedAppearance, preference, skin, colorScheme) {
    if (
        resolvedAppearance === lastNotifiedAppearance &&
        preference === lastNotifiedPreference &&
        skin === lastNotifiedSkin &&
        colorScheme === lastNotifiedColorScheme
    ) {
        return;
    }

    lastNotifiedAppearance = resolvedAppearance;
    lastNotifiedPreference = preference;
    lastNotifiedSkin = skin;
    lastNotifiedColorScheme = colorScheme;

    appearanceListeners.forEach(listener => {
        try {
            listener({ appearance: resolvedAppearance, preference, skin, colorScheme });
        } catch (error) {
            console.warn('appearance listener error', error);
        }
    });
}

export function onEditorAppearanceChange(listener) {
    if (typeof listener !== 'function') {
        return () => {};
    }
    appearanceListeners.add(listener);
    return () => {
        appearanceListeners.delete(listener);
    };
}

function loadTheme(themeName) {
    const theme = themeName || 'default';
    const themeId = 'markdown-theme-stylesheet';

    const existingTheme = document.getElementById(themeId);
    if (existingTheme) {
        existingTheme.remove();
    }

    const href = themeUrlByName[theme] || themeUrlByName.default || `/styles/themes/${theme}.css`;

    const link = document.createElement('link');
    link.id = themeId;
    link.dataset.themeName = theme;
    link.rel = 'stylesheet';
    link.href = href;

    document.head.appendChild(link);
}
