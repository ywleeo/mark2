import { addClickHandler } from '../utils/PointerHelper.js';
import { COMMAND_IDS } from '../core/commands/commandIds.js';
import { isWindows, isMac } from '../utils/platform.js';
import { t } from '../i18n/index.js';
import { fileMenuIcons } from '../icons/uiIcons.js';

export class FileTreeContextMenu {
    constructor(options = {}) {
        const {
            container,
            executeCommand,
            onRename,
            onMove,
            onReveal,
            onDelete,
            onCreateFile,
            onCreateFolder,
            getTargetPath,
        } = options;

        this.container = container;
        this.executeCommand = executeCommand;
        this.onRename = onRename;
        this.onMove = onMove;
        this.onReveal = onReveal;
        this.onDelete = onDelete;
        this.onCreateFile = onCreateFile;
        this.onCreateFolder = onCreateFolder;
        this.getTargetPath = getTargetPath;

        this.element = null;
        this.targetItem = null;
        this.targetPath = null;
        this.targetType = null; // 'file' | 'folder'

        this._onContextMenu = null;
        this._onGlobalClose = null;
        this._onKeydown = null;
        this._onScroll = null;
        this._cleanupMenuClick = null;

        this.init();
    }

    init() {
        const menu = document.createElement('div');
        menu.className = 'file-tree-context-menu hidden';
        menu.innerHTML = this.renderMenuContent();

        this.element = menu;
        document.body.appendChild(menu);

        this.bindEvents(menu);
    }

    /** 菜单结构可由文档导航等专用视图覆盖，统一复用定位、图标和事件生命周期。 */
    renderMenuContent() {
        const revealLabel = this.getRevealMenuLabel();
        return `
            <div class="file-tree-context-menu__group">
                ${this.renderMenuItem('open-secondary', t('contextMenu.openInSecondary'), this.getMenuIcon('open-secondary'), 'file-only')}
            </div>
            <div class="file-tree-context-menu__separator" aria-hidden="true"></div>
            <div class="file-tree-context-menu__group">
                ${this.renderMenuItem('create-file', t('contextMenu.newFile'), this.getMenuIcon('create-file'), 'folder-only')}
                ${this.renderMenuItem('create-folder', t('contextMenu.newFolder'), this.getMenuIcon('create-folder'), 'folder-only')}
            </div>
            <div class="file-tree-context-menu__separator" aria-hidden="true"></div>
            <div class="file-tree-context-menu__group">
                ${this.renderMenuItem('rename', t('contextMenu.rename'), this.getMenuIcon('rename'))}
                ${this.renderMenuItem('move', t('contextMenu.moveTo'), this.getMenuIcon('move'))}
                ${this.renderMenuItem('copy-path', t('contextMenu.copyPath'), this.getMenuIcon('copy-path'))}
                ${this.renderMenuItem('reveal', revealLabel, this.getMenuIcon('reveal'))}
            </div>
            <div class="file-tree-context-menu__separator" aria-hidden="true"></div>
            <div class="file-tree-context-menu__group">
                ${this.renderMenuItem('delete', t('contextMenu.delete'), this.getMenuIcon('delete'), 'danger')}
            </div>
        `;
    }

    /** 绑定菜单与宿主事件；dispose 对称释放所有监听。 */
    bindEvents(menu) {
        this._onContextMenu = (event) => this.handleContextMenu(event);
        this._onGlobalClose = (event) => {
            if (this.element && event?.target instanceof Node && this.element.contains(event.target)) {
                return;
            }
            this.hideMenu();
        };
        this._onKeydown = (event) => {
            if (event.key === 'Escape') {
                this.hideMenu();
            }
        };
        this._onScroll = () => this.hideMenu();

        this.container?.addEventListener('contextmenu', this._onContextMenu);
        this._cleanupOutsideClick = addClickHandler(window, this._onGlobalClose, { capture: true });
        window.addEventListener('blur', this._onGlobalClose);
        window.addEventListener('resize', this._onGlobalClose);
        window.addEventListener('keydown', this._onKeydown, true);
        window.addEventListener('scroll', this._onScroll, true);

        // 使用 PointerHelper 处理菜单点击，避免触控板轻点导致的点击失效或重复触发
        this._cleanupMenuClick = addClickHandler(menu, (event) => {
            const action = event.target?.closest?.('[data-action]')?.dataset?.action || '';
            if (!action) return;
            this.handleAction(action);
        }, {
            shouldHandle: (event) => Boolean(event.target?.closest?.('[data-action]')),
            preventDefault: true,
        });
    }

    /**
     * 渲染菜单项 HTML。
     */
    renderMenuItem(action, label, icon, extraClasses = '') {
        const className = ['file-tree-context-menu__item', extraClasses].filter(Boolean).join(' ');
        return `
            <button type="button" class="${className}" data-action="${action}">
                <span class="file-tree-context-menu__item-icon" aria-hidden="true">${icon}</span>
                <span class="file-tree-context-menu__item-label">${label}</span>
            </button>
        `;
    }

    /**
     * 返回菜单项线条图标。
     */
    getMenuIcon(action) {
        const iconOptions = {
            className: 'file-tree-context-menu__icon-font',
        };
        const icons = {
            'create-file': fileMenuIcons.createFile(iconOptions),
            'create-folder': fileMenuIcons.createFolder(iconOptions),
            rename: fileMenuIcons.rename(iconOptions),
            move: fileMenuIcons.move(iconOptions),
            'copy-path': fileMenuIcons.copy(iconOptions),
            reveal: fileMenuIcons.reveal(iconOptions),
            delete: fileMenuIcons.delete(iconOptions),
            'open-secondary': `
                <svg class="file-tree-context-menu__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect x="3" y="5" width="18" height="14" rx="2"/>
                    <path d="M12 5v14"/>
                </svg>
            `,
        };

        return icons[action] || '';
    }

    /**
     * 返回当前平台对应的“在文件管理器中显示”菜单文案。
     */
    getRevealMenuLabel() {
        if (isWindows) return t('contextMenu.showInExplorer');
        if (isMac) return t('contextMenu.findInFinder');
        return t('contextMenu.revealInFileManager');
    }

    handleContextMenu(event) {
        if (!this.container) {
            return;
        }

        const fileItem = event.target.closest?.('.tree-file');
        const folderHeader = event.target.closest?.('.tree-folder-header');
        const openFileItem = event.target.closest?.('.open-file-item');

        let targetElement = null;
        let targetType = null;

        if (fileItem && this.container.contains(fileItem)) {
            targetElement = fileItem;
            targetType = 'file';
        } else if (folderHeader) {
            const folderItem = folderHeader.closest?.('.tree-folder');
            if (folderItem && this.container.contains(folderItem)) {
                targetElement = folderItem;
                targetType = 'folder';
            }
        } else if (openFileItem && this.container.contains(openFileItem)) {
            targetElement = openFileItem;
            targetType = 'file';
        }

        if (!targetElement) {
            this.hideMenu();
            return;
        }

        event.preventDefault();
        event.stopPropagation();

        const path = this.getTargetPath?.(targetElement);
        if (!path) {
            this.hideMenu();
            return;
        }

        this.targetPath = path;
        this.targetType = targetType;
        this.markTarget(targetElement);
        this.showMenu(event.clientX, event.clientY);
    }

    markTarget(item) {
        if (this.targetItem && this.targetItem !== item) {
            this.targetItem.classList.remove('context-menu-target');
        }
        this.targetItem = item;
        this.targetItem.classList.add('context-menu-target');
    }

    clearTarget() {
        if (this.targetItem) {
            this.targetItem.classList.remove('context-menu-target');
        }
        this.targetItem = null;
        this.targetPath = null;
    }

    showMenu(x, y) {
        if (!this.element) return;

        // 根据目标类型显示/隐藏菜单项
        const folderOnlyItems = this.element.querySelectorAll('.folder-only');
        const isFolder = this.targetType === 'folder';
        folderOnlyItems.forEach(item => {
            item.style.display = isFolder ? '' : 'none';
        });
        const fileOnlyItems = this.element.querySelectorAll('.file-only');
        fileOnlyItems.forEach(item => {
            item.style.display = isFolder ? 'none' : '';
        });
        // 副栏只承载可落盘的对比文件，临时文档需先在主栏完成保存。
        const openSecondaryItem = this.element.querySelector('[data-action="open-secondary"]');
        if (openSecondaryItem && !isFolder) {
            openSecondaryItem.style.display = this.targetPath?.startsWith('untitled://') ? 'none' : '';
        }

        // 根目录（用户加进工作区的顶层文件夹）不允许删除，避免误把整个工作区扔回收站
        const isRootFolder = isFolder && this.targetItem?.dataset?.isRoot === 'true';
        const deleteItem = this.element.querySelector('[data-action="delete"]');
        if (deleteItem) {
            deleteItem.style.display = isRootFolder ? 'none' : '';
        }

        this.syncSeparators();

        this.element.classList.remove('hidden');

        const rect = this.element.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const offset = 4;

        let left = x + offset;
        let top = y + offset;

        if (left + rect.width > viewportWidth) {
            left = Math.max(offset, viewportWidth - rect.width - offset);
        }
        if (top + rect.height > viewportHeight) {
            top = Math.max(offset, viewportHeight - rect.height - offset);
        }

        this.element.style.left = `${left}px`;
        this.element.style.top = `${top}px`;
    }

    /**
     * 根据当前可见菜单项同步分隔线显示，避免出现空分组。
     */
    syncSeparators() {
        if (!this.element) return;

        const groups = Array.from(this.element.querySelectorAll('.file-tree-context-menu__group'));
        groups.forEach((group) => {
            const hasVisibleItems = Array.from(group.querySelectorAll('.file-tree-context-menu__item'))
                .some((item) => item.style.display !== 'none');
            group.style.display = hasVisibleItems ? '' : 'none';
        });

        const separators = Array.from(this.element.querySelectorAll('.file-tree-context-menu__separator'));
        separators.forEach((separator, index) => {
            const prevGroup = groups[index];
            const nextGroup = groups[index + 1];
            const prevVisible = prevGroup && prevGroup.style.display !== 'none';
            const nextVisible = nextGroup && nextGroup.style.display !== 'none';
            separator.style.display = prevVisible && nextVisible ? '' : 'none';
        });
    }

    hideMenu() {
        if (this.element) {
            this.element.classList.add('hidden');
        }
        this.clearTarget();
    }

    async handleAction(action) {
        const targetPath = this.targetPath;
        const targetType = this.targetType || 'file';
        this.hideMenu();

        const meta = { targetType };
        const payload = { path: targetPath, targetType };
        const commandId = this.resolveCommandId(action);

        if (commandId && typeof this.executeCommand === 'function') {
            if (action === 'rename') {
                setTimeout(() => {
                    void this.executeCommand(commandId, payload, {
                        source: 'file-tree-context-menu',
                        action,
                    });
                }, 0);
                return;
            }

            await this.executeCommand(commandId, payload, {
                source: 'file-tree-context-menu',
                action,
            });
            return;
        }

        switch (action) {
            case 'create-file':
                await this.onCreateFile?.(targetPath, meta);
                break;
            case 'create-folder':
                await this.onCreateFolder?.(targetPath, meta);
                break;
            case 'rename':
                // 延迟到下一轮事件循环再触发重命名，避免与当前点击/焦点变更产生竞争，导致编辑框瞬间消失
                setTimeout(() => {
                    this.onRename?.(targetPath, meta);
                }, 0);
                break;
            case 'move':
                await this.onMove?.(targetPath, meta);
                break;
            case 'copy-path':
                if (targetPath) {
                    await navigator.clipboard.writeText(targetPath);
                }
                break;
            case 'reveal':
                await this.onReveal?.(targetPath, meta);
                break;
            case 'delete':
                await this.onDelete?.(targetPath, meta);
                break;
            default:
                break;
        }
    }

    /**
     * 将上下文菜单动作映射到统一命令 ID。
     * @param {string} action - 上下文菜单动作
     * @returns {string|null}
     */
    resolveCommandId(action) {
        const commandMap = {
            'create-file': COMMAND_IDS.WORKSPACE_CREATE_FILE,
            'create-folder': COMMAND_IDS.WORKSPACE_CREATE_FOLDER,
            rename: COMMAND_IDS.WORKSPACE_RENAME_ENTRY,
            move: COMMAND_IDS.WORKSPACE_MOVE_ENTRY,
            'copy-path': COMMAND_IDS.WORKSPACE_COPY_PATH,
            reveal: COMMAND_IDS.WORKSPACE_REVEAL_IN_FINDER,
            delete: COMMAND_IDS.WORKSPACE_DELETE_ENTRY,
            'open-secondary': COMMAND_IDS.VIEW_OPEN_IN_SECONDARY,
        };

        return commandMap[action] || null;
    }

    dispose() {
        this.container?.removeEventListener('contextmenu', this._onContextMenu);
        this._cleanupOutsideClick?.();
        this._cleanupOutsideClick = null;
        window.removeEventListener('blur', this._onGlobalClose);
        window.removeEventListener('resize', this._onGlobalClose);
        window.removeEventListener('keydown', this._onKeydown, true);
        window.removeEventListener('scroll', this._onScroll, true);

        if (typeof this._cleanupMenuClick === 'function') {
            this._cleanupMenuClick();
            this._cleanupMenuClick = null;
        }

        if (this.element?.parentElement) {
            this.element.parentElement.removeChild(this.element);
        }
        this.element = null;
        this.targetItem = null;
        this.targetPath = null;
    }
}
