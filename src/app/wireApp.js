/** 组装应用服务、控制器及其跨模块依赖。 */
import 'katex/dist/katex.min.css';
import { invoke } from '@tauri-apps/api/core';
import { confirm } from '@tauri-apps/plugin-dialog';
import {
    detectLanguageForPath,
    getViewModeForPath,
    isMarkdownFilePath,
    isCsvFilePath,
} from '../utils/fileTypeUtils.js';
import {
    defaultEditorSettings,
    onEditorAppearanceChange,
} from '../utils/editorSettings.js';
import { normalizeFsPath, normalizeSelectedPaths } from '../utils/pathUtils.js';
import { registerDocumentIO } from '../api/document.js';
import { createAppServices } from '../services/appServices.js';
import { createFileService } from '../services/fileService.js';
import { createRecentFilesService } from '../services/recentFilesService.js';
import { createRecoveryService } from '../services/recoveryService.js';
import { MarkdownToolbarManager } from '../components/markdown-toolbar/MarkdownToolbarManager.js';
import { createDocumentRegistry } from '../core/documents/DocumentRegistry.js';
import { createDefaultWorkspaceState, loadWorkspaceState, saveWorkspaceState } from '../utils/workspaceState.js';
import { createWorkspaceController } from '../modules/workspaceController.js';
import { createNavigationController } from '../modules/navigationController.js';
import { CLASSIC_HISTORY, navigationHistory } from '../modules/navigationHistory.js';
import { isDocumentWorkspace } from '../modules/document-library/documentNavigation.js';
import { createFileOperations } from '../modules/fileOperations.js';
import { createFileMenuActions } from '../modules/fileMenuActions.js';
import { createRecentFilesActions } from '../modules/recentFilesActions.js';
import { eventBus } from '../core/EventBus.js';
import { createDocumentIO } from '../core/DocumentIO.js';
import { createDocumentManager } from '../core/documents/DocumentManager.js';
import { createLogger } from '../core/diagnostics/Logger.js';
import { createTraceRecorder } from '../core/diagnostics/TraceRecorder.js';
import { createCommandManager } from '../core/commands/CommandManager.js';
import { COMMAND_IDS } from '../core/commands/commandIds.js';
import { createKeybindingManager } from '../core/commands/KeybindingManager.js';
import { createFeatureManager } from '../core/features/FeatureManager.js';
import { createExportManager } from '../core/export/ExportManager.js';
import { createWorkspaceManager } from '../core/workspace/WorkspaceManager.js';
import { createViewManager } from '../core/views/ViewManager.js';
import { createPaneManager, PANE_IDS } from '../core/layout/PaneManager.js';
import { createEmbedCodeMode } from '../modules/embedCodeMode.js';
import { createDocumentSessionManager } from '../modules/documentSessionManager.js';
import { createRecoveryController } from '../modules/recoveryController.js';
import { untitledFileManager } from '../modules/untitledFileManager.js';
import { createViewController, ZOOM_DEFAULT, ZOOM_STEP } from './viewController.js';
import { createEditorActions } from './editorActions.js';
import { initializeReadingDefaults } from './readingLayout.js';
import { createLayoutControls } from './layoutControls.js';
import { createWorkspaceSyncController, createDocumentSnapshotSyncController } from './syncControllers.js';
import { AppState } from '../state/AppState.js';
import { EditorRegistry } from '../state/EditorRegistry.js';
import { PaneRuntimeRegistry } from '../state/PaneRuntimeRegistry.js';
import { createEditorHistoryController } from './editorHistoryController.js';
import { createToolbarController } from './toolbarController.js';
import { createTabSidebarStateController } from './tabSidebarStateController.js';
import { invalidateMermaidTheme } from '../utils/mermaidRenderer.js';
import { createUntitledController } from './untitledController.js';
import { createWindowLifecycle } from './windowLifecycle.js';
import { createAppBootstrap } from './appBootstrap.js';
import { RendererRegistry } from '../fileRenderers/registry.js';
import { createMarkdownRenderer } from '../fileRenderers/handlers/markdown.js';
import { createCodeRenderer } from '../fileRenderers/handlers/code.js';
import { createImageRenderer } from '../fileRenderers/handlers/image.js';
import { createMediaRenderer } from '../fileRenderers/handlers/media.js';
import { createSpreadsheetRenderer } from '../fileRenderers/handlers/spreadsheet.js';
import { createPdfRenderer } from '../fileRenderers/handlers/pdf.js';
import { createHtmlRenderer } from '../fileRenderers/handlers/html.js';
import { createDocxRenderer } from '../fileRenderers/handlers/docx.js';
import { createPptxRenderer } from '../fileRenderers/handlers/pptx.js';

/**
 * 装配整个应用：创建所有 manager/controller/service,组装 bootstrap。
 * main.js 只负责调用本函数并在 DOMContentLoaded 时启动。
 * @returns {ReturnType<typeof createAppBootstrap>}
 */
export function wireApp() {
initializeReadingDefaults();
// ========== 状态管理实例 ==========
const appState = new AppState();
const editorRegistry = new EditorRegistry();
const paneRuntimeRegistry = new PaneRuntimeRegistry();
const rendererRegistry = new RendererRegistry();
const traceRecorder = createTraceRecorder();
const documentLogger = createLogger('documents');
const commandLogger = createLogger('commands');
const ioLogger = createLogger('io');
const workspaceLogger = createLogger('workspace');
const featureLogger = createLogger('features');
const exportLogger = createLogger('export');
const viewLogger = createLogger('views');
const paneLogger = createLogger('panes');
featureLogger.info('Mark2 Tauri 版本已启动');
const commandManager = createCommandManager({
    logger: commandLogger,
    traceRecorder,
});
const keybindingManager = createKeybindingManager({
    logger: commandLogger,
});
const featureManager = createFeatureManager({
    logger: featureLogger,
    traceRecorder,
});
const exportManager = createExportManager({
    logger: exportLogger,
    traceRecorder,
});
const workspaceManager = createWorkspaceManager({
    createDefaultWorkspaceState,
    loadWorkspaceState,
    saveWorkspaceState,
    logger: workspaceLogger,
    traceRecorder,
});

function ensureFileService() {
    if (typeof globalThis !== 'undefined') {
        if (!globalThis.__MARK2_FILE_SERVICE__) {
            globalThis.__MARK2_FILE_SERVICE__ = createFileService();
        }
        return globalThis.__MARK2_FILE_SERVICE__;
    }
    return createFileService();
}

// ========== 服务层实例 ==========
const recentFilesService = createRecentFilesService();
const documentRegistry = createDocumentRegistry({
    fileService: ensureFileService(),
    getViewModeForPath,
    isCsvFilePath,
    logger: ioLogger,
});
const recoveryService = createRecoveryService({
    documentRegistry,
    isUntitledPath: path => untitledFileManager.isUntitledPath(path),
    logger: ioLogger,
});
appState.setCleanupFunction('recoveryService', () => recoveryService.dispose());
const documentManager = createDocumentManager({
    appState,
    normalizePath: normalizeFsPath,
    logger: documentLogger,
    traceRecorder,
    documentRegistry,
});
const paneManager = createPaneManager({ logger: paneLogger });
const tocSidebarState = createTabSidebarStateController({
    getDefaultOpen: () => appState.getEditorSettings()?.showTocOnOpen,
    setOpen: (_path, open) => appState.getMarkdownToolbarManager()?.setTocVisibility(open),
});

/**
 * 将现有标签激活事件投影到主栏，不让 PaneManager 成为第二套标签真源。
 * 副栏接入后仍只会通过显式的“在副栏打开”命令更新。
 */
const unsubscribeDocumentPaneSync = documentManager.subscribe((event) => {
    if (event?.type === 'activate') {
        paneManager.syncPrimaryDocument(event.path || null, {
            viewMode: event.document?.viewMode || null,
        });
        paneManager.focusPane(PANE_IDS.PRIMARY);
        return;
    }
    if (event?.type === 'rename') {
        navigationHistory.renameClassicPath(event.oldPath, event.newPath);
        tocSidebarState.rename(event.oldPath, event.newPath);
        paneManager.renameDocumentPath(event.oldPath, event.newPath);
    }
});
appState.setCleanupFunction('documentPaneSync', unsubscribeDocumentPaneSync);
appState.setUnsavedChangesProvider(() => {
    const secondaryPath = paneManager.getSecondaryPane().documentPath;
    if (secondaryPath && documentRegistry.isDirty(secondaryPath)) {
        return true;
    }
    const activePath = documentManager.getActivePath();
    if (!activePath) return false;
    const documentModel = documentRegistry.getDocument(activePath);
    return documentModel ? documentModel.dirty : appState.hasUnsavedChanges;
});
const documentSessions = createDocumentSessionManager();
let appServices = null;

function getActivePaneContext() {
    const pane = paneManager.getFocusedPane();
    const paneId = pane?.id || PANE_IDS.PRIMARY;
    const runtime = paneRuntimeRegistry.get(paneId);
    return {
        paneId,
        documentPath: pane?.documentPath || null,
        viewMode: runtime?.getActiveViewMode?.() || pane?.viewMode || appState.getActiveViewMode(),
        editorRegistry: runtime?.editorRegistry || editorRegistry,
        documentSessions: runtime?.documentSessions || documentSessions,
        runtime,
    };
}

/**
 * 返回主栏文档路径。
 * 该兼容入口只服务于文件树、标签页、工作区恢复等主栏基础设施；
 * 需要跟随焦点的命令必须显式读取 getActivePaneContext()，避免副栏焦点污染主栏导航。
 * @returns {string|null} 主栏活动文档路径。
 */
function getActiveDocumentPath() {
    return documentManager.getActivePath();
}

/**
 * 同步当前活动栏视图模式，并保留 AppState 兼容镜像。
 * @param {string} mode - 新视图模式。
 */
function setActivePaneViewMode(mode) {
    appState.setActiveViewMode(mode);
    paneManager.setPaneViewMode(getActivePaneContext().paneId, mode);
}

function setActiveDocumentPath(path, metadata = {}) {
    if (!path) {
        documentManager.clearActiveDocument();
        return null;
    }
    return documentManager.openDocument(path, {
        activate: true,
        ...metadata,
    });
}

// ========== 初始化应用状态 ==========
appState.setEditorSettings({ ...defaultEditorSettings });
appState.setContentZoom(ZOOM_DEFAULT);
appState.setRendererRegistry(rendererRegistry);
rendererRegistry.register(createMarkdownRenderer());
rendererRegistry.register(createImageRenderer());
rendererRegistry.register(createMediaRenderer());
rendererRegistry.register(createSpreadsheetRenderer());
rendererRegistry.register(createPdfRenderer());
rendererRegistry.register(createHtmlRenderer());
rendererRegistry.register(createDocxRenderer());
rendererRegistry.register(createPptxRenderer());
rendererRegistry.setDefaultHandler(createCodeRenderer());

// ========== 外观变化监听 ==========
appState.setCleanupFunction('appearanceChange', onEditorAppearanceChange(({ appearance }) => {
    const codeEditor = editorRegistry.getCodeEditor();
    const markdownToolbarManager = appState.getMarkdownToolbarManager();
    codeEditor?.applyPreferences?.(appState.getEditorSettings());
    markdownToolbarManager?.setTheme?.(appearance);
    // Mermaid 按主题复用有界缓存，优先更新可见图表并取消旧外观的绘制任务。
    invalidateMermaidTheme();
}));

const workspaceSyncController = createWorkspaceSyncController({
    invoke,
    getWorkspaceContext: () => appServices?.workspace?.getContext?.(),
});
const documentSnapshotSyncController = createDocumentSnapshotSyncController({
    invoke,
    readDocumentSnapshot: () => appState.getDocumentIO()?.readDocument?.(),
});
const { scheduleWorkspaceContextSync } = workspaceSyncController;
const { scheduleDocumentSnapshotSync } = documentSnapshotSyncController;

// ========== 编辑器设置控制器（早创建，供 windowLifecycle 延迟引用）==========
const editorHistoryController = createEditorHistoryController({
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getEditorSettings: () => appState.getEditorSettings(),
    setEditorSettings: (settings) => {
        const previous = appState.getEditorSettings();
        appState.setEditorSettings(settings);
        if (previous?.showTocOnOpen !== settings.showTocOnOpen) tocSidebarState.refreshDefault();
    },
    reloadKeybindings: () => {
        // 清理旧的快捷键绑定，重新注册（含用户自定义覆盖）
        appState.getCleanupFunction('keybindingManager')?.();
        import('./commandSetup.js').then(({ registerDefaultKeybindings }) => {
            appState.setCleanupFunction('keybindingManager', registerDefaultKeybindings({ keybindingManager }));
        });
    },
});
const { handleSettingsSubmit } = editorHistoryController;

// ========== 窗口生命周期（早创建，使 updateWindowTitle 在所有 controller 创建前可用）==========
const windowLifecycle = createWindowLifecycle({
    appState,
    editorRegistry,
    documentRegistry,
    untitledFileManager,
    getViewManager: () => viewManager,
    getHandleSettingsSubmit: () => handleSettingsSubmit,
    getPersistWorkspaceState: () => persistWorkspaceState,
    getOpenPathsFromSelection: () => openPathsFromSelection,
    recoveryService,
});
const {
    updateWindowTitle,
    loadAvailableFonts,
    openSettingsDialog,
    showAboutDialog,
    setupOpenedFilesListener,
    setupCleanupHandlers,
    showWindow,
    setSettingsDialogCtor,
} = windowLifecycle;

// ========== Bootstrap 占位 + 胶水函数包装（function 声明自动提升）==========
let bootstrap;
// 这些函数实现在 appBootstrap.js，wireApp 只保留一行转发
function persistWorkspaceState(...args) { return bootstrap.persistWorkspaceState(...args); }
function clearActiveFileView() { return bootstrap.clearActiveFileView(); }
function saveCurrentEditorContentToCache(snapshot) { return bootstrap.saveCurrentEditorContentToCache(snapshot); }
async function updateExportMenuState() { return bootstrap.updateExportMenuState(); }
function handleSidebarStateChange(s) { return bootstrap.handleSidebarStateChange(s); }

// ========== 视图控制器 ==========
const viewController = createViewController({
    getCurrentFile: () => getActiveDocumentPath(),
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getImageViewer: () => editorRegistry.getImageViewer(),
    getMediaViewer: () => editorRegistry.getMediaViewer(),
    getSpreadsheetViewer: () => editorRegistry.getSpreadsheetViewer(),
    getPdfViewer: () => editorRegistry.getPdfViewer(),
    getUnsupportedViewer: () => editorRegistry.getUnsupportedViewer(),
    getMarkdownPane: () => appState.getPaneElement('markdown'),
    getCodePane: () => appState.getPaneElement('code'),
    getImagePane: () => appState.getPaneElement('image'),
    getMediaPane: () => appState.getPaneElement('media'),
    getSpreadsheetPane: () => appState.getPaneElement('spreadsheet'),
    getPdfPane: () => appState.getPaneElement('pdf'),
    getEmbedPane: () => appState.getPaneElement('embed'),
    getUnsupportedPane: () => appState.getPaneElement('unsupported'),
    getViewContainer: () => appState.getPaneElement('viewContainer'),
    getStatusBarController: () => appState.getStatusBarController(),
    setActiveViewModeState: (mode) => { setActivePaneViewMode(mode); },
    getActiveViewModeState: () => appState.getActiveViewMode(),
    getZoomContext: getActivePaneContext,
    setContentZoomState: (value) => { appState.setContentZoom(value); },
    getContentZoomState: () => appState.getContentZoom(),
    setPdfZoomStateState: (state) => { appState.setPdfZoomState(state); },
    getPdfZoomState: () => appState.getPdfZoomState(),
    updateExportMenuState: () => { void updateExportMenuState(); },
    onViewModeChange: (nextMode) => {
        void updateExportMenuState();
        handleToolbarOnViewModeChange(nextMode);
        if (nextMode !== 'markdown' && nextMode !== 'split') {
            featureManager.getFeatureApi('card-export')?.hide?.();
        }
    },
});
const {
    rememberScrollPosition,
    restoreScrollPosition,
    rememberMarkdownScrollPosition,
    restoreMarkdownScrollPosition,
    setActiveViewMode,
    activateMarkdownView,
    activateCodeView,
    activateImageView,
    activateMediaView,
    activateSpreadsheetView,
    activatePdfView,
    activateEmbedView,
    activateUnsupportedView,
    updateZoomDisplayForActiveView,
    handleZoomControl,
    setContentZoom,
    adjustContentZoom,
} = viewController;

const viewManager = createViewManager({
    getViewModeForPath,
    getRendererRegistry: () => appState.getRendererRegistry(),
    viewController,
    logger: viewLogger,
    traceRecorder,
});
paneRuntimeRegistry.register(PANE_IDS.PRIMARY, {
    id: PANE_IDS.PRIMARY,
    editorRegistry,
    documentSessions,
    getActiveViewMode: () => appState.getActiveViewMode(),
    getDocumentPath: () => paneManager.getPrimaryPane().documentPath,
});

// embed(渲染视图)↔ code 切换:源码走真正的 CodeMirror,⌘E 触发
const embedCodeMode = createEmbedCodeMode({
    view: viewManager.createViewProtocol(),
    getRendererForPath: (p) => rendererRegistry.getHandlerForPath(p),
    getFileContent: (p) => documentRegistry.getFileContent(p),
    getEmbedHost: () => appState.getPaneElement('embed'),
});
appState.setEmbedCodeMode(embedCodeMode);

// ========== 编辑器动作 ==========
const editorActions = createEditorActions({
    saveCurrentFile: () => saveCurrentFile(),
    getActiveViewMode: () => appState.getActiveViewMode(),
    setActiveViewMode: (mode) => { setActivePaneViewMode(mode); },
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getMarkdownCodeMode: () => appState.getMarkdownCodeMode(),
    getSvgCodeMode: () => appState.getSvgCodeMode(),
    getEmbedCodeMode: () => appState.getEmbedCodeMode(),
    getCsvTableMode: () => appState.getCsvTableMode(),
    getCurrentFile: () => getActiveDocumentPath(),
    setHasUnsavedChanges: (value) => { appState.setHasUnsavedChanges(value); },
    saveCurrentEditorContentToCache: (snapshot) => { saveCurrentEditorContentToCache(snapshot); },
    persistWorkspaceState,
    updateWindowTitle,
    documentRegistry,
    getImageViewer: () => editorRegistry.getImageViewer(),
    getSpreadsheetViewer: () => editorRegistry.getSpreadsheetViewer(),
    getFileService: () => appServices?.file,
});
const {
    insertTextIntoActiveEditor,
    toggleMarkdownCodeMode,
    toggleSvgCodeMode,
    toggleEmbedCodeMode,
    toggleCsvTableMode,
    requestActiveEditorContext,
} = editorActions;

/**
 * 根据当前焦点栏切换 Markdown 可视/源码模式。
 * @returns {Promise<boolean>|boolean} 是否完成切换。
 */
function toggleFocusedMarkdownCodeMode() {
    const context = getActivePaneContext();
    if (context.paneId === PANE_IDS.SECONDARY) {
        return context.runtime?.toggleSourceMode?.() ?? false;
    }
    return toggleMarkdownCodeMode();
}

// ========== 布局控制 ==========
const layoutControls = createLayoutControls({
    getStatusBarController: () => appState.getStatusBarController(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
});
const {
    toggleSidebarVisibility,
    toggleStatusBarVisibility,
    syncSidebarLayout,
} = layoutControls;

// ========== 工具栏控制器 ==========
const toolbarController = createToolbarController({
    onViewChange: ({ path, markdown, editor }) => {
        appState.getStatusBarController()?.setReadingContext(path, editor);
        document.getElementById('documentActions').hidden = !markdown;
        document.getElementById('documentSearch').hidden = !editor;
        document.body.classList.toggle('is-paper-view', Boolean(editor));
        document.getElementById('statusBarAiTask').hidden = markdown;
    },
    tocSidebarState,
    getFocusedPaneId: () => paneManager.getFocusedPane().id,
    getMarkdownEditor: () => getActivePaneContext().editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => getActivePaneContext().editorRegistry.getCodeEditor(),
    getCurrentFile: () => getActivePaneContext().documentPath,
    getPreviewReturnPath: (path) => documentManager.getDocumentByPath(path)?.previewReturnPath,
    // 两套皮肤共用跨文稿历史，旧版预览模式仍使用独立的访问栈。
    getNavLaneId: () => {
        const currentFile = getActivePaneContext().documentPath;
        if (!currentFile) return null;
        if (getActivePaneContext().paneId === PANE_IDS.SECONDARY) return null;
        return isDocumentWorkspace()
            ? (appState.getTabManager()?.sharedTabId ?? 'shared-preview')
            : CLASSIC_HISTORY;
    },
    getActiveViewMode: () => getActivePaneContext().viewMode,
    executeCommand: (commandId, payload, context) => commandManager.executeCommand(commandId, payload, context),
    getMarkdownToolbarManager: () => appState.getMarkdownToolbarManager(),
    setMarkdownToolbarManager: (m) => appState.setMarkdownToolbarManager(m),
    getCardExportSidebar: () => featureManager.getFeatureApi('card-export'),
    getAppServices: () => appServices,
    getEditorRegistry: () => getActivePaneContext().editorRegistry,
    getToggleMarkdownCodeMode: () => toggleFocusedMarkdownCodeMode,
    isMarkdownFilePath,
    MarkdownToolbarManager,
});
const {
    getToolbarEditorInstance,
    showCardExportSidebar,
    toggleMarkdownToolbar,
    handleToolbarOnViewModeChange,
    handleToolbarOnFileChange,
    handleCardSidebarOnFileChange,
    syncToolbarWithCurrentContext,
} = toolbarController;

// ========== DocumentIO + AppServices ==========
const documentIO = createDocumentIO({
    eventBus,
    getCurrentFile: () => getActiveDocumentPath(),
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getActiveViewMode: () => appState.getActiveViewMode(),
    saveCurrentEditorContentToCache,
    documentRegistry,
    updateWindowTitle,
    persistWorkspaceState,
});
appState.setDocumentIO(documentIO);
registerDocumentIO(documentIO);
scheduleDocumentSnapshotSync();
appServices = createAppServices({
    fileService: ensureFileService(),
    getCurrentFile: () => getActiveDocumentPath(),
});
scheduleWorkspaceContextSync();

// ========== 工作区控制器 ==========
const workspaceController = createWorkspaceController({
    getCurrentFile: () => getActiveDocumentPath(),
    getFileTree: () => appState.getFileTree(),
    getTabManager: () => appState.getTabManager(),
    fileService: appServices.file,
    workspaceManager,
    untitledFileManager,
    documentManager,
    documentRegistry,
    paneManager,
});

// ========== Untitled 控制器（在 fileOperations 前创建，避免 TDZ）==========
const untitledController = createUntitledController({
    getTabManager: () => appState.getTabManager(),
    getCurrentFile: () => getActiveDocumentPath(),
    documentManager,
    getMarkdownEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getFileTree: () => appState.getFileTree(),
    getFileService: () => appServices.file,
    untitledFileManager,
    documentSessions,
    documentRegistry,
    normalizeFsPath,
    activateMarkdownView,
    activateCodeView,
    getUpdateWindowTitle: () => updateWindowTitle,
    getSaveCurrentEditorContentToCache: () => saveCurrentEditorContentToCache,
    getPersistWorkspaceState: () => persistWorkspaceState,
    getLoadFile: () => loadFile,
    scheduleWorkspaceContextSync,
    scheduleDocumentSnapshotSync,
});
const {
    handleCreateUntitled,
    handleImportAsUntitled,
    saveUntitledFile,
} = untitledController;

// ========== 文件操作 ==========
const {
    openPathsFromSelection,
    openFileOrFolder,
    openFileOnly,
    openFolderOnly,
    saveCurrentFile,
    saveCurrentFileAs,
    saveFile,
    loadFile,
} = createFileOperations({
    logger: ioLogger,
    getFileTree: () => appState.getFileTree(),
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getImageViewer: () => editorRegistry.getImageViewer(),
    getMediaViewer: () => editorRegistry.getMediaViewer(),
    getSpreadsheetViewer: () => editorRegistry.getSpreadsheetViewer(),
    getPdfViewer: () => editorRegistry.getPdfViewer(),
    getUnsupportedViewer: () => editorRegistry.getUnsupportedViewer(),
    getEmbedPane: () => appState.getPaneElement('embed'),
    getMarkdownCodeMode: () => appState.getMarkdownCodeMode(),
    getCurrentFile: () => getActiveDocumentPath(),
    setCurrentFile: (value, metadata = {}) => {
        setActiveDocumentPath(value, metadata);
        scheduleWorkspaceContextSync();
        scheduleDocumentSnapshotSync();
        void updateExportMenuState();
        handleToolbarOnFileChange(value);
        handleCardSidebarOnFileChange(value);
    },
    documentManager,
    getActiveViewMode: () => appState.getActiveViewMode(),
    setHasUnsavedChanges: (value) => { appState.setHasUnsavedChanges(value); },
    documentRegistry,
    documentSessions,
    detectLanguageForPath,
    viewManager,
    normalizeFsPath,
    normalizeSelectedPaths,
    fileService: appServices.file,
    persistWorkspaceState,
    updateWindowTitle,
    saveCurrentEditorContentToCache,
    rememberMarkdownScrollPosition,
    restoreMarkdownScrollPosition,
    restoreScrollPosition,
    recentFilesService,
    updateRecentMenuFn: () => recentFilesActions?.updateRecentMenu?.(),
    untitledFileManager,
    saveUntitledFile,
    importAsUntitled: handleImportAsUntitled,
    getStatusBarController: () => appState.getStatusBarController(),
    getTabManager: () => appState.getTabManager(),
    confirm,
});

// ========== 崩溃恢复与版本历史 ==========
const recoveryController = createRecoveryController({
    recoveryService,
    fileService: appServices.file,
    documentRegistry,
    documentSessions,
    getCurrentFile: () => getActivePaneContext().documentPath,
    openPathsFromSelection,
    importAsUntitled: handleImportAsUntitled,
    getStatusBarController: () => appState.getStatusBarController(),
});

// ========== 导航控制器 ==========
const {
    handleFileSelect,
    handleOpenFilesChange,
    handleTabSelect,
    handleTabClose,
    checkFileHasUnsavedChanges,
    closeActiveTab,
    reopenLastClosedTab,
    setupLinkNavigationListener,
    activateTabTransition,
} = createNavigationController({
    logger: workspaceLogger,
    getFileTree: () => appState.getFileTree(),
    getTabManager: () => appState.getTabManager(),
    getCurrentFile: () => getActiveDocumentPath(),
    documentSessions,
    saveCurrentEditorContentToCache,
    documentManager,
    clearActiveFileView,
    loadFile,
    documentRegistry,
    persistWorkspaceState,
    saveFile,
    getActiveViewMode: () => appState.getActiveViewMode(),
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    confirm,
    untitledFileManager,
    saveUntitledFile,
    eventBus,
    rememberScrollPosition,
    // 命令在 bootstrap 阶段才注册，这里只做惰性派发。
    openInSecondary: (path) => commandManager.executeCommand(
        COMMAND_IDS.VIEW_OPEN_IN_SECONDARY,
        { path },
    ),
});

// ========== 文件菜单操作 ==========
const {
    createNewFile: handleCreateNewFile,
    deleteActiveFile: handleDeleteActiveFile,
    moveActiveFile: handleMoveActiveFile,
    renameActiveFile: handleRenameActiveFile,
    handleTabRenameConfirm,
    handleTabRenameCancel,
    applyPathChange,
} = createFileMenuActions({
    confirm,
    normalizeFsPath,
    normalizeSelectedPaths,
    checkFileHasUnsavedChanges,
    fileService: appServices.file,
    getCurrentFile: () => getActiveDocumentPath(),
    setCurrentFile: (value, metadata = {}) => {
        setActiveDocumentPath(value, metadata);
        scheduleWorkspaceContextSync();
        scheduleDocumentSnapshotSync();
        void updateExportMenuState();
        handleToolbarOnFileChange(value);
    },
    getHasUnsavedChanges: () => appState.getHasUnsavedChanges(),
    setHasUnsavedChanges: (value) => { appState.setHasUnsavedChanges(value); },
    clearActiveFileView,
    updateWindowTitle,
    persistWorkspaceState,
    documentRegistry,
    documentManager,
    getFileTree: () => appState.getFileTree(),
    getTabManager: () => appState.getTabManager(),
    getEditor: () => editorRegistry.getMarkdownEditor(),
    getCodeEditor: () => editorRegistry.getCodeEditor(),
    getImageViewer: () => editorRegistry.getImageViewer(),
    getUnsupportedViewer: () => editorRegistry.getUnsupportedViewer(),
    getStatusBarController: () => appState.getStatusBarController(),
    documentSessions,
    loadFile,
    viewManager,
    getActiveViewMode: () => appState.getActiveViewMode(),
    activateTabTransition,
    paneManager,
});

// ========== 最近文件 ==========
const recentFilesActions = createRecentFilesActions({
    recentFilesService,
    fileService: appServices.file,
    normalizeFsPath,
    getFileTree: () => appState.getFileTree(),
    workspaceController,
});
const {
    updateRecentMenu,
    handleRecentItemClick,
    openRecentPath,
    clearRecent,
} = recentFilesActions;

// ========== 组装 Bootstrap，启动应用 ==========
bootstrap = createAppBootstrap({
    appState,
    documentManager,
    tocSidebarState,
    commandManager,
    keybindingManager,
    featureManager,
    exportManager,
    workspaceManager,
    paneManager,
    paneRuntimeRegistry,
    getActivePaneContext,
    editorRegistry,
    documentSessions,
    documentRegistry,
    untitledFileManager,
    appServices,
    workspaceController,
    recoveryController,
    recentFilesService,
    scheduleWorkspaceContextSync,
    scheduleDocumentSnapshotSync,
    updateWindowTitle,
    loadAvailableFonts,
    openSettingsDialog,
    showAboutDialog,
    setupOpenedFilesListener,
    setupCleanupHandlers,
    showWindow,
    setSettingsDialogCtor,
    handleToolbarOnFileChange,
    handleCardSidebarOnFileChange,
    handleToolbarOnViewModeChange,
    syncToolbarWithCurrentContext,
    getToolbarEditorInstance,
    showCardExportSidebar,
    toggleMarkdownToolbar,
    viewManager,
    activateMarkdownView,
    activateCodeView,
    activateImageView,
    activateMediaView,
    activateSpreadsheetView,
    activatePdfView,
    activateEmbedView,
    activateUnsupportedView,
    setContentZoom,
    updateZoomDisplayForActiveView,
    handleZoomControl,
    rememberMarkdownScrollPosition,
    restoreMarkdownScrollPosition,
    toggleMarkdownCodeMode,
    toggleSvgCodeMode,
    toggleEmbedCodeMode,
    toggleCsvTableMode,
    syncSidebarLayout,
    toggleSidebarVisibility,
    toggleStatusBarVisibility,
    handleFileSelect,
    handleOpenFilesChange,
    handleTabSelect,
    handleTabClose,
    checkFileHasUnsavedChanges,
    closeActiveTab,
    reopenLastClosedTab,
    setupLinkNavigationListener,
    activateTabTransition,
    handleCreateNewFile,
    handleDeleteActiveFile,
    handleMoveActiveFile,
    handleRenameActiveFile,
    handleTabRenameConfirm,
    handleTabRenameCancel,
    applyPathChange,
    updateRecentMenu,
    handleRecentItemClick,
    openRecentPath,
    clearRecent,
    handleSettingsSubmit,
    openPathsFromSelection,
    openFileOrFolder,
    openFileOnly,
    openFolderOnly,
    saveCurrentFile,
    saveCurrentFileAs,
    loadFile,
    handleCreateUntitled,
    handleImportAsUntitled,
    saveUntitledFile,
    confirm,
    eventBus,
});

return bootstrap;
}
