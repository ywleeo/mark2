import { mountDialog } from '../components/dialogSurface.js';
import { actionIcon } from '../icons/uiIcons.js';
/**
 * 窗口生命周期控制器
 * 管理窗口标题、对话框、字体加载、清理和文件打开事件
 */

import { getCurrentWindow } from '@tauri-apps/api/window';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { listFonts } from '../api/filesystem.js';
import { DISTRIBUTION } from '../config/distribution.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { loadCoreModules } from './coreModules.js';
import { t } from '../i18n/index.js';

export function createWindowLifecycle({
    appState,
    editorRegistry,
    documentRegistry,
    untitledFileManager,
    getViewManager,
    getHandleSettingsSubmit,
    getPersistWorkspaceState,
    getOpenPathsFromSelection,
    recoveryService,
}) {
    let SettingsDialogCtor = null;
    let closeInProgress = false;
    let openedFilesDrain = Promise.resolve();

    function setSettingsDialogCtor(ctor) {
        SettingsDialogCtor = ctor;
    }

    // ========== 窗口标题 ==========

    async function updateWindowTitle() {
        try {
            const win = getCurrentWindow();
            const currentFile = appState.getCurrentFile();
            const activeViewMode = appState.getActiveViewMode();
            const statusBarController = appState.getStatusBarController();
            const editor = editorRegistry.getMarkdownEditor();
            const codeEditor = editorRegistry.getCodeEditor();
            const hasUnsavedChanges = appState.getHasUnsavedChanges();

            let wordCount = null;
            let lineCount = null;
            let lastModified = '';

            if (currentFile && activeViewMode !== 'markdown') {
                const viewMode = getViewManager?.()?.resolveViewMode?.(currentFile);

                if (viewMode === 'markdown') {
                    wordCount = statusBarController
                        ? statusBarController.calculateWordCount({ activeViewMode, editor, codeEditor })
                        : { words: 0, characters: 0 };
                } else if (viewMode === 'code') {
                    lineCount = statusBarController
                        ? statusBarController.calculateLineCount({ activeViewMode, editor, codeEditor })
                        : { total: 0, nonEmpty: 0 };
                }

                lastModified = statusBarController
                    ? (await statusBarController.getLastModifiedTime(currentFile)) ?? ''
                    : '';
            }

            statusBarController?.updateStatusBar({
                filePath: currentFile,
                wordCount,
                lineCount,
                lastModified,
                isDirty: hasUnsavedChanges,
            });

            await win.setTitle('Mark2');
        } catch (error) {
            console.error('更新窗口标题失败:', error);
        }
    }

    // ========== 字体加载 ==========

    async function loadAvailableFonts() {
        try {
            const fonts = await listFonts();
            if (!Array.isArray(fonts)) return;

            const normalized = Array.from(
                new Set(
                    fonts
                        .map(name => (typeof name === 'string' ? name.trim() : ''))
                        .filter(Boolean)
                )
            ).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'accent' }));

            appState.setAvailableFontFamilies(normalized);
            const settingsDialog = appState.getSettingsDialog();
            if (settingsDialog) {
                settingsDialog.setAvailableFonts(normalized);
                settingsDialog.syncFontSelection(appState.getEditorSettings().fontFamily);
            }
        } catch (error) {
            console.warn('加载系统字体列表失败', error);
        }
    }

    // ========== 对话框 ==========

    async function openSettingsDialog(tab = 'general') {
        if (!SettingsDialogCtor) {
            const coreModules = await loadCoreModules();
            SettingsDialogCtor = coreModules.SettingsDialog;
        }

        let settingsDialog = appState.getSettingsDialog();
        if (!settingsDialog) {
            settingsDialog = new SettingsDialogCtor({
                onSubmit: getHandleSettingsSubmit(),
            });
            appState.setSettingsDialog(settingsDialog);
            const availableFontFamilies = appState.getAvailableFontFamilies();
            if (availableFontFamilies.length > 0) {
                settingsDialog.setAvailableFonts(availableFontFamilies);
            }
        }

        await settingsDialog.open(appState.getEditorSettings(), tab);
    }

    /** 展示当前发行渠道的产品链接和第三方署名。 */
    async function showAboutDialog() {
        const version = await getVersion();
        const websiteUrl = DISTRIBUTION === 'mas' ? 'https://ywleeo.github.io/mark2/' : 'https://mark2app.com';

        const overlay = document.createElement('div');
        overlay.className = 'about-overlay';

        const dialog = document.createElement('div');
        dialog.className = 'about-dialog';
        dialog.innerHTML = `
            <button type="button" class="about-close ui-button ui-icon-button" aria-label="${t('common.close')}">${actionIcon('close')}</button>
            <img class="about-icon" src="/icon.png" alt="Mark2" />
            <div class="about-app-name">Mark2</div>
            <div class="about-version">${t('about.version', { version })}</div>
            <div class="about-description">${t('about.description')}</div>
            <div class="about-links">
                ${DISTRIBUTION === 'github' ? '<a class="about-link" href="https://github.com/ywleeo/mark2">GitHub</a>' : ''}
                <a class="about-link" href="${websiteUrl}">Website</a>
                <button type="button" class="about-link about-link-button about-licenses-link ui-button ui-plain">${t('about.licenses')}</button>
            </div>
            <div class="about-icons">Uicons by <a class="about-icons-link" href="https://www.flaticon.com/uicons">Flaticon</a></div>
            <div class="about-divider"></div>
            <div class="about-copyright">© ${new Date().getFullYear()} Mark2 Contributors</div>
        `;

        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const closeDialog = () => {
            releaseDialog();
            overlay.remove();
        };
        const closeButton = dialog.querySelector('.about-close');
        const releaseDialog = mountDialog(dialog, {
            label: 'Mark2', initialFocus: closeButton, dismiss: closeDialog,
        });
        addClickHandler(closeButton, closeDialog);

        // 点击链接用系统浏览器打开
        dialog.querySelectorAll('a[href]').forEach(link => {
            addClickHandler(link, () => {
                void invoke('open_path_in_browser', { path: link.href }).catch(console.warn);
            }, { preventDefault: true });
        });

        addClickHandler(dialog.querySelector('.about-licenses-link'), async () => {
            closeDialog();
            const { openLicensesDialog } = await import('../components/LicensesDialog.js');
            await openLicensesDialog();
        });

        addClickHandler(overlay, (e) => {
            if (e.target === overlay) closeDialog();
        });
    }

    // ========== 文件打开事件 ==========

    /** 让系统传入的文件和文件夹共用应用内的路径打开流程。 */
    async function handleOpenedFiles(paths) {
        if (!Array.isArray(paths) || paths.length === 0) return;
        const openPathsFromSelection = getOpenPathsFromSelection?.();
        if (typeof openPathsFromSelection !== 'function') {
            console.warn('[windowLifecycle] 路径打开流程未初始化');
            return;
        }
        await openPathsFromSelection(paths, { source: 'system-open' });
    }

    async function setupOpenedFilesListener() {
        /** 顺序领取系统打开队列，避免启动通知与首次读取并发打开同一批文件。 */
        function drainOpenedFilesQueue() {
            openedFilesDrain = openedFilesDrain.then(async () => {
                const paths = await invoke('get_opened_files');
                await handleOpenedFiles(paths);
            }).catch((error) => {
                console.error('[windowLifecycle] 处理系统打开路径失败:', error);
            });
            return openedFilesDrain;
        }

        await listen('files-opened', () => {
            void drainOpenedFilesQueue();
        });

        // 原生层会先将路径放入队列；即使事件早于此监听器，也能在这里领取。
        await drainOpenedFilesQueue();
    }

    // ========== 窗口显示 ==========

    async function showWindow() {
        try {
            const win = getCurrentWindow();
            await win.show();
            await win.setFocus();
        } catch { /* ignore */ }
    }

    // ========== 清理 ==========

    function setupCleanupHandlers() {
        window.addEventListener('beforeunload', cleanupResources);
        setupWindowCloseHandler();
    }

    async function setupWindowCloseHandler() {
        try {
            const currentWindow = getCurrentWindow();
            await currentWindow.onCloseRequested(async (event) => {
                event.preventDefault();
                if (closeInProgress) return;
                closeInProgress = true;
                try {
                    // 先等磁盘文档的恢复点，再同步采集关窗瞬间的临时稿。
                    await recoveryService?.flushAll?.();
                    const tabs = appState.getTabManager()?.getAllTabs() || [];
                    if (tabs.some(tab => tab.path && untitledFileManager.isUntitledPath(tab.path))) {
                        const path = appState.getCurrentFile();
                        const mode = appState.getActiveViewMode();
                        const editor = mode === 'markdown' ? editorRegistry.getMarkdownEditor()
                            : mode === 'code' ? editorRegistry.getCodeEditor() : null;
                        if (path && untitledFileManager.isUntitledPath(path) && editor?.currentFile === path
                            && !editor.isLoading?.()) {
                            const content = mode === 'code' ? editor.getValue() : editor.getMarkdown();
                            untitledFileManager.setContent(path, content);
                            documentRegistry.getDocument?.(path)?.applyEditorChange?.(content, { source: 'window-close' });
                        }
                        getPersistWorkspaceState()({}, { force: true, requireSuccess: true });
                    }
                    await currentWindow.destroy();
                } catch (error) {
                    closeInProgress = false;
                    console.warn('[Recovery] 关闭前保存失败', error);
                    alert('未能保存退出前的文稿，窗口已保留。请先手动保存未保存的文稿，再尝试关闭。');
                }
            });
        } catch (error) {
            console.warn('设置窗口关闭处理器失败:', error);
        }
    }

    function cleanupResources() {
        appState.executeAllCleanups();

        const fileDropController = appState.getFileDropController();
        if (fileDropController) {
            fileDropController.teardown();
            appState.setFileDropController(null);
        }

        const statusBarController = appState.getStatusBarController();
        statusBarController?.teardown?.();
        appState.setStatusBarController(null);

        const fileWatcherController = appState.getFileWatcherController();
        if (fileWatcherController) {
            fileWatcherController.cleanup();
            appState.setFileWatcherController(null);
        }

        documentRegistry.clearAll();

        const fileTree = appState.getFileTree();
        fileTree?.dispose?.();

        editorRegistry.destroyAll();
    }

    return {
        updateWindowTitle,
        loadAvailableFonts,
        openSettingsDialog,
        showAboutDialog,
        handleOpenedFiles,
        setupOpenedFilesListener,
        setupCleanupHandlers,
        cleanupResources,
        setSettingsDialogCtor,
        showWindow,
    };
}
