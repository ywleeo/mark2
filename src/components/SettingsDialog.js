import { actionIcon } from '../icons/uiIcons.js';
import { mountDialog } from './dialogSurface.js';
/** 应用设置对话框，负责偏好展示与表单提交。 */
import { pageWidthKey, readPageWidth, savePageWidth } from './markdown-toolbar/pageWidth.js';
import { defaultEditorSettings, editorialTypography } from '../utils/editorSettings.js';
import { Dropdown } from './Dropdown.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { t, getLocale, setLocale } from '../i18n/index.js';
import { KeybindingsSettings } from './KeybindingsSettings.js';
import { saveCustomKeybindings } from '../utils/keybindingsStorage.js';
import { PROVIDER_PRESETS } from '../modules/ai-assistant/providerPresets.js';
import { invoke } from '@tauri-apps/api/core';
import { isMac } from '../utils/platform.js';
import { SUPPORTS_DESKTOP_UPDATER, PRIVACY_POLICY_URL } from '../config/distribution.js';
import { revokeSharingConsents, showPrivacyInformation } from '../modules/privacy/dataSharingConsent.js';
import { createLogger } from '../core/diagnostics/Logger.js';
import { renderSettingsAiSection } from './settings/SettingsAiSection.js';
import { buildAiProviderCard } from './settings/AiProviderCard.js';
import { withHttpStatus } from '../modules/ai-assistant/providerErrors.js';
import { discoverProviderModels, getConfiguredModelGroups } from '../modules/ai-assistant/providerModels.js';
import { renderSettingsShareSection } from './settings/SettingsShareSection.js';
import { SettingsFileExclusionsSection, renderSettingsFileExclusionsSection } from './settings/SettingsFileExclusionsSection.js';
import { loadGistShareSettings, saveGistApiKey } from '../modules/share/gistSettings.js';
import {
    getAppColorSchemes,
    normalizeAppColorSchemes,
    resolveAppColorScheme,
} from '../config/appSkins.js';

const GIST_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Mark2';

const DEFAULT_APP_EXTENSIONS = ['md', 'markdown', 'mkd', 'txt', 'json'];
const logger = createLogger('settings');

// 动态导入 aiService（避免循环依赖）
let aiService = null;
const getAiService = async () => {
    if (!aiService) {
        const module = await import('../modules/ai-assistant/aiService.js');
        aiService = module.aiService;
    }
    return aiService;
};

/** 管理各设置页的控件和保存流程。 */
export class SettingsDialog {
    constructor(options = {}) {
        this.onSubmit = typeof options.onSubmit === 'function' ? options.onSubmit : null;
        this.onCancel = typeof options.onCancel === 'function' ? options.onCancel : null;
        this.isOpen = false;
        this.cleanupFunctions = [];

        this.recommendedFonts = [
            {
                label: 'SF Pro / System Sans',
                value: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif",
            },
            {
                label: 'Inter',
                value: "Inter, 'Helvetica Neue', 'Segoe UI', sans-serif",
            },
            {
                label: 'Source Sans Pro',
                value: "'Source Sans Pro', 'Helvetica Neue', 'PingFang SC', sans-serif",
            },
            {
                label: 'JetBrains Mono',
                value: "'JetBrains Mono', 'Fira Code', 'Menlo', monospace",
            },
        ];

        this.codeModeFonts = [
            { label: 'JetBrains Mono', value: "'JetBrains Mono', monospace" },
            { label: 'Fira Code', value: "'Fira Code', monospace" },
            { label: 'Source Code Pro', value: "'Source Code Pro', monospace" },
            { label: 'Monaco', value: "'Monaco', monospace" },
            { label: 'Menlo', value: "'Menlo', monospace" },
            { label: 'Consolas', value: "'Consolas', monospace" },
            { label: 'Courier New', value: "'Courier New', monospace" },
        ];

        this.currentTab = 'general'; // 'general', 'editor', 'code', or 'ai'

        this.root = document.createElement('div');
        this.root.className = 'settings-modal hidden';
        this.root.innerHTML = `
            <div class="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settingsDialogTitle">
                <form class="settings-form">
                    <header class="settings-header">
                        <h2 id="settingsDialogTitle">${t('settings.title')}</h2>
                        <nav class="settings-tabs">
                            <button type="button" class="settings-tab active" data-tab="general">${t('settings.tabGeneral')}</button>
                            <button type="button" class="settings-tab" data-tab="editor">${t('settings.tabMarkdown')}</button>
                            <button type="button" class="settings-tab" data-tab="code">${t('settings.tabCode')}</button>
                            <button type="button" class="settings-tab" data-tab="files">${t('fileExclusions.tab')}</button>
                            <button type="button" class="settings-tab" data-tab="ai">${t('settings.tabAi')}</button>
                            <button type="button" class="settings-tab" data-tab="share">${t('settings.tabShare')}</button>
                            <button type="button" class="settings-tab" data-tab="keybindings">${t('settings.tabKeybindings')}</button>
                        </nav>
                    </header>

                    <!-- General 设置 -->
                    <section class="settings-body" data-tab-content="general">
                        <div class="settings-rows">
                            <fieldset class="settings-skin-picker">
                                <legend>${t('settings.skin')}</legend>
                                <p class="settings-section-desc">${t('settings.skinDescription')}</p>
                                <div class="settings-skin-picker__cards">
                                    <label class="settings-skin-card">
                                        <input type="radio" name="skin" value="classic" checked>
                                        <span class="settings-skin-card__preview settings-skin-card__preview--classic" aria-hidden="true">
                                            <span class="settings-skin-card__rail"></span>
                                            <span class="settings-skin-card__page"><i></i><i></i><i></i></span>
                                        </span>
                                        <span class="settings-skin-card__name">${t('settings.skinClassic')}</span>
                                        <span class="settings-skin-card__detail">${t('settings.skinClassicDetail')}</span>
                                    </label>
                                    <label class="settings-skin-card">
                                        <input type="radio" name="skin" value="editorial">
                                        <span class="settings-skin-card__preview settings-skin-card__preview--editorial" aria-hidden="true">
                                            <span class="settings-skin-card__rail"></span>
                                            <span class="settings-skin-card__page"><i></i><i></i><i></i></span>
                                        </span>
                                        <span class="settings-skin-card__name">${t('settings.skinEditorial')}</span>
                                        <span class="settings-skin-card__detail">${t('settings.skinEditorialDetail')}</span>
                                    </label>
                                </div>
                            </fieldset>
                            <fieldset class="settings-color-scheme-picker" data-ref="colorSchemePicker">
                                <legend>${t('settings.appColorScheme')}</legend>
                                <p class="settings-section-desc">${t('settings.appColorSchemeDescription')}</p>
                                <div class="settings-color-scheme-picker__options" data-ref="colorSchemeOptions" role="radiogroup"></div>
                            </fieldset>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.appearance')}</span>
                                <select name="appearance" class="settings-row__control">
                                    <option value="system">${t('settings.appearanceSystem')}</option>
                                    <option value="light">${t('settings.appearanceLight')}</option>
                                    <option value="dark">${t('settings.appearanceDark')}</option>
                                </select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.language')}</span>
                                <select name="language" class="settings-row__control">
                                    <option value="en">English</option>
                                    <option value="zh-CN">简体中文</option>
                                    <option value="zh-TW">繁體中文</option>
                                </select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.tabFontSize')}</span>
                                <input type="number" name="tabFontSize" min="9" max="24" step="1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.showTabCloseButton')}</span>
                                <input type="checkbox" name="showTabCloseButton" class="settings-row__control settings-row__control--toggle" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.sidebarFontSize')}</span>
                                <input type="number" name="sidebarFontSize" min="9" max="24" step="1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.tocFontSize')}</span>
                                <input type="number" name="tocFontSize" min="9" max="24" step="1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.autoSave')}</span>
                                <input type="checkbox" name="autoSave" class="settings-row__control settings-row__control--toggle" />
                            </label>
                            ${SUPPORTS_DESKTOP_UPDATER ? `<label class="settings-row">
                                <span class="settings-row__label">${t('settings.allowAutoUpdate')}</span>
                                <input type="checkbox" name="allowAutoUpdate" class="settings-row__control settings-row__control--toggle" />
                            </label>` : ''}
                            <div class="settings-row">
                                <span class="settings-row__label">${t('privacy.title')}</span>
                                <button type="button" data-action="privacyInfo">${t('privacy.view')}</button>
                                ${PRIVACY_POLICY_URL ? `<button type="button" data-action="privacyPolicy">${t('privacy.policy')}</button>` : ''}
                                <button type="button" data-action="revokeSharing">${t('privacy.revoke')}</button>
                            </div>
                            ${isMac ? `
                            <div class="settings-row settings-row--default-app" data-ref="defaultAppRow">
                                <span class="settings-row__label">${t('settings.defaultApp')}</span>
                                <div class="settings-default-app-actions">
                                    <div class="settings-default-app-exts" data-ref="defaultAppExts"></div>
                                    <button type="button" class="settings-default-app-btn ui-button" data-ref="defaultAppBtn">…</button>
                                </div>
                            </div>
                            ` : ''}
                        </div>
                    </section>

                    <!-- 快捷键设置 -->
                    <section class="settings-body hidden" data-tab-content="keybindings">
                        <div data-ref="keybindingsContainer" class="keybindings-container"></div>
                    </section>

                    <!-- 编辑器设置 -->
                    <section class="settings-body hidden" data-tab-content="editor">
                        <div class="settings-rows">
                            <label class="settings-row" data-ref="markdownThemeRow">
                                <span class="settings-row__label">${t('settings.theme')}</span>
                                <select name="theme" class="settings-row__control">
                                    <option value="default">GitHub</option>
                                    <option value="emerald">Emerald</option>
                                    <option value="notion">Notion</option>
                                </select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.font')}</span>
                                <select name="fontFamily" class="settings-row__control"></select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.fontSize')}</span>
                                <input type="number" name="fontSize" min="10" max="48" step="1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.lineHeight')}</span>
                                <input type="number" name="lineHeight" min="1.0" max="3.0" step="0.05" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.letterSpacing')}</span>
                                <input type="number" name="letterSpacing" min="-2" max="10" step="0.1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.fontWeight')}</span>
                                <select name="fontWeight" class="settings-row__control">
                                    <option value="100">${t('settings.weightThin')}</option>
                                    <option value="200">${t('settings.weightExtraLight')}</option>
                                    <option value="300">${t('settings.weightLight')}</option>
                                    <option value="400">${t('settings.weightRegular')}</option>
                                    <option value="500">${t('settings.weightMedium')}</option>
                                    <option value="600">${t('settings.weightSemibold')}</option>
                                    <option value="700">${t('settings.weightBold')}</option>
                                    <option value="800">${t('settings.weightExtraBold')}</option>
                                    <option value="900">${t('settings.weightBlack')}</option>
                                </select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.readingWidth')}</span>
                                <input type="number" name="readingWidth" min="360" step="1" placeholder="${t('settings.autoWidth')}" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.showTocOnOpen')}</span>
                                <input type="checkbox" name="showTocOnOpen" class="settings-row__control settings-row__control--toggle" />
                            </label>
                            <div class="settings-row">
                                <button type="button" class="settings-default-app-btn ui-button" data-action="reset-typography">${t('settings.resetTypography')}</button>
                            </div>
                        </div>
                    </section>

                    <!-- Code 模式设置 -->
                    <section class="settings-body hidden" data-tab-content="code">
                        <div class="settings-rows">
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.colorScheme')}</span>
                                <select name="codeTheme" class="settings-row__control">
                                    <option value="auto">Auto</option>
                                    <option value="vs">VS Code</option>
                                    <option value="monokai">Monokai</option>
                                    <option value="dracula">Dracula</option>
                                    <option value="one-dark-pro">One Dark Pro</option>
                                    <option value="github">GitHub</option>
                                    <option value="night-owl">Night Owl</option>
                                    <option value="solarized">Solarized</option>
                                </select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.font')}</span>
                                <select name="codeFontFamily" class="settings-row__control"></select>
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.fontSize')}</span>
                                <input type="number" name="codeFontSize" min="10" max="48" step="1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.lineHeight')}</span>
                                <input type="number" name="codeLineHeight" min="1.0" max="3.0" step="0.1" class="settings-row__control" />
                            </label>
                            <label class="settings-row">
                                <span class="settings-row__label">${t('settings.fontWeight')}</span>
                                <select name="codeFontWeight" class="settings-row__control">
                                    <option value="100">${t('settings.weightThin')}</option>
                                    <option value="200">${t('settings.weightExtraLight')}</option>
                                    <option value="300">${t('settings.weightLight')}</option>
                                    <option value="400">${t('settings.weightRegular')}</option>
                                    <option value="500">${t('settings.weightMedium')}</option>
                                    <option value="600">${t('settings.weightSemibold')}</option>
                                    <option value="700">${t('settings.weightBold')}</option>
                                    <option value="800">${t('settings.weightExtraBold')}</option>
                                    <option value="900">${t('settings.weightBlack')}</option>
                                </select>
                            </label>
                        </div>
                    </section>

                    ${renderSettingsAiSection(t)}
                    ${renderSettingsShareSection(t)}
                    ${renderSettingsFileExclusionsSection()}

                    <footer class="settings-footer">
                        <button type="button" class="btn secondary ui-button" data-action="cancel">${t('settings.cancel')}</button>
                        <button type="submit" class="btn primary ui-button ui-primary">${t('settings.save')}</button>
                    </footer>
                </form>
            </div>
        `;

        document.body.appendChild(this.root);

        this.form = this.root.querySelector('.settings-form');
        this.fileExclusionsSection = new SettingsFileExclusionsSection(this.root.querySelector('[data-ref="fileExclusions"]'));

        // Tab 元素
        this.tabButtons = this.root.querySelectorAll('.settings-tab');
        this.tabContents = this.root.querySelectorAll('[data-tab-content]');

        // 编辑器设置字段
        this.themeSelect = this.form.querySelector('select[name="theme"]');
        this.skinRadios = this.form.querySelectorAll('input[name="skin"]');
        this.markdownThemeRow = this.form.querySelector('[data-ref="markdownThemeRow"]');
        this.colorSchemePicker = this.form.querySelector('[data-ref="colorSchemePicker"]');
        this.colorSchemeOptions = this.form.querySelector('[data-ref="colorSchemeOptions"]');
        this.colorSchemePreferences = normalizeAppColorSchemes(null);
        this.appearanceSelect = this.form.querySelector('select[name="appearance"]');
        this.fontFamilySelect = this.form.querySelector('select[name="fontFamily"]');
        this.widthInput = this.form.elements.readingWidth;
        this.cleanupFunctions.push(addClickHandler(this.form.querySelector('[data-action="reset-typography"]'), () => {
            this._setTypography(this.typographySkin === 'editorial'
                ? { ...defaultEditorSettings, ...editorialTypography } : defaultEditorSettings);
            this.widthInput.value = '';
        }, { preventDefault: true }));
        this.fontSizeInput = this.form.querySelector('input[name="fontSize"]');
        this.lineHeightInput = this.form.querySelector('input[name="lineHeight"]');
        this.letterSpacingInput = this.form.querySelector('input[name="letterSpacing"]');
        this.fontWeightSelect = this.form.querySelector('select[name="fontWeight"]');

        // Language
        this.languageSelect = this.form.querySelector('select[name="language"]');

        // 通用：tab / sidebar / toc 字号
        this.tabFontSizeInput = this.form.querySelector('input[name="tabFontSize"]');
        this.showTabCloseButtonCheckbox = this.form.querySelector('input[name="showTabCloseButton"]');
        this.sidebarFontSizeInput = this.form.querySelector('input[name="sidebarFontSize"]');
        this.tocFontSizeInput = this.form.querySelector('input[name="tocFontSize"]');
        this.showTocOnOpenCheckbox = this.form.querySelector('input[name="showTocOnOpen"]');
        this.autoSaveCheckbox = this.form.querySelector('input[name="autoSave"]');
        this.allowAutoUpdateCheckbox = this.form.querySelector('input[name="allowAutoUpdate"]');
        for (const [action, handler] of [
            ['privacyInfo', showPrivacyInformation], ['revokeSharing', revokeSharingConsents],
            ['privacyPolicy', () => invoke('open_path_in_browser', { path: PRIVACY_POLICY_URL })],
        ]) {
            const button = this.form.querySelector(`[data-action="${action}"]`);
            if (button) this.cleanupFunctions.push(addClickHandler(button, () => {
                void handler().catch(error => logger.warn('隐私操作失败', { action, error }));
            }));
        }

        // Code 模式设置字段
        this.codeThemeSelect = this.form.querySelector('select[name="codeTheme"]');
        this.codeFontFamilySelect = this.form.querySelector('select[name="codeFontFamily"]');
        this.codeFontSizeInput = this.form.querySelector('input[name="codeFontSize"]');
        this.codeLineHeightInput = this.form.querySelector('input[name="codeLineHeight"]');
        this.codeFontWeightSelect = this.form.querySelector('select[name="codeFontWeight"]');
        // AI 场景设置字段
        this.aiCreativitySelect = this.form.querySelector('select[name="aiCreativity"]');
        this.aiCompletionLengthSelect = this.form.querySelector('select[name="aiCompletionLength"]');
        this.aiKeysListEl = this.root.querySelector('[data-ref="aiKeysList"]');
        this.translationModelSelectEl = this.root.querySelector('[data-ref="translationModelSelect"]');
        this.beautifyModelSelectEl = this.root.querySelector('[data-ref="beautifyModelSelect"]');
        this.completionModelSelectEl = this.root.querySelector('[data-ref="completionModelSelect"]');
        this.documentTaskModelSelectEl = this.root.querySelector('[data-ref="documentTaskModelSelect"]');
        this.aiConfiguredProviders = []; // [{ id, apiKey, isCustom?, name?, baseUrl?, models? }]

        // Gist 分享设置字段与创建 Token 外链。
        this.gistApiKeyInput = this.form.querySelector('input[name="gistApiKey"]');
        this.createGistTokenButton = this.form.querySelector('[data-action="createGistToken"]');
        if (this.createGistTokenButton) {
            const cleanup = addClickHandler(this.createGistTokenButton, async () => {
                try {
                    await invoke('open_path_in_browser', { path: GIST_TOKEN_URL });
                } catch (error) {
                    console.error('[SettingsDialog] 无法打开 GitHub Token 页面', error);
                }
            });
            this.cleanupFunctions.push(cleanup);
        }

        // AI 配置变化时刷新模型下拉。
        const refreshModels = () => {
            if (!this.isOpen) return;
            void this._refreshAiModelSelectsFromService();
        };
        getAiService().then((svc) => {
            const unsub = svc.subscribe((event) => {
                if (event.type === 'config') refreshModels();
            });
            this.cleanupFunctions.push(unsub);
        }).catch(() => {});

        // 快捷键设置
        this.keybindingsContainerEl = this.root.querySelector('[data-ref="keybindingsContainer"]');
        this.keybindingsSettings = null;

        // 默认应用按钮（仅 macOS 渲染）
        this.defaultAppBtn = this.root.querySelector('[data-ref="defaultAppBtn"]');
        this.defaultAppExtsEl = this.root.querySelector('[data-ref="defaultAppExts"]');
        if (this.defaultAppBtn) {
            const cleanup = addClickHandler(this.defaultAppBtn, () => this._onDefaultAppClick());
            this.cleanupFunctions.push(cleanup);
        }

        // 按钮
        this.cancelButton = this.form.querySelector('[data-action="cancel"]');
        this.saveButton = this.form.querySelector('button[type="submit"]');

        this.handleSubmit = this.handleSubmit.bind(this);

        this.form.addEventListener('submit', this.handleSubmit);

        // 皮肤自带正文样式；经典皮肤下才显示原有 Markdown 主题选择。
        this.skinRadios.forEach(radio => {
            const onChange = () => {
                // 字号是跨皮肤的阅读偏好，不能凭数值与默认值相同就覆盖它。
                const before = this.typographySkin === 'editorial' ? editorialTypography : defaultEditorSettings;
                const after = radio.value === 'editorial' ? editorialTypography : defaultEditorSettings;
                if (this.lineHeightInput.valueAsNumber === before.lineHeight) {
                    this.lineHeightInput.value = after.lineHeight;
                }
                this.typographySkin = radio.value;
                this.widthDrafts.set(this.widthKey, this.widthInput.value);
                this._loadPageWidth(radio.value);
                this._syncMarkdownThemeRow();
                this._renderColorSchemePicker();
            };
            radio.addEventListener('change', onChange);
            this.cleanupFunctions.push(() => radio.removeEventListener('change', onChange));
        });

        if (this.colorSchemeOptions) {
            const onColorSchemeChange = event => this._handleColorSchemeChange(event);
            this.colorSchemeOptions.addEventListener('change', onColorSchemeChange);
            this.cleanupFunctions.push(() => {
                this.colorSchemeOptions?.removeEventListener('change', onColorSchemeChange);
            });
        }

        // Tab 切换事件
        this.tabButtons.forEach(tab => {
            const cleanup = addClickHandler(tab, () => {
                this.switchTab(tab.dataset.tab);
            });
            this.cleanupFunctions.push(cleanup);
        });

        // 使用统一的点击处理函数
        if (this.cancelButton) {
            const cleanup1 = addClickHandler(this.cancelButton, () => {
                this.close(true);
            });
            this.cleanupFunctions.push(cleanup1);
        }

        if (this.saveButton) {
            const cleanup2 = addClickHandler(this.saveButton, () => {
                this.form.requestSubmit();
            }, { preventDefault: true });
            this.cleanupFunctions.push(cleanup2);
        }

        this._dropdownMap = new Map();
        this.availableFonts = [];
        this.setAvailableFonts([]);
        this.initCodeFontOptions();
        this._wrapSettingsSelects();
    }

    _settingsSelectElements() {
        return [
            this.themeSelect,
            this.appearanceSelect,
            this.languageSelect,
            this.fontFamilySelect,
            this.fontWeightSelect,
            this.codeThemeSelect,
            this.codeFontFamilySelect,
            this.codeFontWeightSelect,
            this.aiCreativitySelect,
            this.aiCompletionLengthSelect,
        ].filter(Boolean);
    }

    _wrapSettingsSelects() {
        for (const el of this._settingsSelectElements()) {
            if (!this._dropdownMap.has(el)) {
                const search = el === this.fontFamilySelect || el === this.codeFontFamilySelect
                    ? { placeholder: t('search.find'), empty: t('search.noMatches') } : null;
                this._dropdownMap.set(el, new Dropdown(el, { search }));
            }
        }
    }

    _destroySettingsSelects() {
        for (const dd of this._dropdownMap.values()) {
            try { dd.destroy(); } catch (_) { /* ignore */ }
        }
        this._dropdownMap.clear();
    }

    _refreshDropdown(el) {
        const dd = this._dropdownMap.get(el);
        if (dd) dd.refresh();
    }

    _setSelectValue(el, value) {
        const v = value == null ? '' : String(value);
        const dd = this._dropdownMap.get(el);
        if (dd) {
            dd.setValue(v);
        } else if (el) {
            el.value = v;
        }
    }

    /** 根据整体皮肤显示经典皮肤的独立 Markdown 主题设置。 */
    _syncMarkdownThemeRow() {
        const skin = this.form.querySelector('input[name="skin"]:checked')?.value || 'classic';
        this.markdownThemeRow?.classList.toggle('hidden', skin !== 'classic');
    }

    /** 渲染当前皮肤允许使用的配色，并保留其他皮肤已经选择的方案。 */
    _renderColorSchemePicker() {
        if (!this.colorSchemeOptions) return;
        const skin = this.form.querySelector('input[name="skin"]:checked')?.value || 'classic';
        const selected = resolveAppColorScheme(skin, this.colorSchemePreferences);
        const schemes = getAppColorSchemes(skin);
        this.colorSchemeOptions.innerHTML = '';
        this.colorSchemeOptions.setAttribute('aria-label', t('settings.appColorScheme'));

        for (const scheme of schemes) {
            const label = document.createElement('label');
            label.className = 'settings-color-scheme-option';

            const input = document.createElement('input');
            input.type = 'radio';
            input.name = 'appColorScheme';
            input.value = scheme.id;
            input.checked = scheme.id === selected;

            const swatches = document.createElement('span');
            swatches.className = 'settings-color-scheme-option__swatches';
            swatches.setAttribute('aria-hidden', 'true');
            for (const color of scheme.preview) {
                const swatch = document.createElement('i');
                swatch.style.backgroundColor = color;
                swatches.appendChild(swatch);
            }

            const name = document.createElement('span');
            name.className = 'settings-color-scheme-option__name';
            name.textContent = t(scheme.labelKey);
            label.append(input, swatches, name);
            this.colorSchemeOptions.appendChild(label);
        }

        this.colorSchemePicker?.classList.toggle('hidden', schemes.length < 2);
        this._syncSkinCardPreview();
    }

    /** 记录当前皮肤的新配色选择，切换皮肤时不会覆盖其他皮肤的偏好。 */
    _handleColorSchemeChange(event) {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.name !== 'appColorScheme') return;
        const skin = this.form.querySelector('input[name="skin"]:checked')?.value || 'classic';
        this.colorSchemePreferences = normalizeAppColorSchemes({
            ...this.colorSchemePreferences,
            [skin]: input.value,
        });
        this._syncSkinCardPreview();
    }

    /** 让每个皮肤缩略图即时反映其独立保存的配色。 */
    _syncSkinCardPreview() {
        for (const skin of ['classic', 'editorial']) {
            const preview = this.form.querySelector(`.settings-skin-card__preview--${skin}`);
            const schemeId = resolveAppColorScheme(skin, this.colorSchemePreferences);
            const scheme = getAppColorSchemes(skin).find(item => item.id === schemeId);
            if (!preview || !scheme) continue;
            preview.dataset.colorScheme = scheme.id;
            preview.style.setProperty('--skin-preview-rail', scheme.preview[0]);
            preview.style.setProperty('--skin-preview-page', scheme.previewPage || scheme.preview[0]);
            preview.style.setProperty('--skin-preview-heading', scheme.preview[1]);
            preview.style.setProperty('--skin-preview-line', scheme.preview[2]);
            preview.style.setProperty('--skin-preview-accent', scheme.preview[2]);
        }
    }

    switchTab(tabName) {
        this.currentTab = tabName;

        // 更新 tab 按钮状态
        this.tabButtons.forEach(tab => {
            tab.setAttribute('aria-pressed', String(tab.dataset.tab === tabName));
            if (tab.dataset.tab === tabName) {
                tab.classList.add('active');
            } else {
                tab.classList.remove('active');
            }
        });

        // 更新内容显示
        this.tabContents.forEach(content => {
            if (content.dataset.tabContent === tabName) {
                content.classList.remove('hidden');
            } else {
                content.classList.add('hidden');
            }
        });

    }

    initCodeFontOptions() {
        this.codeFontFamilySelect.innerHTML = '';

        const defaultOption = document.createElement('option');
        defaultOption.value = '';
        defaultOption.textContent = t('settings.systemDefault');
        this.codeFontFamilySelect.appendChild(defaultOption);

        this.codeModeFonts.forEach(font => {
            const option = document.createElement('option');
            option.value = font.value;
            option.textContent = font.label;
            this.codeFontFamilySelect.appendChild(option);
        });
    }

    _loadPageWidth(skin) {
        this.widthKey = pageWidthKey(skin, document.body.classList.contains('is-dual-pane'));
        this.widthInput.value = this.widthDrafts.get(this.widthKey) ?? readPageWidth(this.widthKey) ?? '';
    }

    _setTypography(editorPrefs) {
        this._setSelectValue(this.themeSelect, editorPrefs.theme || 'default');
        this.syncFontSelection(editorPrefs.fontFamily || '');
        this.fontSizeInput.value = Number(editorPrefs.fontSize) || 16;
        this.lineHeightInput.value = Number(editorPrefs.lineHeight) || 1.6;
        this.letterSpacingInput.value = Number.isFinite(Number(editorPrefs.letterSpacing))
            ? Number(editorPrefs.letterSpacing)
            : 0;
        this.syncFontWeight(editorPrefs.fontWeight);
    }

    async open(settings, tab = 'general') {
        this.fileExclusionsSection.setSettings();
        const editorPrefs = settings || {};
        this.initialSettings = { ...editorPrefs };
        this.colorSchemePreferences = normalizeAppColorSchemes(editorPrefs.colorSchemes);

        // 编辑器设置
        const skin = editorPrefs.skin === 'editorial' ? 'editorial' : 'classic';
        const skinRadio = this.form.querySelector(`input[name="skin"][value="${skin}"]`);
        if (skinRadio) skinRadio.checked = true;
        this.typographySkin = skin;
        this._syncMarkdownThemeRow();
        this._renderColorSchemePicker();
        if (this.appearanceSelect) {
            this._setSelectValue(this.appearanceSelect, editorPrefs.appearance || 'system');
        }
        if (this.languageSelect) {
            this._setSelectValue(this.languageSelect, getLocale());
        }
        if (this.tabFontSizeInput) {
            this.tabFontSizeInput.value = Number(editorPrefs.tabFontSize) || 12;
        }
        if (this.showTabCloseButtonCheckbox) {
            this.showTabCloseButtonCheckbox.checked = editorPrefs.showTabCloseButton !== false;
        }
        if (this.sidebarFontSizeInput) {
            this.sidebarFontSizeInput.value = Number(editorPrefs.sidebarFontSize) || 12;
        }
        if (this.tocFontSizeInput) {
            this.tocFontSizeInput.value = Number(editorPrefs.tocFontSize) || 12;
        }
        this.showTocOnOpenCheckbox.checked = editorPrefs.showTocOnOpen === true;
        if (this.autoSaveCheckbox) {
            this.autoSaveCheckbox.checked = editorPrefs.autoSave !== false;
        }
        if (this.allowAutoUpdateCheckbox) {
            this.allowAutoUpdateCheckbox.checked = editorPrefs.allowAutoUpdate !== false;
        }
        this._setTypography(editorPrefs);
        this.widthDrafts = new Map();
        this._loadPageWidth(skin);

        const gistSettings = loadGistShareSettings();
        if (this.gistApiKeyInput) {
            this.gistApiKeyInput.value = gistSettings.apiKey;
        }

        // Code 模式设置
        this._setSelectValue(this.codeThemeSelect, editorPrefs.codeTheme || 'auto');
        this._setSelectValue(this.codeFontFamilySelect, editorPrefs.codeFontFamily || '');
        this.codeFontSizeInput.value = Number(editorPrefs.codeFontSize) || 14;
        this.codeLineHeightInput.value = Number(editorPrefs.codeLineHeight) || 1.5;
        this._setSelectValue(this.codeFontWeightSelect, String(editorPrefs.codeFontWeight || 400));
        // AI 场景设置 - 从 aiService 读取
        const aiConfig = await this.loadAiConfig();
        this.aiConfiguredProviders = (aiConfig.providers || [])
            .map(p => ({ ...p }));
        this._setSelectValue(this.aiCreativitySelect, aiConfig.preferences?.creativity || 'medium');
        this._setSelectValue(this.aiCompletionLengthSelect, aiConfig.preferences?.completionLength || 'medium');
        this._renderAiKeysList();
        this._renderModelSelects(
            aiConfig.translationModel,
            aiConfig.beautifyModel,
            aiConfig.completionModel,
            aiConfig.documentTaskModel,
        );

        // 快捷键设置
        if (this.keybindingsSettings) {
            this.keybindingsSettings.destroy();
        }
        this.keybindingsSettings = new KeybindingsSettings({
            container: this.keybindingsContainerEl,
        });

        // 默认打开方式状态查询（异步，不阻塞 open）
        this._refreshDefaultAppStatus();

        // 等待服务商和模型列表渲染完毕，再定位到调用方指定的设置页。
        this.switchTab(tab);

        this.root.classList.remove('hidden');
        this.releaseDialog ??= mountDialog(this.root.querySelector('.settings-dialog'), {
            dismiss: () => this.close(true),
            initialFocus: this.root.querySelector('.settings-tab.active'),
        });
        this.isOpen = true;
        if (tab === 'share') {
            this.gistApiKeyInput?.focus();
        } else if (tab === 'ai') {
            const target = this.documentTaskModelSelectEl?.options.length > 1
                ? this._dropdownMap.get(this.documentTaskModelSelectEl)?.trigger
                : this.aiKeysListEl?.querySelector('.ai-add-provider-btn');
            target?.focus();
        }
    }

    async _refreshDefaultAppStatus() {
        if (!this.defaultAppBtn) return;
        try {
            const status = await invoke('get_default_app_status', { extensions: DEFAULT_APP_EXTENSIONS });
            this._renderDefaultAppExts(status);
            const allSet = status.length > 0 && status.every(s => s.isSelf);
            if (allSet) {
                this.defaultAppBtn.textContent = t('settings.defaultAppAllSet');
                this.defaultAppBtn.dataset.state = 'done';
                this.defaultAppBtn.disabled = true;
            } else {
                this.defaultAppBtn.textContent = t('settings.defaultAppSet');
                this.defaultAppBtn.dataset.state = 'pending';
                this.defaultAppBtn.disabled = false;
            }
        } catch (error) {
            console.warn('[Settings] get_default_app_status failed:', error);
            this._renderDefaultAppExts(DEFAULT_APP_EXTENSIONS.map(ext => ({ extension: ext, isSelf: false })));
            this.defaultAppBtn.textContent = t('settings.defaultAppSet');
            this.defaultAppBtn.dataset.state = 'pending';
            this.defaultAppBtn.disabled = false;
        }
    }

    _renderDefaultAppExts(status) {
        if (!this.defaultAppExtsEl) return;
        this.defaultAppExtsEl.innerHTML = '';
        status.forEach(s => {
            const chip = document.createElement('span');
            chip.className = s.isSelf
                ? 'settings-default-app-ext settings-default-app-ext--on'
                : 'settings-default-app-ext settings-default-app-ext--off';
            if (s.isSelf) chip.innerHTML = actionIcon('check', { size: 12 });
            chip.append(`.${s.extension}`);
            this.defaultAppExtsEl.appendChild(chip);
        });
    }

    async _onDefaultAppClick() {
        if (!this.defaultAppBtn || this.defaultAppBtn.disabled) return;
        this.defaultAppBtn.disabled = true;
        try {
            const results = await invoke('set_as_default_app', { extensions: DEFAULT_APP_EXTENSIONS });
            const failed = Array.isArray(results) ? results.filter(r => !r.success) : [];
            if (failed.length > 0) {
                console.warn('[Settings] some extensions failed to set default:', failed);
            }
        } catch (error) {
            console.warn('[Settings] set_as_default_app failed:', error);
        }
        await this._refreshDefaultAppStatus();
    }

    async _refreshAiModelSelectsFromService() {
        const cfg = await this.loadAiConfig();
        this.aiConfiguredProviders = (cfg.providers || [])
            .map(p => ({ ...p }));
        this._renderAiKeysList();
        this._renderModelSelects(
            cfg.translationModel,
            cfg.beautifyModel,
            cfg.completionModel,
            cfg.documentTaskModel,
        );
    }

    async loadAiConfig() {
        try {
            const service = await getAiService();
            return service.getConfig();
        } catch (error) {
            console.warn('[SettingsDialog] 无法获取 AI 配置:', error);
            return { providers: [], activeProviderId: '', activeModel: '', preferences: { creativity: 'medium', completionLength: 'medium' } };
        }
    }

    close(triggerCancel = false) {
        this.fileExclusionsSection.cancel();
        if (!this.isOpen) {
            return;
        }

        if (this.keybindingsSettings) {
            this.keybindingsSettings.destroy();
            this.keybindingsSettings = null;
        }

        this._disposeProviderDropdown();
        this.root.classList.add('hidden');
        for (const dropdown of this._dropdownMap.values()) dropdown.close();
        this.releaseDialog?.();
        this.releaseDialog = null;
        this.isOpen = false;

        if (triggerCancel && this.onCancel) {
            this.onCancel();
        }
    }

    /** 先校验全局文件规则；取消或校验失败时不提交任何设置。 */
    async handleSubmit(event) {
        event.preventDefault();
        if (this.isSubmitting) return;
        this.isSubmitting = true;
        this.saveButton.disabled = true;
        try {
            if (!await this.fileExclusionsSection.save()) {
                if (this.isOpen) {
                    this.switchTab('files');
                    this.fileExclusionsSection.focusFirstError();
                }
                return;
            }
            if (this.isOpen) await this.submitSettings();
        } finally {
            this.isSubmitting = false;
            this.saveButton.disabled = false;
        }
    }

    /** 提交编辑器、AI、分享及快捷键设置，保持各模块独立存储。 */
    async submitSettings() {
        // 编辑器设置
        const skin = this.form.querySelector('input[name="skin"]:checked')?.value || 'classic';
        const theme = this.themeSelect.value || 'default';
        const appearance = (this.appearanceSelect?.value || 'system').toLowerCase();
        const fontSize = Number(this.fontSizeInput.value);
        const lineHeight = Number(this.lineHeightInput.value);
        const letterSpacing = Number(this.letterSpacingInput.value);
        const fontFamily = (this.fontFamilySelect.value || '').trim();
        const fontWeight = Number(this.fontWeightSelect.value);

        const normalizedSize = Number.isFinite(fontSize) ? this.clamp(fontSize, 10, 48) : 16;
        const normalizedLineHeight = Number.isFinite(lineHeight) ? this.clamp(lineHeight, 1.0, 3.0) : 1.6;
        const normalizedLetterSpacing = Number.isFinite(letterSpacing)
            ? this.clamp(letterSpacing, -2, 10)
            : 0;

        // Code 模式设置
        const codeTheme = (this.codeThemeSelect.value || '').trim();
        const codeFontSize = Number(this.codeFontSizeInput.value);
        const codeLineHeight = Number(this.codeLineHeightInput.value);
        const codeFontFamily = (this.codeFontFamilySelect.value || '').trim();
        const codeFontWeight = Number(this.codeFontWeightSelect.value);
        const normalizedCodeSize = Number.isFinite(codeFontSize) ? this.clamp(codeFontSize, 10, 48) : 14;
        const normalizedCodeLineHeight = Number.isFinite(codeLineHeight) ? this.clamp(codeLineHeight, 1.0, 3.0) : 1.5;

        // General：tab / sidebar / toc 字号
        const tabFontSize = Number(this.tabFontSizeInput?.value);
        const sidebarFontSize = Number(this.sidebarFontSizeInput?.value);
        const tocFontSize = Number(this.tocFontSizeInput?.value);
        const normalizedTabSize = Number.isFinite(tabFontSize) ? this.clamp(tabFontSize, 9, 24) : 12;
        const normalizedSidebarSize = Number.isFinite(sidebarFontSize) ? this.clamp(sidebarFontSize, 9, 24) : 12;
        const normalizedTocSize = Number.isFinite(tocFontSize) ? this.clamp(tocFontSize, 9, 24) : 12;
        const showTabCloseButton = this.showTabCloseButtonCheckbox
            ? Boolean(this.showTabCloseButtonCheckbox.checked)
            : true;
        const autoSave = this.autoSaveCheckbox ? Boolean(this.autoSaveCheckbox.checked) : true;
        const allowAutoUpdate = this.allowAutoUpdateCheckbox ? Boolean(this.allowAutoUpdateCheckbox.checked) : true;

        const sanitized = {
            skin,
            colorSchemes: normalizeAppColorSchemes(this.colorSchemePreferences),
            theme: theme,
            appearance: ['light', 'dark', 'system'].includes(appearance) ? appearance : 'system',
            fontSize: normalizedSize,
            lineHeight: Number(normalizedLineHeight.toFixed(2)),
            letterSpacing: Number(normalizedLetterSpacing.toFixed(2)),
            fontFamily: fontFamily || '',
            fontWeight: Number.isFinite(fontWeight) ? fontWeight : 400,
            codeTheme: codeTheme || 'auto',
            codeFontSize: normalizedCodeSize,
            codeLineHeight: Number(normalizedCodeLineHeight.toFixed(2)),
            codeFontFamily: codeFontFamily || '',
            codeFontWeight: Number.isFinite(codeFontWeight) ? codeFontWeight : 400,
            tabFontSize: normalizedTabSize,
            showTabCloseButton,
            sidebarFontSize: normalizedSidebarSize,
            tocFontSize: normalizedTocSize,
            showTocOnOpen: this.showTocOnOpenCheckbox.checked,
            autoSave,
            allowAutoUpdate,
        };

        // AI 场景设置
        const providers = this.aiConfiguredProviders
            .filter(p => p.apiKey?.trim())
            .map(p => {
                if (p.isCustom) return { id: p.id, name: p.name, baseUrl: p.baseUrl, apiKey: p.apiKey.trim(), models: p.models, isCustom: true };
                const entry = { id: p.id, apiKey: p.apiKey.trim() };
                if (p.fetchedModels?.length) entry.fetchedModels = p.fetchedModels;
                return entry;
            });
        const parseModelSlot = (val) => {
            const [providerId, ...rest] = (val || '').split('::');
            const model = rest.join('::');
            return providerId && model ? { providerId, model } : null;
        };
        const aiConfig = {
            providers,
            translationModel: parseModelSlot(this.translationModelSelectEl?.value),
            beautifyModel: parseModelSlot(this.beautifyModelSelectEl?.value),
            completionModel: parseModelSlot(this.completionModelSelectEl?.value),
            documentTaskModel: parseModelSlot(this.documentTaskModelSelectEl?.value),
            preferences: {
                creativity: this.aiCreativitySelect.value || 'medium',
                completionLength: this.aiCompletionLengthSelect?.value || 'medium',
            },
        };
        await this.saveAiConfig(aiConfig);

        // 分享凭据由分享模块独立保存，不进入 editor settings。
        saveGistApiKey(this.gistApiKeyInput?.value || '');

        // 保存自定义快捷键
        if (this.keybindingsSettings) {
            await saveCustomKeybindings(this.keybindingsSettings.getCustomBindings());
        }

        const width = Number(this.widthInput.value) || null;
        if (width !== readPageWidth(this.widthKey)) savePageWidth(this.widthKey, width);

        if (this.onSubmit) {
            this.onSubmit(sanitized);
        }

        // Language change triggers reload — must be after other settings are saved
        const newLocale = this.languageSelect?.value;
        if (newLocale && newLocale !== getLocale()) {
            this.close(false);
            setLocale(newLocale);
            return;
        }

        this.close(false);
    }

    async saveAiConfig(config) {
        try {
            const service = await getAiService();
            service.saveConfig(config);
            logger.info('AI 配置已保存');
        } catch (error) {
            console.error('[SettingsDialog] 保存 AI 配置失败:', error);
        }
    }

    syncFontSelection(fontFamily) {
        const value = typeof fontFamily === 'string' ? fontFamily.trim() : '';

        if (!value) {
            const removed = this.removeDynamicFontOption();
            if (removed) this._refreshDropdown(this.fontFamilySelect);
            this._setSelectValue(this.fontFamilySelect, '');
            return;
        }

        const options = Array.from(this.fontFamilySelect.options);
        const existing = options.find(option => option.value === value);

        if (existing) {
            if (existing.dataset.dynamic === 'true' && existing.textContent !== `Custom: ${value}`) {
                existing.textContent = `Custom: ${value}`;
                this._refreshDropdown(this.fontFamilySelect);
            }
            this._setSelectValue(this.fontFamilySelect, value);
            return;
        }

        this.removeDynamicFontOption();
        const customOption = document.createElement('option');
        customOption.value = value;
        customOption.textContent = `Custom: ${value}`;
        customOption.dataset.dynamic = 'true';
        this.fontFamilySelect.appendChild(customOption);
        this._refreshDropdown(this.fontFamilySelect);
        this._setSelectValue(this.fontFamilySelect, value);
    }

    removeDynamicFontOption() {
        const options = Array.from(this.fontFamilySelect.options);
        const custom = options.find(option => option.dataset.dynamic === 'true');
        if (custom) {
            custom.remove();
            return true;
        }
        return false;
    }

    syncFontWeight(weight) {
        const allowed = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];
        const value = Number.isFinite(Number(weight)) ? String(weight) : '400';
        this._setSelectValue(this.fontWeightSelect, allowed.includes(value) ? value : '400');
    }

    setAvailableFonts(fonts = []) {
        const previousValue = this.fontFamilySelect.value;
        const normalized = Array.isArray(fonts)
            ? Array.from(
                  new Set(
                      fonts
                          .map(name => (typeof name === 'string' ? name.trim() : ''))
                          .filter(Boolean)
                  )
              )
            : [];

        normalized.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'accent' }));
        this.availableFonts = normalized;

        this.fontFamilySelect.innerHTML = '';

        const defaultOption = document.createElement('option');
        defaultOption.value = '';
        defaultOption.textContent = t('settings.systemDefault');
        this.fontFamilySelect.appendChild(defaultOption);

        if (this.recommendedFonts.length > 0) {
            const recommendedGroup = document.createElement('optgroup');
            recommendedGroup.label = t('settings.recommended');
            this.recommendedFonts.forEach(font => {
                const option = document.createElement('option');
                option.value = font.value;
                option.textContent = font.label;
                recommendedGroup.appendChild(option);
            });
            this.fontFamilySelect.appendChild(recommendedGroup);
        }

        if (this.availableFonts.length > 0) {
            const systemGroup = document.createElement('optgroup');
            systemGroup.label = t('settings.systemFonts');
            this.availableFonts.forEach(name => {
                const option = document.createElement('option');
                const cssValue = this.toCssFontValue(name);
                option.value = cssValue;
                option.textContent = name;
                option.dataset.displayName = name;
                systemGroup.appendChild(option);
            });
            this.fontFamilySelect.appendChild(systemGroup);
        }

        this._refreshDropdown(this.fontFamilySelect);
        this.syncFontSelection(previousValue || '');
    }

    toCssFontValue(name) {
        if (typeof name !== 'string') {
            return '';
        }

        const trimmed = name.trim();
        if (trimmed.length === 0) {
            return '';
        }

        const needsQuote = /[\s,]/.test(trimmed);
        const escaped = trimmed.replace(/'/g, "\\'");
        return needsQuote ? `'${escaped}'` : escaped;
    }

    clamp(value, min, max) {
        if (!Number.isFinite(value)) {
            return min;
        }
        return Math.min(Math.max(value, min), max);
    }

    // ── AI 设置 UI ───────────────────────────────────────

    _renderAiKeysList() {
        if (!this.aiKeysListEl) return;
        this._disposeProviderDropdown();
        this.aiKeysListEl.innerHTML = '';

        this.aiConfiguredProviders.forEach((provider, index) => {
            this.aiKeysListEl.appendChild(this._buildProviderRow(provider, index));
        });

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'ai-add-provider-btn ui-button';
        addBtn.textContent = t('settings.addProvider');
        const cleanup = addClickHandler(addBtn, () => this._showAddProviderForm(addBtn));
        this.cleanupFunctions.push(cleanup);
        this.aiKeysListEl.appendChild(addBtn);
    }

    _buildProviderRow(provider, index) {
        const preset = PROVIDER_PRESETS.find(p => p.id === provider.id);

        if (provider.isCustom) {
            return buildAiProviderCard({
                provider, index, translate: t,
                onChange: () => this._refreshModelSelects(),
                onRemove: () => {
                    this.aiConfiguredProviders = this.aiConfiguredProviders.filter(item => item !== provider);
                    this._renderAiKeysList();
                    this._refreshModelSelects();
                },
                onFetch: () => this._fetchProviderModels(index),
                addCleanup: cleanup => this.cleanupFunctions.push(cleanup),
            });
        }

        // Preset provider row
        const row = document.createElement('div');
        row.className = 'ai-key-row';

        const label = document.createElement('span');
        label.className = 'ai-key-row__name';
        label.textContent = preset?.name || provider.id;
        row.appendChild(label);

        const status = document.createElement('div');
        status.className = 'ai-provider-card__status';
        status.dataset.fetchStatus = String(index);
        status.setAttribute('role', 'status');

        const input = document.createElement('input');
        input.type = 'password';
        input.className = 'ai-key-row__input';
        input.placeholder = 'API Key';
        input.setAttribute('aria-label', label.textContent + ' API Key');
        input.value = provider.apiKey || '';
        input.autocomplete = 'off';
        input.addEventListener('input', () => {
            status.textContent = '';
            this.aiConfiguredProviders[index].apiKey = input.value.trim();
            this._refreshModelSelects();
        });
        row.appendChild(input);

        const fetchBtn = document.createElement('button');
        fetchBtn.type = 'button';
        fetchBtn.className = 'ai-key-row__fetch ui-button ui-icon-button';
        fetchBtn.title = t('settings.fetchList');
        fetchBtn.setAttribute('aria-label', fetchBtn.title);
        fetchBtn.innerHTML = actionIcon('refresh');
        fetchBtn.dataset.fetchIndex = String(index);
        const cf = addClickHandler(fetchBtn, () => this._fetchProviderModels(index));
        this.cleanupFunctions.push(cf);
        row.appendChild(fetchBtn);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'ai-provider-card__remove ui-button ui-danger ui-icon-button';
        removeBtn.title = t('settings.delete');
        removeBtn.setAttribute('aria-label', removeBtn.title + ' ' + label.textContent);
        removeBtn.innerHTML = actionIcon('trash');
        const c = addClickHandler(removeBtn, () => {
            this.aiConfiguredProviders.splice(index, 1);
            this._renderAiKeysList();
            this._refreshModelSelects();
        });
        this.cleanupFunctions.push(c);
        row.appendChild(removeBtn);

        const group = document.createElement('div');
        group.append(row, status);
        return group;
    }

    _disposeProviderDropdown() {
        this.providerDropdown?.destroy();
        this.providerDropdown = null;
    }

    _showAddProviderForm(addBtn) {
        const existing = this.aiKeysListEl.querySelector('.ai-add-form');
        if (existing) { this._disposeProviderDropdown(); existing.remove(); return; }

        const addedIds = new Set(this.aiConfiguredProviders.map(p => p.id));
        // 预置 Provider 按稳定 ID 去重，避免重复添加。
        const availablePresets = PROVIDER_PRESETS.filter(p => !addedIds.has(p.id));

        const form = document.createElement('div');
        form.className = 'ai-add-form';

        const providerSelect = document.createElement('select');
        providerSelect.className = 'ai-add-form__select';
        providerSelect.setAttribute('aria-label', t('settings.addProvider'));

        const blankOpt = document.createElement('option');
        blankOpt.value = '';
        blankOpt.textContent = t('settings.selectProvider');
        providerSelect.appendChild(blankOpt);

        availablePresets.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.id;
            opt.textContent = p.name;
            providerSelect.appendChild(opt);
        });

        const customOpt = document.createElement('option');
        customOpt.value = '__custom__';
        customOpt.textContent = t('settings.customProvider');
        providerSelect.appendChild(customOpt);

        form.appendChild(providerSelect);
        this.providerDropdown = new Dropdown(providerSelect);

        const fieldsEl = document.createElement('div');
        fieldsEl.className = 'ai-add-form__fields';
        form.appendChild(fieldsEl);

        const actions = document.createElement('div');
        actions.className = 'ai-add-form__actions';

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ai-add-form__btn ai-add-form__btn--secondary ui-button';
        cancelBtn.textContent = t('settings.cancel');
        const c1 = addClickHandler(cancelBtn, () => { this._disposeProviderDropdown(); form.remove(); addBtn.focus(); });
        this.cleanupFunctions.push(c1);

        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'ai-add-form__btn ai-add-form__btn--primary ui-button';
        confirmBtn.textContent = t('settings.add');

        actions.appendChild(cancelBtn);
        actions.appendChild(confirmBtn);
        form.appendChild(actions);

        const renderFields = (selectedId) => {
            fieldsEl.innerHTML = '';
            if (!selectedId) return;

            if (selectedId === '__custom__') {
                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.className = 'ai-add-form__input';
                nameInput.placeholder = t('settings.providerNamePlaceholder');
                nameInput.dataset.field = 'name';
                fieldsEl.appendChild(nameInput);

                const urlInput = document.createElement('input');
                urlInput.type = 'text';
                urlInput.className = 'ai-add-form__input';
                urlInput.placeholder = t('settings.baseUrlPlaceholder');
                urlInput.dataset.field = 'baseUrl';
                const urlLabel = document.createElement('label');
                urlLabel.className = 'ai-provider-card__field';
                const urlCaption = document.createElement('span');
                urlCaption.textContent = t('settings.baseUrl');
                urlLabel.append(urlCaption, urlInput);
                fieldsEl.appendChild(urlLabel);
            }

            const keyInput = document.createElement('input');
            keyInput.type = 'password';
            keyInput.className = 'ai-add-form__input';
            keyInput.placeholder = t('settings.apiKey');
            keyInput.autocomplete = 'off';
            keyInput.dataset.field = 'apiKey';
            const keyLabel = document.createElement('label');
            keyLabel.className = 'ai-provider-card__field';
            const keyCaption = document.createElement('span');
            keyCaption.textContent = t('settings.apiKey');
            keyLabel.append(keyCaption, keyInput);
            fieldsEl.appendChild(keyLabel);

            if (selectedId === '__custom__') {
                const modelsInput = document.createElement('input');
                modelsInput.type = 'text';
                modelsInput.className = 'ai-add-form__input';
                modelsInput.placeholder = t('settings.modelsPlaceholder');
                modelsInput.dataset.field = 'models';
                const modelsLabel = document.createElement('label');
                modelsLabel.className = 'ai-provider-card__field';
                const modelsCaption = document.createElement('span');
                modelsCaption.textContent = t('settings.models');
                modelsLabel.append(modelsCaption, modelsInput);
                fieldsEl.appendChild(modelsLabel);
            }
        };

        providerSelect.addEventListener('change', () => renderFields(providerSelect.value));

        const c2 = addClickHandler(confirmBtn, () => {
            const selectedId = providerSelect.value;
            if (!selectedId) return;

            const getField = (name) => fieldsEl.querySelector(`[data-field="${name}"]`)?.value?.trim() || '';

            if (selectedId === '__custom__') {
                const name = getField('name');
                const baseUrl = getField('baseUrl');
                if (!name || !baseUrl) return;
                this.aiConfiguredProviders.push({
                    id: `custom_${Date.now().toString(36)}`,
                    name,
                    baseUrl,
                    apiKey: getField('apiKey'),
                    models: getField('models').split(',').map(m => m.trim()).filter(Boolean),
                    isCustom: true,
                });
            } else {
                const apiKey = getField('apiKey');
                this.aiConfiguredProviders.push({ id: selectedId, apiKey });
                this._renderAiKeysList();
                this._refreshModelSelects();
                if (apiKey) this._fetchProviderModels(this.aiConfiguredProviders.length - 1);
                return;
            }

            this._renderAiKeysList();
            this._refreshModelSelects();
        });
        this.cleanupFunctions.push(c2);

        addBtn.parentNode.insertBefore(form, addBtn);
        this.providerDropdown.trigger.focus();
    }

    /** 为四种 AI 用途构建可按模型名或供应商筛选的候选列表。 */
    _renderModelSelects(translationModel, beautifyModel, completionModel, documentTaskModel) {
        if (!this.translationModelSelectEl
            || !this.beautifyModelSelectEl
            || !this.completionModelSelectEl
            || !this.documentTaskModelSelectEl) return;

        const buildOptions = (currentVal) => {
            const fragment = document.createDocumentFragment();
            const blank = document.createElement('option');
            blank.value = '';
            blank.textContent = '— ' + t('settings.selectModel') + ' —';
            fragment.appendChild(blank);

            getConfiguredModelGroups(this.aiConfiguredProviders).forEach(({ id, name, models }) => {
                if (models.length === 0) return;

                const group = document.createElement('optgroup');
                group.label = name;
                models.forEach(model => {
                    const opt = document.createElement('option');
                    opt.value = `${id}::${model}`;
                    opt.textContent = model;
                    if (opt.value === currentVal) opt.selected = true;
                    group.appendChild(opt);
                });
                fragment.appendChild(group);
            });
            return fragment;
        };

        const translationVal = translationModel ? `${translationModel.providerId}::${translationModel.model}` : '';
        const beautifyVal = beautifyModel ? `${beautifyModel.providerId}::${beautifyModel.model}` : '';
        const completionVal = completionModel ? `${completionModel.providerId}::${completionModel.model}` : '';
        const documentTaskVal = documentTaskModel ? `${documentTaskModel.providerId}::${documentTaskModel.model}` : '';

        this.translationModelSelectEl.innerHTML = '';
        this.translationModelSelectEl.appendChild(buildOptions(translationVal));

        this.beautifyModelSelectEl.innerHTML = '';
        this.beautifyModelSelectEl.appendChild(buildOptions(beautifyVal));

        this.completionModelSelectEl.innerHTML = '';
        this.completionModelSelectEl.appendChild(buildOptions(completionVal));

        this.documentTaskModelSelectEl.innerHTML = '';
        this.documentTaskModelSelectEl.appendChild(buildOptions(documentTaskVal));

        for (const el of [
            this.translationModelSelectEl,
            this.beautifyModelSelectEl,
            this.completionModelSelectEl,
            this.documentTaskModelSelectEl,
        ]) {
            const dropdown = this._dropdownMap.get(el);
            if (dropdown) {
                dropdown.refresh();
            } else {
                this._dropdownMap.set(el, new Dropdown(el, {
                    search: { placeholder: t('settings.searchModels'), empty: t('settings.noMatchingModels') },
                }));
            }
        }
    }

    _refreshModelSelects() {
        const parseVal = (val) => {
            const [providerId, ...rest] = (val || '').split('::');
            const model = rest.join('::');
            return providerId && model ? { providerId, model } : null;
        };
        this._renderModelSelects(
            parseVal(this.translationModelSelectEl?.value),
            parseVal(this.beautifyModelSelectEl?.value),
            parseVal(this.completionModelSelectEl?.value),
            parseVal(this.documentTaskModelSelectEl?.value),
        );
    }

    /** 获取当前服务商的模型，并在输入或配置变化时丢弃旧请求结果。 */
    async _fetchProviderModels(index) {
        const provider = this.aiConfiguredProviders[index];
        if (!provider) return;
        const btn = this.aiKeysListEl?.querySelector(`[data-fetch-index="${index}"]`);
        if (btn?.disabled) return;
        const status = this.aiKeysListEl?.querySelector(`[data-fetch-status="${index}"]`);
        const originalLabel = btn ? [...btn.childNodes] : [];
        if (btn) {
            btn.textContent = provider.isCustom ? t('settings.fetching') : '…';
            btn.disabled = true;
        }
        if (status) status.textContent = '';
        const result = await discoverProviderModels(provider, {
            fetchModels: async request => (await getAiService()).fetchModels(request),
            isCurrent: candidate => this.isOpen && this.aiConfiguredProviders.includes(candidate),
        });
        if (btn) { btn.replaceChildren(...originalLabel); btn.disabled = false; }
        if (result.status === 'stale') return;
        if (result.status === 'success') {
            const input = btn?.closest('.ai-provider-card')?.querySelector('[data-field="models"]');
            if (input) input.value = result.models.join(', ');
            this._refreshModelSelects();
        }
        const message = result.status === 'success'
            ? t('settings.modelsFetched').replace('{count}', result.models.length)
            : result.status === 'empty' ? t('settings.noModelsReturned') : withHttpStatus(t(result.errorKey), result.httpStatus);
        if (status) {
            status.textContent = message;
            status.dataset.state = result.status;
        } else if (btn) {
            btn.title = message;
        }
    }

    escAttr(str) {
        return (str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    dispose() {
        this.close(true);
        this.fileExclusionsSection.dispose();
        this._destroySettingsSelects();

        // 清理所有事件监听器
        this.cleanupFunctions.forEach(cleanup => {
            if (typeof cleanup === 'function') {
                cleanup();
            }
        });
        this.cleanupFunctions = [];

        // 移除 DOM 元素
        if (this.root && this.root.parentElement) {
            this.root.parentElement.removeChild(this.root);
        }
    }
}
