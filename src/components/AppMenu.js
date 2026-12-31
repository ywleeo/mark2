import { actionIcon } from '../icons/uiIcons.js';
/**
 * 应用菜单组件 - Windows 标题栏下拉菜单
 * 使用 CSS hover 实现子菜单展开
 */
import { COMMAND_IDS } from '../core/commands/commandIds.js';
import { APP_DEFAULT_KEYBINDINGS } from '../app/commandSetup.js';
import { loadCustomKeybindings } from '../utils/keybindingsStorage.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { t } from '../i18n/index.js';
import { subscribeWritingModeState } from '../modules/writing-modes/writingModeState.js';

// command ID → menu item ID 映射（与 Rust menu.rs 保持一致）
const COMMAND_TO_MENU_IDS = {
    'app.open': 'open-file',
    'app.openFile': 'open-file',
    'app.settings': 'settings',
    'feature.vault.toggle': 'vault-open',
    'export.currentView.image': 'export-image',
    'export.currentView.pdf': 'export-pdf',
    'view.toggleSidebar': 'toggle-sidebar',
    'view.toggleFocusMode': 'toggle-focus-mode',
    'view.toggleTypewriterMode': 'toggle-typewriter-mode',
    'workspace.search': 'workspace-search',
    'toolbar.toggleMarkdown': 'toggle-markdown-toolbar',
    'document.newFile': 'file-new',
    'document.delete': 'file-delete',
    'editor.undo': 'undo',
    'editor.redo': 'redo',
    'view.toggleSourceMode': 'toggle-markdown-code-mode',
    'app.quit': 'app-quit',
    'app.checkUpdate': 'check-update',
};

const KEYBINDINGS_UPDATED_EVENT = 'mark2:keybindings-updated';

// 将 Mod 转换为 Ctrl（Windows 显示）
function formatShortcut(shortcut) {
    if (!shortcut) return '';
    return shortcut
        .split('+')
        .map(token => {
            const k = token.trim().toLowerCase();
            if (k === 'mod') return 'Ctrl';
            if (k === 'shift') return 'Shift';
            if (k === 'alt') return 'Alt';
            if (k === 'delete') return 'Del';
            if (k === 'backspace') return 'Backspace';
            if (k === 'space') return 'Space';
            if (k === 'escape') return 'Esc';
            return token.trim().charAt(0).toUpperCase() + token.trim().slice(1);
        })
        .join('+');
}

export class AppMenu {
    constructor(options = {}) {
        this.executeCommand = options.executeCommand;
        this.element = null;
        this.cleanupFunctions = [];

        this.menuItems = this.buildMenuItems();
        this.customBindings = this._loadCustomBindings();
        this.init();
    }

    _loadCustomBindings() {
        return loadCustomKeybindings();
    }

    updateShortcuts() {
        this.customBindings = this._loadCustomBindings();
        const items = this.element.querySelectorAll('[data-menu-id]');
        for (const item of items) {
            const menuId = item.dataset.menuId;
            const entry = Object.entries(COMMAND_TO_MENU_IDS).find(([_, id]) => id === menuId);
            if (!entry) continue;
            const commandId = entry[0];

            const customShortcut = this.customBindings[commandId];
            const defaultEntry = APP_DEFAULT_KEYBINDINGS.find(([id]) => id === commandId);
            const defaultShortcut = defaultEntry ? formatShortcut(defaultEntry[1]) : '';
            const displayShortcut = customShortcut ? formatShortcut(customShortcut) : defaultShortcut;

            const shortcutEl = item.querySelector('.app-menu__shortcut');
            if (shortcutEl) {
                shortcutEl.textContent = displayShortcut;
            }
        }
    }

    buildMenuItems() {
        return [
            {
                id: 'file',
                label: t('menu.file'),
                submenu: [
                    { id: 'new', label: t('menu.newFile'), shortcut: 'Ctrl+N', command: COMMAND_IDS.DOCUMENT_NEW_FILE, menuId: 'file-new' },
                    { id: 'open-file', label: t('menu.openFile'), shortcut: 'Ctrl+O', command: COMMAND_IDS.APP_OPEN_FILE, menuId: 'open-file' },
                    { id: 'open-folder', label: t('menu.openFolder'), command: COMMAND_IDS.APP_OPEN_FOLDER },
                    { id: 'sep1', separator: true },
                    { id: 'save', label: t('menu.save'), shortcut: 'Ctrl+S', command: COMMAND_IDS.DOCUMENT_SAVE },
                    { id: 'save-as', label: t('menu.saveAs'), shortcut: 'Ctrl+Shift+S', command: COMMAND_IDS.DOCUMENT_SAVE_AS },
                    { id: 'version-history', label: t('menu.versionHistory'), command: COMMAND_IDS.DOCUMENT_VERSION_HISTORY, menuId: 'version-history' },
                    { id: 'sep2', separator: true },
                    { id: 'export-image', label: t('menu.exportImage'), command: COMMAND_IDS.EXPORT_IMAGE, menuId: 'export-image' },
                    { id: 'export-image-mobile', label: t('menu.exportImageMobile'), command: COMMAND_IDS.EXPORT_IMAGE_MOBILE, menuId: 'export-image-mobile' },
                    { id: 'export-pdf', label: t('menu.exportPdf'), command: COMMAND_IDS.EXPORT_PDF, menuId: 'export-pdf' },
                    { id: 'sep3', separator: true },
                    { id: 'rename', label: t('menu.rename'), shortcut: 'F2', command: COMMAND_IDS.DOCUMENT_RENAME },
                    { id: 'move', label: t('menu.moveTo'), command: COMMAND_IDS.DOCUMENT_MOVE },
                    { id: 'delete', label: t('menu.delete'), shortcut: 'Del', command: COMMAND_IDS.DOCUMENT_DELETE, menuId: 'file-delete', danger: true },
                ]
            },
            {
                id: 'edit',
                label: t('menu.edit'),
                submenu: [
                    { id: 'undo', label: t('menu.undo'), shortcut: 'Ctrl+Z', command: COMMAND_IDS.EDITOR_UNDO, menuId: 'undo' },
                    { id: 'redo', label: t('menu.redo'), shortcut: 'Ctrl+Shift+Z', command: COMMAND_IDS.EDITOR_REDO, menuId: 'redo' },
                    { id: 'sep1', separator: true },
                    { id: 'cut', label: t('menu.cut'), shortcut: 'Ctrl+X', command: COMMAND_IDS.EDITOR_CUT },
                    { id: 'copy', label: t('menu.copy'), shortcut: 'Ctrl+C', command: COMMAND_IDS.EDITOR_COPY },
                    { id: 'paste', label: t('menu.paste'), shortcut: 'Ctrl+V', command: COMMAND_IDS.EDITOR_PASTE },
                    { id: 'select-all', label: t('menu.selectAll'), shortcut: 'Ctrl+A', command: COMMAND_IDS.EDITOR_SELECT_ALL },
                    { id: 'sep2', separator: true },
                    { id: 'workspace-search', label: t('menu.workspaceSearch'), shortcut: 'Ctrl+Shift+F', command: COMMAND_IDS.WORKSPACE_SEARCH, menuId: 'workspace-search' },
                ]
            },
            {
                id: 'view',
                label: t('menu.view'),
                submenu: [
                    { id: 'toggle-sidebar', label: t('menu.toggleSidebar'), shortcut: 'Ctrl+\\', command: COMMAND_IDS.VIEW_TOGGLE_SIDEBAR, menuId: 'toggle-sidebar' },
                    { id: 'toggle-status-bar', label: t('menu.toggleStatusBar'), command: COMMAND_IDS.VIEW_TOGGLE_STATUS_BAR },
                    { id: 'toggle-toolbar', label: t('menu.toggleToolbar'), command: COMMAND_IDS.TOOLBAR_TOGGLE_MARKDOWN, menuId: 'toggle-markdown-toolbar' },
                    { id: 'sep1', separator: true },
                    { id: 'toggle-focus-mode', label: t('menu.focusMode'), command: COMMAND_IDS.VIEW_TOGGLE_FOCUS_MODE, menuId: 'toggle-focus-mode', checkable: true, writingMode: 'focusMode' },
                    { id: 'toggle-typewriter-mode', label: t('menu.typewriterMode'), command: COMMAND_IDS.VIEW_TOGGLE_TYPEWRITER_MODE, menuId: 'toggle-typewriter-mode', checkable: true, writingMode: 'typewriterMode' },
                    { id: 'sep2', separator: true },
                    { id: 'toggle-theme', label: t('menu.toggleTheme'), command: COMMAND_IDS.THEME_TOGGLE },
                ]
            },
            { id: 'settings', label: t('menu.settings'), shortcut: 'Ctrl+,', command: COMMAND_IDS.APP_SETTINGS, menuId: 'settings' },
            { id: 'vault', label: t('menu.vault'), shortcut: 'Ctrl+Shift+K', command: COMMAND_IDS.FEATURE_VAULT_TOGGLE, menuId: 'vault-open' },
            {
                id: 'help',
                label: t('menu.help'),
                submenu: [
                    { id: 'check-update', label: t('menu.checkUpdate'), command: COMMAND_IDS.APP_CHECK_UPDATE, menuId: 'check-update' },
                    { id: 'about', label: t('menu.about'), command: COMMAND_IDS.APP_ABOUT },
                ]
            }
        ];
    }

    init() {
        this.element = document.createElement('div');
        this.element.className = 'app-menu hidden';
        document.body.appendChild(this.element);

        this._render();
        this._setupEventListeners();

        // 监听快捷键更新事件（同标签页用自定义事件，跨标签页用 storage 事件）
        this._onKeybindingsUpdated = () => {
            this.updateShortcuts();
        };
        window.addEventListener(KEYBINDINGS_UPDATED_EVENT, this._onKeybindingsUpdated);
        this._onStorage = (e) => {
            if (e.key === 'mark2:keybindings') {
                this.updateShortcuts();
            }
        };
        window.addEventListener('storage', this._onStorage);

        // 初始化完成后立即应用自定义快捷键（首次渲染用的是硬编码默认值）
        this.updateShortcuts();
        this.cleanupFunctions.push(subscribeWritingModeState(state => this._updateWritingModeChecks(state)));
    }

    _renderMenuItem(item) {
        if (item.separator) {
            return '<div class="app-menu__separator"></div>';
        }

        const hasSubmenu = item.submenu && item.submenu.length > 0;
        const dangerClass = item.danger ? 'danger' : '';
        const arrow = hasSubmenu ? `<span class="app-menu__arrow">${actionIcon('right', { size: 14 })}</span>` : '';
        const shortcut = item.shortcut ? `<span class="app-menu__shortcut">${item.shortcut}</span>` : '';
        const check = item.checkable
            ? '<span class="app-menu__check" aria-hidden="true"></span>'
            : '';

        let submenuHtml = '';
        if (hasSubmenu) {
            submenuHtml = '<div class="app-menu__submenu">';
            for (const subItem of item.submenu) {
                submenuHtml += this._renderMenuItem(subItem);
            }
            submenuHtml += '</div>';
        }

        return `
            <div class="app-menu__item ${dangerClass} ${hasSubmenu ? 'has-submenu' : ''}" data-command="${item.command || ''}" data-menu-id="${item.menuId || ''}" data-writing-mode="${item.writingMode || ''}">
                <span class="app-menu__glyph">${actionIcon(item.id)}</span>
                ${check}
                <span class="app-menu__label">${item.label}</span>
                ${shortcut}
                ${arrow}
                ${submenuHtml}
            </div>
        `;
    }

    /**
     * 将共享写作模式状态反映到 Windows 自定义菜单的勾选标记。
     * @param {{focusMode:boolean,typewriterMode:boolean}} state - 写作模式状态。
     */
    _updateWritingModeChecks(state) {
        if (!this.element) return;
        const modeItems = this.element.querySelectorAll('[data-writing-mode]');
        modeItems.forEach(item => {
            const mode = item.dataset.writingMode;
            if (!mode) return;
            const checked = state?.[mode] === true;
            item.classList.toggle('is-checked', checked);
            item.setAttribute('aria-checked', checked ? 'true' : 'false');
            const check = item.querySelector('.app-menu__check');
            if (check) check.innerHTML = checked ? actionIcon('check') : '';
        });
    }

    _render() {
        let html = '<div class="app-menu__content">';
        for (const item of this.menuItems) {
            html += this._renderMenuItem(item);
        }
        html += '</div>';
        this.element.innerHTML = html;
    }

    _setupEventListeners() {
        const menuBtn = document.getElementById('titlebar-menu');
        if (menuBtn) {
            this.cleanupFunctions.push(addClickHandler(menuBtn, (e) => {
                e.stopPropagation();
                const isHidden = this.element.classList.toggle('hidden');
                if (!isHidden) {
                    const btnRect = menuBtn.getBoundingClientRect();
                    this.element.style.top = `${btnRect.bottom}px`;
                    this.element.style.left = `${btnRect.left}px`;
                }
            }));
        }

        const logo = document.getElementById('titlebar-logo');
        if (logo && this.executeCommand) {
            this.cleanupFunctions.push(addClickHandler(logo, (e) => {
                e.stopPropagation();
                try {
                    this.executeCommand(COMMAND_IDS.APP_ABOUT, {}, { source: 'titlebar-logo' });
                } catch (err) {
                    console.warn('点击 logo 打开关于失败:', err);
                }
            }));
        }

        // 点击菜单项执行命令
        this.cleanupFunctions.push(addClickHandler(this.element, (e) => {
            const item = e.target.closest('.app-menu__item');
            if (!item || item.querySelector('.app-menu__submenu')) return;

            const command = item.dataset.command;
            if (command && this.executeCommand) {
                try {
                    this.executeCommand(command, {}, { source: 'menu' });
                } catch (err) {
                    console.warn('菜单命令执行失败:', command, err);
                }
            }
            this.element.classList.add('hidden');
        }, {
            shouldHandle: (e) => Boolean(e.target.closest('.app-menu__item')),
        }));

        // 点击外部关闭
        this._onGlobalClose = (e) => {
            if (!this.element.classList.contains('hidden') &&
                !this.element.contains(e.target) &&
                !e.target.closest('#titlebar-menu')) {
                this.element.classList.add('hidden');
            }
        };
        this.cleanupFunctions.push(addClickHandler(document, this._onGlobalClose, { capture: true }));

        // ESC 关闭
        this._onKeydown = (e) => {
            if (e.key === 'Escape' && !this.element.classList.contains('hidden')) {
                this.element.classList.add('hidden');
            }
        };
        document.addEventListener('keydown', this._onKeydown, true);
    }

    destroy() {
        for (const cleanup of this.cleanupFunctions) {
            if (typeof cleanup === 'function') cleanup();
        }
        this.cleanupFunctions.length = 0;

        document.removeEventListener('keydown', this._onKeydown, true);
        window.removeEventListener(KEYBINDINGS_UPDATED_EVENT, this._onKeybindingsUpdated);
        window.removeEventListener('storage', this._onStorage);

        this.element?.remove();
        this.element = null;
    }
}
