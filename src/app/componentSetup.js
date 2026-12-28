/**
 * UI 组件设置
 * 负责初始化状态栏、文件树、标签管理器等组件
 */

import { requireElementById, requireElementWithin } from './domHelpers.js';
import { createStatusBarController } from '../modules/statusBarController.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { ZOOM_STEP } from './viewController.js';
import { t } from '../i18n/index.js';
import { paperTitleLabel } from './readingLayout.js';

/**
 * 初始化状态栏控制器
 * @param {Object} params - 参数对象
 * @returns {Object} 状态栏控制器实例
 */
export function setupStatusBar({
    appState,
    appServices,
    editorRegistry,
    normalizeFsPath,
    handleZoomControl,
    updateZoomDisplayForActiveView,
    onAiDocumentTask,
    getCurrentFile = () => appState.getCurrentFile(),
}) {
    const statusBarElement = requireElementById('statusBar', '未找到状态栏元素 statusBar');
    const statusBarFilePathElement = requireElementById('statusBarPath', '状态栏缺少文件路径区域');
    const statusBarProgressElement = requireElementById('statusBarProgress', '状态栏缺少进度区域');
    const statusBarProgressTextElement = requireElementById('statusBarProgressText', '状态栏缺少进度文本区域');
    const statusBarWordCountElement = requireElementById('statusBarWordCount', '状态栏缺少字数区域');
    const statusBarLastModifiedElement = requireElementById('statusBarLastModified', '状态栏缺少更新日期区域');
    const statusBarZoomElement = requireElementById('statusBarZoom', '状态栏缺少缩放控件');
    const statusBarZoomValueElement = requireElementById('statusBarZoomValue', '状态栏缺少缩放显示');
    const statusBarZoomOutButton = requireElementWithin(statusBarZoomElement, '[data-zoom="out"]', '状态栏缺少缩小按钮');
    const statusBarZoomInButton = requireElementWithin(statusBarZoomElement, '[data-zoom="in"]', '状态栏缺少放大按钮');
    const statusBarPageInfoElement = requireElementById('statusBarPageInfo', '状态栏缺少页码区域');

    const statusBarController = createStatusBarController({
        statusBarElement,
        statusBarFilePathElement,
        statusBarWordCountElement,
        statusBarLastModifiedElement,
        statusBarProgressElement,
        statusBarProgressTextElement,
        statusBarZoomElement,
        statusBarZoomValueElement,
        statusBarZoomInButton,
        statusBarZoomOutButton,
        statusBarPageInfoElement,
        normalizeFsPath,
        fileService: appServices.file,
        onVisibilityChange: () => {
            window.requestAnimationFrame(() => {
                const codeEditor = editorRegistry.getCodeEditor();
                codeEditor?.requestLayout?.();
            });
        },
    });

    appState.setStatusBarController(statusBarController);
    statusBarController.updateStatusBar();
    statusBarController.setupStatusBarPathInteraction({
        getCurrentFile,
    });
    statusBarController.setupZoomControls({
        onZoomIn: () => handleZoomControl(ZOOM_STEP),
        onZoomOut: () => handleZoomControl(-ZOOM_STEP),
    });
    updateZoomDisplayForActiveView();
    statusBarController.setPageInfo('');

    // 目录按钮
    const tocBtn = document.getElementById('statusBarToc');
    if (tocBtn) {
        addClickHandler(tocBtn, () => {
            appState.getMarkdownToolbarManager()?.toggleToc?.();
        });
    }

    // AI 当前文档任务入口：与目录/翻译一致，重复点击切换侧栏显隐。
    const aiTaskBtn = document.getElementById('statusBarAiTask');
    if (aiTaskBtn) {
        addClickHandler(aiTaskBtn, () => {
            const currentFile = getCurrentFile();
            if (!currentFile) {
                statusBarController.showProgress(t('aiFileTask.error.noCurrentFile'), { state: 'error' });
                statusBarController.hideProgress({ delay: 1800 });
                return;
            }
            onAiDocumentTask?.(currentFile);
        });
    }

    return statusBarController;
}

/**
 * 初始化文件树
 * @param {Object} params - 参数对象
 * @returns {Object} 文件树实例
 */
export function setupFileTree({
    FileTreeCtor,
    appState,
    documentManager = null,
    executeCommand,
    beforeFileSelect,
    handleFileSelect,
    handleOpenFilesChange,
    handleSidebarStateChange,
    applyPathChange,
    handleTabClose,
    normalizeFsPath,
    documentSessions,
    onOpenFile,
    onOpenFolder,
}) {
    const fileTreeElement = document.getElementById('fileTree');
    const fileTree = new FileTreeCtor(fileTreeElement, handleFileSelect, {
        beforeFileSelect,
        executeCommand,
        onFolderChange: (...args) => appState.getFileWatcherController()?.handleFolderWatcherEvent(...args),
        onFileChange: (...args) => appState.getFileWatcherController()?.handleFileWatcherEvent(...args),
        onOpenFilesChange: handleOpenFilesChange,
        onStateChange: handleSidebarStateChange,
        onPathRenamed: applyPathChange,
        onOpenFileRequest: onOpenFile,
        onOpenFolderRequest: onOpenFolder,
        onCloseFileRequest: (path) => {
            if (!path) {
                return;
            }
            const normalized = normalizeFsPath(path) || path;
            if (!normalized) {
                return;
            }
            // 检查文件是否在打开文件列表中，决定是 file 还是 shared tab
            const isInOpenList = fileTree?.isInOpenList?.(normalized);
            return handleTabClose({
                id: isInOpenList ? normalized : 'shared-preview',
                type: isInOpenList ? 'file' : 'shared',
                path: normalized,
            });
        },
        documentSessions,
    });

    if (documentManager && typeof fileTree.bindDocumentManager === 'function') {
        fileTree.bindDocumentManager(documentManager);
    }

    appState.setFileTree(fileTree);
    return fileTree;
}

/**
 * 初始化标签管理器
 * @param {Object} params - 参数对象
 * @returns {Object} 标签管理器实例
 */
export function setupTabManager({
    TabManagerCtor,
    appState,
    documentManager = null,
    beforeTabSelect,
    handleTabSelect,
    handleTabClose,
    handleTabRenameConfirm,
    handleTabRenameCancel,
    handleCreateUntitled,
}) {
    const tabBarElement = document.getElementById('tabBar');
    const tabManager = new TabManagerCtor(tabBarElement, {
        beforeTabSelect,
        onTabSelect: handleTabSelect,
        onTabClose: handleTabClose,
        onRenameConfirm: handleTabRenameConfirm,
        onRenameCancel: handleTabRenameCancel,
        onCreateUntitled: handleCreateUntitled,
        onTabsRendered(tabs) {
            const button = document.getElementById('paperTitle');
            const tab = tabs.length === 1 ? tabs[0] : null;
            button.hidden = !tab;
            const name = paperTitleLabel(tab, t('settings.untitled'));
            button.querySelector('span').textContent = name;
            button.classList.toggle('is-dirty', Boolean(tab?.dirty));
            button.classList.toggle('is-syncing', Boolean(tab?.syncing));
            button.title = [name, tab?.dirty && t('documentLibrary.unsaved'), t('statusBar.toc')]
                .filter(Boolean).join(' · ');
            button.setAttribute('aria-label', button.title);
        },
    });

    if (documentManager && typeof tabManager.bindDocumentManager === 'function') {
        tabManager.bindDocumentManager(documentManager);
    }

    appState.setTabManager(tabManager);
    return tabManager;
}
