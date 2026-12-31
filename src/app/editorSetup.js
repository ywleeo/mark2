/**
 * 编辑器设置
 * 负责初始化所有编辑器和查看器实例
 */

import { ZOOM_DEFAULT } from './viewController.js';
import { isExternalModificationConflict } from '../core/documents/DocumentConflict.js';
import { t } from '../i18n/index.js';
import { createUntitledPersistenceScheduler } from './untitledPersistenceScheduler.js';

/**
 * 创建编辑器回调函数
 * @param {Object} params - 参数对象
 * @returns {Object} 编辑器回调对象
 */
export function createEditorCallbacks({
    editorRegistry,
    appState,
    documentRegistry,
    normalizeFsPath,
    updateWindowTitle,
    scheduleDocumentSnapshotSync,
    persistWorkspaceState,
    isUntitledPath,
    onFileSaved,
}) {
    const untitledPersistence = createUntitledPersistenceScheduler({
        getCurrentFile: () => appState.getCurrentFile(),
        isUntitledPath,
        persistWorkspaceState,
    });

    return {
        onContentChange: () => {
            void updateWindowTitle();
            scheduleDocumentSnapshotSync();
            untitledPersistence.schedule();
        },
        onAutoSaveSuccess: async ({ skipped, filePath, pendingChanges }) => {
            if (skipped) {
                return;
            }
            const currentFile = appState.getCurrentFile();
            const targetPath = filePath || currentFile;
            if (!targetPath) {
                return;
            }
            const status = appState.getStatusBarController?.();
            if (pendingChanges) status?.clearSaveError?.(targetPath);
            else status?.saved?.(targetPath, { automatic: true });
            const editor = editorRegistry.getMarkdownEditor();
            const codeEditor = editorRegistry.getCodeEditor();
            const activeViewMode = appState.getActiveViewMode();

            documentRegistry.saveCurrentEditorContentToCache({
                currentFile: targetPath,
                activeViewMode,
                editor,
                codeEditor,
            });

            const modifiedTime = await documentRegistry.refreshModifiedTime?.(targetPath);
            await onFileSaved?.(targetPath, modifiedTime);
            if (normalizeFsPath(currentFile) === normalizeFsPath(targetPath)) {
                // dirty 已由 DocumentModel 保存 token 的提交结果派生。
                await updateWindowTitle();
            }
            scheduleDocumentSnapshotSync();
        },
        onAutoSaveError: (error, filePath) => {
            if (isExternalModificationConflict(error)) {
                appState.getStatusBarController?.()?.showProgress?.(
                    t('fileConflict.autoSaveBlocked'),
                    { state: 'error', path: filePath || appState.getCurrentFile() }
                );
                return;
            }
            appState.getStatusBarController?.()?.showProgress?.(
                t('statusBar.saveError'), { state: 'error', path: filePath || appState.getCurrentFile() }
            );
            console.error('自动保存失败:', error);
        },
    };
}

/**
 * 初始化所有编辑器和查看器
 * @param {Object} params - 参数对象
 */
export function setupEditors({
    constructors,
    appState,
    editorRegistry,
    editorCallbacks,
    documentSessions,
    setContentZoom,
}) {
    const {
        MarkdownEditor,
        CodeEditor,
        ImageViewer,
        MediaViewer,
        SpreadsheetViewer,
        PdfViewer,
        UnsupportedViewer,
    } = constructors;

    // 初始化 Markdown 编辑器
    const editor = new MarkdownEditor(appState.getPaneElement('markdown'), editorCallbacks, {
        documentSessions,
        getCurrentFile: () => appState.getCurrentFile(),
        documentChangeSource: 'pane:primary:markdown',
    });
    editorRegistry.register('markdown', editor);

    // 初始化代码编辑器
    const codeEditor = new CodeEditor(appState.getPaneElement('code'), editorCallbacks, {
        documentSessions,
        documentChangeSource: 'pane:primary:code',
    });
    editorRegistry.register('code', codeEditor);
    codeEditor.applyPreferences?.(appState.getEditorSettings());
    codeEditor.hide();

    // 初始化图片查看器
    const imageViewer = new ImageViewer(appState.getPaneElement('image'));
    editorRegistry.register('image', imageViewer);
    imageViewer.hide();

    // 初始化媒体查看器
    const mediaViewer = new MediaViewer(appState.getPaneElement('media'));
    editorRegistry.register('media', mediaViewer);
    mediaViewer.hide();

    // 初始化电子表格查看器
    const spreadsheetViewer = new SpreadsheetViewer(appState.getPaneElement('spreadsheet'));
    editorRegistry.register('spreadsheet', spreadsheetViewer);
    spreadsheetViewer.hide();

    // 初始化 PDF 查看器
    const pdfViewer = new PdfViewer(appState.getPaneElement('pdf'), {
        onPageInfoChange: (text) => appState.getStatusBarController()?.setPageInfo?.(text || ''),
        onZoomChange: (state) => {
            if (!state) {
                return;
            }
            appState.setPdfZoomState(state);
            if (appState.getActiveViewMode() === 'pdf') {
                appState.getStatusBarController()?.updateZoomDisplay?.(state);
            }
        },
    });
    editorRegistry.register('pdf', pdfViewer);
    pdfViewer.hide();

    // 初始化不支持的文件查看器
    const unsupportedViewer = new UnsupportedViewer(appState.getPaneElement('unsupported'));
    editorRegistry.register('unsupported', unsupportedViewer);
    unsupportedViewer.hide();

    // 设置默认视图模式
    appState.setActiveViewMode('markdown');

    // 应用缩放设置
    const contentZoom = appState.getContentZoom();
    codeEditor?.setZoomScale?.(contentZoom);
    imageViewer?.setZoomScale?.(contentZoom);
    mediaViewer?.setZoomScale?.(contentZoom);
    setContentZoom(contentZoom, { silent: true });

    // 将代码编辑器引用传递给 Markdown 编辑器的搜索管理器
    editor.setCodeEditor(codeEditor);

    return {
        editor,
        codeEditor,
        imageViewer,
        mediaViewer,
        spreadsheetViewer,
        pdfViewer,
        unsupportedViewer,
    };
}
