/**
 * 命令处理器工厂。
 * 汇集 CommandManager 所需的全部 handlers,appBootstrap 只负责调用工厂并传入依赖。
 *
 * 拆出来的理由:这份 handlers map 原先塞在 initializeApplication 中间,
 * 占了 appBootstrap 近 130 行,把初始化流程的主脉络淹没了。
 */

import { checkDistributionUpdate } from '../modules/distributionUpdates.js';
import { shareCurrentDocument } from '../modules/share/shareDocument.js';
import { isMarkdownFilePath } from '../utils/fileTypeUtils.js';
import { EXPORT_IDS } from './exportSetup.js';
import { isDocumentWorkspace, isEditorial } from '../modules/document-library/documentNavigation.js';
import { isAuxiliaryInput } from '../core/commands/KeybindingManager.js';

/**
 * 构造 registerCoreCommands 所需的 handlers 字典。
 * 所有可变状态都来自闭包依赖,函数本身不持有状态。
 */
export function createCommandHandlers(deps) {
    const {
        appState,
        editorRegistry,
        exportManager,
        // window / dialog
        showAboutDialog,
        openSettingsDialog,
        promptSetup,
        // view / layout toggles
        toggleSidebarVisibility,
        toggleStatusBarVisibility,
        toggleFocusMode,
        toggleTypewriterMode,
        toggleMarkdownCodeMode,
        toggleSvgCodeMode,
        toggleEmbedCodeMode,
        toggleCsvTableMode,
        toggleMarkdownToolbar,
        toggleAppTheme,
        showWorkspaceSearch,
        getActivePaneContext,
        openInSecondary,
        closeSecondary,
        promoteSecondary,
        toggleFocusedSourceView,
        saveFocusedDocument,
        saveFocusedDocumentAs,
        closeFocusedDocument,
        deleteFocusedDocument,
        moveFocusedDocument,
        renameFocusedDocument,
        // file operations
        tryOpenClipboardFiles,
        openFileOrFolder,
        openFileOnly,
        openFolderOnly,
        saveCurrentFile,
        saveCurrentFileAs,
        showVersionHistory,
        closeActiveTab,
        reopenLastClosedTab,
        handleSettingsSubmit: _unusedHandleSettingsSubmit, // reserved for future
        // file menu actions
        handleCreateNewFile,
        handleCreateUntitled,
        handleDeleteActiveFile,
        handleMoveActiveFile,
        handleRenameActiveFile,
        // card export
        showCardExportSidebar,
        // recent
        handleRecentItemClick,
        clearRecent,
        // vault
        toggleVault,
    } = deps;

    // ── cut / copy / paste 共享的 editor 选择逻辑 ──
    const getActiveEditor = () => {
        const context = getActivePaneContext?.();
        const viewMode = context?.viewMode || appState.getActiveViewMode();
        const activeRegistry = context?.editorRegistry || editorRegistry;
        if (viewMode === 'markdown') return activeRegistry.getMarkdownEditor();
        if (viewMode === 'code') return activeRegistry.getCodeEditor();
        return null;
    };

    /**
     * 返回当前焦点栏的编辑器注册表。
     * @returns {Object} Pane 作用域 EditorRegistry。
     */
    const getActiveEditorRegistry = () => getActivePaneContext?.()?.editorRegistry || editorRegistry;

    /**
     * 将 Markdown 编辑动作交给当前焦点栏对应的工具栏执行器。
     * 工具栏即使处于隐藏状态也持有当前编辑器代理，因此快捷键不依赖 UI 可见性。
     * @param {string} action - Markdown 动作名
     * @param {object} payload - 动作参数
     * @returns {boolean|undefined}
     */
    const executeMarkdownAction = (action, payload = {}) => {
        const context = getActivePaneContext?.();
        const viewMode = context?.viewMode || appState.getActiveViewMode();
        const documentPath = context?.documentPath || appState.getCurrentFile();
        if (!isMarkdownFilePath(documentPath) || !['markdown', 'code', 'split'].includes(viewMode)) {
            return false;
        }
        return appState.getMarkdownToolbarManager()?.executeMarkdownAction?.(action, payload);
    };

    // macOS 原生菜单可绕过 WebView 的 keydown，需要在命令入口再次检查焦点。
    function editCommand(command) {
        if (isAuxiliaryInput(globalThis.document?.activeElement)) return document.execCommand(command);
        return getActiveEditor()?.[command]?.() ?? false;
    }

    function captureSelection(editor) {
        const path = editor?.currentFile;
        const state = editor?.editor?.state;
        const focus = document.activeElement;
        return () => editor === getActiveEditor() && editor?.currentFile === path
            && editor?.editor?.state === state && document.activeElement === focus;
    }

    return {
        onAbout: showAboutDialog,
        onQuit: async () => {
            const { getCurrentWindow } = await import('@tauri-apps/api/window');
            await getCurrentWindow().close();
        },
        onUndo: () => editCommand('undo'),
        onRedo: () => editCommand('redo'),
        onSelectAll: () => editCommand('selectAll'),
        onCut: async () => {
            if (isAuxiliaryInput(document.activeElement)) return document.execCommand('cut');
            const editor = getActiveEditor();
            if (editor) {
                const text = editor.getSelectionText?.() || editor.getSelectedMarkdown?.() || '';
                if (text) {
                    const stillCurrent = captureSelection(editor);
                    await navigator.clipboard.writeText(text);
                    if (!stillCurrent()) return;
                    const viewMode = getActivePaneContext?.()?.viewMode || appState.getActiveViewMode();
                    if (viewMode === 'markdown' && editor.editor) {
                        editor.editor.chain().focus().deleteSelection().run();
                    } else if (viewMode === 'code' && editor.replaceSelectionWithText) {
                        editor.replaceSelectionWithText('');
                    }
                }
                return;
            }
            document.execCommand('cut');
        },
        onCopy: async () => {
            if (isAuxiliaryInput(document.activeElement)) return document.execCommand('copy');
            const editor = getActiveEditor();
            if (editor) {
                const text = editor.getSelectionText?.() || editor.getSelectedMarkdown?.() || '';
                if (text) {
                    await navigator.clipboard.writeText(text);
                    return;
                }
            }
            document.execCommand('copy');
        },
        onPaste: async () => {
            if (isAuxiliaryInput(document.activeElement)) return document.execCommand('paste');
            const editor = getActiveEditor();
            const stillCurrent = captureSelection(editor);
            if (await tryOpenClipboardFiles?.(document.activeElement) || !stillCurrent()) return;
            if (editor && typeof editor.insertTextAtCursor === 'function') {
                try {
                    const { readClipboardText } = await import('../api/clipboard.js');
                    const text = await readClipboardText();
                    if (!stillCurrent()) return;
                    if (text) {
                        editor.insertTextAtCursor(text);
                        return;
                    }
                } catch {}
            }
            if (stillCurrent()) document.execCommand('paste');
        },
        onMarkdownAction: executeMarkdownAction,
        // 文档工作区的打开入口只选择文件；保存位置仍由原有保存流程负责。
        onOpen: () => isEditorial() || isDocumentWorkspace()
            ? openFileOnly() : openFileOrFolder(),
        onOpenFile: openFileOnly,
        onOpenFolder: openFolderOnly,
        onSettings: openSettingsDialog,
        onExportImage: () => exportManager.executeExport(EXPORT_IDS.CURRENT_VIEW_IMAGE),
        onExportImageMobile: () => exportManager.executeExport(EXPORT_IDS.CURRENT_VIEW_IMAGE_MOBILE),
        onExportPdf: () => exportManager.executeExport(EXPORT_IDS.CURRENT_VIEW_PDF),
        onToggleSidebar: toggleSidebarVisibility,
        onToggleStatusBar: toggleStatusBarVisibility,
        onToggleFocusMode: toggleFocusMode,
        onToggleTypewriterMode: toggleTypewriterMode,
        onOpenInSecondary: ({ path } = {}) => openInSecondary?.(path),
        onCloseSecondary: closeSecondary,
        onPromoteSecondary: promoteSecondary,
        onToggleFocusedSourceView: toggleFocusedSourceView,
        onToggleMarkdownCodeView: toggleMarkdownCodeMode,
        // embed 视图(HTML 等)下 ⌘E 在渲染预览 ↔ CodeMirror 源码间切换
        onToggleHtmlEmbedView: toggleEmbedCodeMode,
        onToggleMarkdownToolbar: toggleMarkdownToolbar,
        onToggleTheme: () => toggleAppTheme(appState),
        onWorkspaceSearch: showWorkspaceSearch,
        onCopyMarkdown: () => appState.getMarkdownToolbarManager()?.copyMarkdown?.(),
        onCopyPlainText: () => appState.getMarkdownToolbarManager()?.copyPlainText?.(),
        onShareLink: () => {
            const context = getActivePaneContext?.();
            const activeRegistry = context?.editorRegistry || editorRegistry;
            const viewMode = context?.viewMode || appState.getActiveViewMode();
            return shareCurrentDocument({
                promptSetup,
            // 源码模式必须读取 CodeEditor，避免分享尚未同步回预览编辑器的旧内容。
                getMarkdown: () => viewMode === 'code'
                    ? activeRegistry.getCodeEditor()?.getValue?.() || ''
                    : activeRegistry.getMarkdownEditor()?.getMarkdown?.() || '',
                getCurrentFile: () => context?.documentPath || appState.getCurrentFile(),
            });
        },
        onNewUntitled: handleCreateUntitled,
        onNewFile: () => document.documentElement.dataset.workspaceProfile === 'writing'
            ? handleCreateUntitled() : handleCreateNewFile(),
        onDeleteActiveFile: deleteFocusedDocument || handleDeleteActiveFile,
        onMoveActiveFile: moveFocusedDocument || handleMoveActiveFile,
        onRenameActiveFile: renameFocusedDocument || handleRenameActiveFile,
        onFind: () => getActiveEditorRegistry().getMarkdownEditor()?.showSearch?.(),
        onSelectSearchMatches: () => getActiveEditorRegistry().getMarkdownEditor()?.selectAllSearchMatches?.(),
        onSave: saveFocusedDocument || saveCurrentFile,
        onSaveAs: saveFocusedDocumentAs || saveCurrentFileAs,
        onVersionHistory: () => showVersionHistory?.(),
        onCloseTab: closeFocusedDocument || closeActiveTab,
        onReopenTab: reopenLastClosedTab,
        onToggleSvgCodeView: toggleSvgCodeMode,
        onToggleCsvTableView: toggleCsvTableMode,
        onToggleToc: () => appState.getMarkdownToolbarManager()?.toggleToc?.(),
        onCreateWorkspaceFile: ({ path }) => appState.getFileTree()?.createFileInFolder?.(path),
        onCreateWorkspaceFolder: ({ path }) => appState.getFileTree()?.createFolderInFolder?.(path),
        onRenameWorkspaceEntry: ({ path, targetType }) => appState.getFileTree()?.startRenaming?.(path, { targetType }),
        onMoveWorkspaceEntry: ({ path, targetType }) => appState.getFileTree()?.promptMoveTo?.(path, { targetType }),
        onDeleteWorkspaceEntry: ({ path }) => appState.getFileTree()?.confirmAndDelete?.(path),
        onRevealWorkspaceEntry: ({ path }) => appState.getFileTree()?.revealInFinder?.(path),
        onCopyWorkspacePath: async ({ path }) => {
            if (!path) return;
            await navigator.clipboard.writeText(path);
        },
        onRecentItemClick: handleRecentItemClick,
        onClearRecent: clearRecent,
        onCheckUpdate: checkDistributionUpdate,
        onToggleVault: toggleVault,
    };
}
