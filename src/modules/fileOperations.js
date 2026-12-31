import { isTranslationEditLocked } from '../features/aiWriting/TranslationEditLock.js';
import { rememberSecurityScopes } from '../services/securityScopeService.js';
import { getPathIdentityKey, basename } from '../utils/pathUtils.js';
import { isSpreadsheetFilePath, isCsvFilePath } from '../utils/fileTypeUtils.js';
import { t } from '../i18n/index.js';
import { isEditorial, prepareDocumentOpen } from './document-library/documentNavigation.js';
import { isFileAccessPermissionError } from '../utils/fileAccessErrors.js';
import { recheckDiskConflict } from '../core/documents/DocumentConflict.js';

let sharedExternalDropOpener = null;
let lastExternalDropKey = null;
let lastExternalDropTime = 0;

const EXTERNAL_DROP_DEDUPE_TTL_MS = 750;

export function getExternalDropOpener() {
    return typeof sharedExternalDropOpener === 'function'
        ? sharedExternalDropOpener
        : null;
}

function isMissingFileError(error) {
    if (!error) {
        return false;
    }
    if (typeof error === 'object' && typeof error.code === 'string') {
        if (error.code.toUpperCase() === 'ENOENT') {
            return true;
        }
    }
    const message = typeof error === 'string'
        ? error
        : (error.message || error.error || '');
    if (!message) {
        return false;
    }
    const normalized = message.toLowerCase();
    return normalized.includes('no such file')
        || normalized.includes('not found')
        || normalized.includes('does not exist')
        || normalized.includes('不存在')
        || normalized.includes('找不到');
}

function getReadableErrorMessage(error) {
    if (typeof error === 'string') {
        return error;
    }
    if (error && typeof error.message === 'string') {
        return error.message;
    }
    if (error && typeof error.toString === 'function') {
        return error.toString();
    }
    return '未知错误';
}

export function createFileOperations({
    logger,
    getFileTree,
    getEditor,
    getCodeEditor,
    getImageViewer,
    getMediaViewer,
    getSpreadsheetViewer,
    getPdfViewer,
    getUnsupportedViewer,
    getEmbedPane,
    getMarkdownCodeMode,
    getCurrentFile,
    setCurrentFile,
    documentManager,
    getActiveViewMode,
    setHasUnsavedChanges,
    documentRegistry,
    documentSessions,
    detectLanguageForPath,
    viewManager,
    normalizeFsPath,
    normalizeSelectedPaths,
    fileService,
    persistWorkspaceState,
    updateWindowTitle,
    saveCurrentEditorContentToCache,
    rememberMarkdownScrollPosition,
    restoreMarkdownScrollPosition,
    restoreScrollPosition,
    recentFilesService,
    updateRecentMenuFn,
    untitledFileManager,
    saveUntitledFile,
    importAsUntitled,
    getStatusBarController,
    getTabManager,
    confirm,
}) {
    if (typeof getFileTree !== 'function') throw new Error('fileOperations 需要 getFileTree');
    if (typeof getEditor !== 'function') throw new Error('fileOperations 需要 getEditor');
    if (typeof getCodeEditor !== 'function') throw new Error('fileOperations 需要 getCodeEditor');
    if (typeof getImageViewer !== 'function') throw new Error('fileOperations 需要 getImageViewer');
    if (typeof getMediaViewer !== 'function') throw new Error('fileOperations 需要 getMediaViewer');
    if (typeof getSpreadsheetViewer !== 'function') throw new Error('fileOperations 需要 getSpreadsheetViewer');
    if (typeof getPdfViewer !== 'function') throw new Error('fileOperations 需要 getPdfViewer');
    if (typeof getUnsupportedViewer !== 'function') throw new Error('fileOperations 需要 getUnsupportedViewer');
    if (typeof getMarkdownCodeMode !== 'function') throw new Error('fileOperations 需要 getMarkdownCodeMode');
    if (typeof getCurrentFile !== 'function') throw new Error('fileOperations 需要 getCurrentFile');
    if (typeof setCurrentFile !== 'function') throw new Error('fileOperations 需要 setCurrentFile');
    if (typeof getActiveViewMode !== 'function') throw new Error('fileOperations 需要 getActiveViewMode');
    if (typeof setHasUnsavedChanges !== 'function') throw new Error('fileOperations 需要 setHasUnsavedChanges');
    if (!documentRegistry) throw new Error('fileOperations 需要 documentRegistry');
    if (!documentSessions || typeof documentSessions.beginSession !== 'function') {
        throw new Error('fileOperations 需要 documentSessions');
    }
    if (typeof detectLanguageForPath !== 'function') throw new Error('fileOperations 需要 detectLanguageForPath');
    if (!viewManager || typeof viewManager.resolveViewMode !== 'function') {
        throw new Error('fileOperations 需要 viewManager');
    }
    if (typeof normalizeFsPath !== 'function') throw new Error('fileOperations 需要 normalizeFsPath');
    if (typeof normalizeSelectedPaths !== 'function') throw new Error('fileOperations 需要 normalizeSelectedPaths');
    if (!fileService) throw new Error('fileOperations 需要 fileService');
    if (typeof persistWorkspaceState !== 'function') throw new Error('fileOperations 需要 persistWorkspaceState');
    if (typeof updateWindowTitle !== 'function') throw new Error('fileOperations 需要 updateWindowTitle');
    if (typeof saveCurrentEditorContentToCache !== 'function')
        throw new Error('fileOperations 需要 saveCurrentEditorContentToCache');
    if (typeof rememberMarkdownScrollPosition !== 'function')
        throw new Error('fileOperations 需要 rememberMarkdownScrollPosition');
    if (typeof restoreMarkdownScrollPosition !== 'function')
        throw new Error('fileOperations 需要 restoreMarkdownScrollPosition');

    const getSessionPathKey = (path) => {
        const normalized = normalizeFsPath(path);
        return normalized || path;
    };

    /**
     * 在手动覆盖外部修改前取得用户确认，并临时解除自动保存拦截。
     * @param {string} filePath - 待保存文件
     * @returns {Promise<{allowed:boolean,complete:(success:boolean)=>void}>}
     */
    async function prepareExternalConflictOverwrite(filePath, { overwriteExternalConflict = false } = {}) {
        const pathKey = getSessionPathKey(filePath);
        if (pathKey && documentSessions.hasExternalConflict?.(pathKey)) {
            const model = documentRegistry.getDocument(filePath);
            const current = () => model === documentRegistry.getDocument(filePath);
            const source = documentSessions.getExternalConflict?.(pathKey)?.source;
            const result = await recheckDiskConflict(documentSessions, fileService, pathKey, model, current);
            logger?.info?.('save:conflictCheck', { source, result });
            if (!current() || result === 'stale') return { allowed: false };
            if (result === 'same') getFileTree()?.clearExternalModification?.(pathKey);
        }
        const hasConflict = Boolean(pathKey && documentSessions.hasExternalConflict?.(pathKey));
        if (!hasConflict) {
            return { allowed: true, complete: () => {} };
        }

        const shouldOverwrite = overwriteExternalConflict || (typeof confirm === 'function'
            && await confirm(t('fileConflict.message', { name: basename(filePath) }), {
                title: t('fileConflict.title'),
                kind: 'warning',
                okLabel: t('fileConflict.overwrite'),
                cancelLabel: t('common.cancel'),
            }));
        if (!shouldOverwrite) {
            return { allowed: false, complete: () => {} };
        }

        documentSessions.clearExternalConflict?.(pathKey);
        return {
            allowed: true,
            complete: (success) => {
                // 确认时已清除旧标记，写入期间收到的新通知不能一并清掉。
                if (documentSessions.hasExternalConflict?.(pathKey)) return;
                if (success) getFileTree()?.clearExternalModification?.(pathKey);
                else {
                    documentSessions.markExternalConflict?.(pathKey, { source: 'save-failed' });
                }
            },
        };
    }

    const rendererViewContext = viewManager.createRendererLoadContext?.() || {};
    const viewProtocol = rendererViewContext.view || viewManager.createViewProtocol?.() || null;

    const getIdentityKeyForPath = (path) => {
        if (!path) {
            return null;
        }
        const normalized = normalizeFsPath(path);
        const basePath = normalized || path;
        const identityKey = getPathIdentityKey(basePath);
        return identityKey || basePath;
    };

    async function openPathsFromSelection(rawPaths, options = {}) {
        const { source } = options || {};
        const selectionEntries = Array.isArray(rawPaths)
            ? rawPaths.filter(Boolean)
            : rawPaths
                ? [rawPaths]
                : [];

        if (selectionEntries.length > 0) {
            try {
                await rememberSecurityScopes(selectionEntries);
            } catch (error) {
                console.warn('[fileOperations] 记录文件权限失败', error);
            }
        }

        const selections = normalizeSelectedPaths(selectionEntries)
            .map(normalizeFsPath)
            .filter(Boolean);

        if (selections.length === 0) {
            return;
        }

        if (source === 'external-drop') {
            const identityKeys = selections
                .map((path) => getPathIdentityKey(path))
                .filter(Boolean);

            if (identityKeys.length === 0) {
                return;
            }

            const dedupeKey = identityKeys.slice().sort().join('|');
            const now = Date.now();
            const delta = now - lastExternalDropTime;
            const isDuplicate = lastExternalDropKey === dedupeKey
                && delta < EXTERNAL_DROP_DEDUPE_TTL_MS;

            if (isDuplicate) {
                return;
            }

            lastExternalDropKey = dedupeKey;
            lastExternalDropTime = now;
        }

        const fileTree = getFileTree();
        if (!fileTree) {
            console.warn('文件树尚未初始化，无法打开拖入的路径');
            return;
        }

        const uniqueSelections = Array.from(new Set(selections));

        for (const resolvedPath of uniqueSelections) {
            try {
                const isDir = await fileService.isDirectory(resolvedPath);

                if (isDir) {
                    if (isEditorial()) continue;
                    await fileTree.loadFolder(resolvedPath);
                    // 记录文件夹打开历史
                    if (recentFilesService && typeof recentFilesService.recordOpen === 'function') {
                        try {
                            recentFilesService.recordOpen(resolvedPath, 'folder');
                            // 更新菜单
                            if (updateRecentMenuFn && typeof updateRecentMenuFn === 'function') {
                                void updateRecentMenuFn();
                            }
                        } catch (error) {
                            console.warn('[fileOperations] 记录最近文件夹失败:', error);
                        }
                    }
                } else {
                    // PPTX 仍属于导入型文件；DOCX/电子表格已经支持原文件只读预览，按普通文件打开。
                    const viewMode = viewManager.resolveViewMode(resolvedPath);
                    const isImportType = viewMode === 'pptx';
                    if (!isImportType) {
                        prepareDocumentOpen(fileTree, resolvedPath);
                    }
                    fileTree.selectFile(resolvedPath);
                }
            } catch (error) {
                console.error('处理路径失败:', { resolvedPath, error });
            }
        }
    }

    sharedExternalDropOpener = openPathsFromSelection;

    async function openFileOrFolder() {
        try {
            const selected = await fileService.pick();
            await openPathsFromSelection(selected);
        } catch (error) {
            console.error('打开失败:', error);
            alert('打开失败: ' + error);
        }
    }

    async function openFileOnly() {
        try {
            const selected = await fileService.pick({ allowDirectories: false, allowFiles: true });
            await openPathsFromSelection(selected);
        } catch (error) {
            console.error('打开文件失败:', error);
            alert('打开文件失败: ' + error);
        }
    }

    async function openFolderOnly() {
        try {
            const selected = await fileService.pick({ directory: true, allowDirectories: true, allowFiles: false });
            await openPathsFromSelection(selected);
        } catch (error) {
            console.error('打开文件夹失败:', error);
            alert('打开文件夹失败: ' + error);
        }
    }

    async function saveExcelAsCsv(excelPath, editor) {
        try {
            const { save } = await import('@tauri-apps/plugin-dialog');
            const defaultPath = excelPath.replace(/\.[^.]+$/, '.csv');
            const targetPath = await save({
                title: '另存为 CSV',
                defaultPath,
                filters: [{ name: 'CSV', extensions: ['csv'] }],
            });
            if (!targetPath) return false;
            const csvContent = editor.getMarkdown?.() || '';
            await fileService.writeText(targetPath, csvContent);
            editor.markSaved?.();
            setHasUnsavedChanges(false);
            await updateWindowTitle();
            return true;
        } catch (err) {
            console.error('[SaveExcel] 另存 CSV 失败:', err);
            return false;
        }
    }

    // 切换中路径可能已变，编辑器仍在清空或装载。弹窗、等待写入后也要重新核对。
    function canSaveEditor(path, mode, session) {
        const editor = mode === 'markdown' ? getEditor() : mode === 'code' ? getCodeEditor() : null;
        return session?.state === 'ready' && session.filePath === path
            && documentSessions.isSessionActive(session.id)
            && getCurrentFile() === path && getActiveViewMode() === mode
            && editor?.currentFile === path && !editor.isLoading?.()
            && (!editor._currentDocument || editor._currentDocument.uri === path);
    }

    async function saveCurrentFileAs() {
        const currentFile = getCurrentFile();
        if (!currentFile || untitledFileManager?.isUntitledPath?.(currentFile)) {
            return saveCurrentFile();
        }

        const editor = getEditor();
        const codeEditor = getCodeEditor();
        const activeViewMode = getActiveViewMode();

        const session = documentSessions.getActiveSession();
        if (!canSaveEditor(currentFile, activeViewMode, session)) return false;
        let content = '';
        if (activeViewMode === 'markdown' && editor) {
            content = editor.getMarkdown?.() || '';
        } else if (activeViewMode === 'code' && codeEditor) {
            content = codeEditor.getValue?.() || '';
        } else {
            return false;
        }

        try {
            const { save } = await import('@tauri-apps/plugin-dialog');
            const targetPath = await save({
                title: '另存为',
                defaultPath: currentFile,
                filters: [
                    { name: 'Markdown', extensions: ['md'] },
                    { name: 'Text', extensions: ['txt'] },
                    { name: 'JSON', extensions: ['json'] },
                    { name: 'YAML', extensions: ['yaml', 'yml'] },
                    { name: 'JavaScript', extensions: ['js', 'jsx'] },
                    { name: 'TypeScript', extensions: ['ts', 'tsx'] },
                    { name: 'Python', extensions: ['py'] },
                    { name: 'Shell', extensions: ['sh'] },
                    { name: 'HTML', extensions: ['html'] },
                    { name: 'CSS', extensions: ['css', 'scss'] },
                    { name: 'Go', extensions: ['go'] },
                    { name: 'Rust', extensions: ['rs'] },
                    { name: 'Java', extensions: ['java'] },
                    { name: 'C / C++', extensions: ['c', 'cpp', 'h'] },
                    { name: 'SQL', extensions: ['sql'] },
                    { name: 'TOML', extensions: ['toml'] },
                ],
            });
            if (!targetPath || !canSaveEditor(currentFile, activeViewMode, session)) return false;
            if (getIdentityKeyForPath(targetPath) === getIdentityKeyForPath(currentFile)) return saveCurrentFile();
            if (documentRegistry.isDirty(normalizeFsPath(targetPath))) {
                alert('目标文件有未保存的修改，请先保存该文件或选择其他位置。');
                return false;
            }
            await fileService.writeText(targetPath, content);
            getStatusBarController?.()?.copyResult?.(currentFile, true);
            return true;
        } catch (err) {
            getStatusBarController?.()?.copyResult?.(currentFile, false, getReadableErrorMessage(err));
            console.error('[SaveAs] 另存为失败:', err);
            return false;
        }
    }

    /** 保存活动文档，Markdown 保存失败时在状态栏呈现文件系统返回的原因。 */
    async function saveCurrentFile(options) {
        const currentFile = getCurrentFile();
        if (!currentFile) {
            logger?.info?.('saveCurrentFile:skip', { reason: 'no-current-file' });
            return false;
        }
        logger?.info?.('saveCurrentFile:start', {
            path: currentFile,
            activeViewMode: getActiveViewMode(),
        });

        const activeSession = documentSessions.getActiveSession();
        const activeViewMode = getActiveViewMode();
        const stillCurrent = () => canSaveEditor(currentFile, activeViewMode, activeSession);
        if (!stillCurrent()) {
            logger?.warn?.('saveCurrentFile:skip', {
                reason: 'session-mismatch',
                path: currentFile,
                activeSessionPath: activeSession?.filePath || null,
            });
            return false;
        }

        if (untitledFileManager?.isUntitledPath?.(currentFile)) {
            return saveUntitledFileFromEditor(currentFile);
        }
        const editor = getEditor();
        const codeEditor = getCodeEditor();

        if (activeViewMode === 'markdown' && editor) {
            // Excel 文件在 csv-table 模式下：另存为新 CSV 文件，不覆盖原 Excel
            if (isSpreadsheetFilePath(currentFile) && !isCsvFilePath(currentFile)) {
                return await saveExcelAsCsv(currentFile, editor);
            }
            const conflictResolution = await prepareExternalConflictOverwrite(currentFile, options);
            if (!conflictResolution.allowed) {
                return false;
            }
            if (!stillCurrent()) {
                conflictResolution.complete(false);
                return false;
            }
            let result;
            try {
                result = await editor.save();
            } catch (error) {
                conflictResolution.complete(false);
                throw error;
            }
            if (result && stillCurrent()) {
                const stillDirty = editor.hasUnsavedChanges?.() || false;
                if (stillDirty) getStatusBarController?.()?.clearSaveError?.(currentFile);
                else getStatusBarController?.()?.saved?.(currentFile);
                saveCurrentEditorContentToCache();
                await documentRegistry.refreshModifiedTime?.(currentFile);
                await updateWindowTitle();
                logger?.info?.('saveCurrentFile:done', {
                    path: currentFile,
                    activeViewMode,
                    writer: 'markdown-editor',
                    pendingChanges: stillDirty,
                });
            } else if (!result) {
                const error = editor.getLastSaveError?.();
                if (error) {
                    const message = getReadableErrorMessage(error);
                    logger?.error?.('saveCurrentFile:failed', { path: currentFile, activeViewMode, error: message });
                    getStatusBarController?.()?.showProgress?.(`${t('tabClose.saveFailed.title')}: ${message}`, { state: 'error', path: currentFile });
                }
            }
            conflictResolution.complete(Boolean(result));
            return result;
        }

        if (activeViewMode === 'code' && codeEditor) {
            const conflictResolution = await prepareExternalConflictOverwrite(currentFile, options);
            if (!conflictResolution.allowed) {
                return false;
            }
            const localWriteKey = getSessionPathKey(currentFile);
            const savingDocument = codeEditor._currentDocument;
            let saveToken = null;
            let ownsSaveLock = false;
            try {
                // 手动保存与自动保存共用一条写盘车道，避免旧快照后完成而覆盖新内容。
                const ready = !codeEditor.isSaving || await codeEditor.activeSavePromise;
                if (!ready || codeEditor.isSaving || savingDocument?.getSaveState() === 'saving'
                    || !stillCurrent() || codeEditor._currentDocument !== savingDocument) {
                    conflictResolution.complete(false);
                    return false;
                }
                codeEditor.isSaving = true;
                ownsSaveLock = true;
                const raw = codeEditor.getValue();
                const content = typeof codeEditor.getValueForSave === 'function'
                    ? codeEditor.getValueForSave()
                    : raw;
                saveToken = codeEditor.beginSave?.(content) || null;
                if (localWriteKey && documentSessions.markLocalWrite) {
                    documentSessions.markLocalWrite(localWriteKey);
                }
                await fileService.writeText(currentFile, content);
                documentSessions.markLocalWrite?.(localWriteKey);
                if (!stillCurrent() || codeEditor._currentDocument !== savingDocument) {
                    savingDocument?.commitSave?.(saveToken);
                    conflictResolution.complete(true);
                    return true;
                }
                const latestRaw = codeEditor.getValue();
                const editedDuringSave = latestRaw !== raw;
                // 如果内容被格式化了，同步更新编辑器内容
                if (content !== raw && !editedDuringSave && codeEditor.editor) {
                    const position = codeEditor.getCurrentPosition();
                    codeEditor.suppressChange = true;
                    codeEditor.editor.dispatch({
                        changes: { from: 0, to: codeEditor.editor.state.doc.length, insert: content }
                    });
                    codeEditor.suppressChange = false;
                    if (position) {
                        codeEditor.setPositionOnly(position.lineNumber, position.column);
                    }
                }
                const stillDirty = codeEditor.markSaved(content, saveToken);
                if (stillDirty) getStatusBarController?.()?.clearSaveError?.(currentFile);
                else getStatusBarController?.()?.saved?.(currentFile);
                if (stillDirty) {
                    codeEditor.scheduleAutoSave?.();
                }
                saveCurrentEditorContentToCache();
                await documentRegistry.refreshModifiedTime?.(currentFile);
                await updateWindowTitle();
                logger?.info?.('saveCurrentFile:done', {
                    path: currentFile,
                    activeViewMode,
                    writer: 'code-editor',
                    contentLength: typeof content === 'string' ? content.length : 0,
                    pendingChanges: stillDirty,
                });
                conflictResolution.complete(true);
                return true;
            } catch (error) {
                codeEditor.failSave?.(saveToken, error, savingDocument);
                if (localWriteKey && documentSessions.clearLocalWriteSuppression) {
                    documentSessions.clearLocalWriteSuppression(localWriteKey);
                }
                console.error('保存失败:', error);
                logger?.error?.('saveCurrentFile:failed', {
                    path: currentFile,
                    activeViewMode,
                    error,
                });
                conflictResolution.complete(false);
                getStatusBarController?.()?.showProgress?.(
                    getReadableErrorMessage(error), { state: 'error', path: currentFile },
                );
                return false;
            } finally {
                if (ownsSaveLock) codeEditor.isSaving = false;
            }
        }

        logger?.warn?.('saveCurrentFile:skip', {
            reason: 'unsupported-view-mode',
            path: currentFile,
            activeViewMode,
        });
        return false;
    }

    /**
     * 保存 untitled 文件 - 获取编辑器内容并弹出保存对话框
     */
    async function saveUntitledFileFromEditor(untitledPath) {
        const editor = getEditor();
        const codeEditor = getCodeEditor();
        const activeViewMode = getActiveViewMode();

        let content = '';
        if (activeViewMode === 'markdown' && editor) {
            content = editor.getMarkdown?.() || '';
        } else if (activeViewMode === 'code' && codeEditor) {
            content = codeEditor.getValue?.() || '';
        }

        if (typeof saveUntitledFile === 'function') {
            logger?.info?.('saveUntitledFile:start', {
                path: untitledPath,
                activeViewMode,
                contentLength: typeof content === 'string' ? content.length : 0,
            });
            const saved = await saveUntitledFile(untitledPath, content);
            if (saved) {
                await updateWindowTitle();
                logger?.info?.('saveUntitledFile:done', {
                    path: untitledPath,
                    activeViewMode,
                });
            }
            return saved;
        }
        return false;
    }

    /** 保存当前或后台文档，关闭时可沿用用户已明确确认的覆盖操作。 */
    async function saveFile(filePath, options) {
        const currentFile = getCurrentFile();
        logger?.info?.('saveFile:start', {
            requestedPath: filePath,
            currentPath: currentFile,
        });

        const requestedKey = getIdentityKeyForPath(filePath);
        const currentKey = getIdentityKeyForPath(currentFile);
        const cached = documentRegistry.getCachedEntry(filePath);

        if (requestedKey && currentKey && requestedKey === currentKey) {
            return await saveCurrentFile(options);
        }

        if (!cached || !cached.hasChanges) {
            logger?.info?.('saveFile:skip', {
                requestedPath: filePath,
                reason: 'no-cache-or-clean',
            });
            return true;
        }

        const localWriteKey = getSessionPathKey(filePath);
        const model = documentRegistry.getDocument(filePath);
        const revision = model?.getRevision();
        const conflictResolution = await prepareExternalConflictOverwrite(filePath, options);
        if (!conflictResolution.allowed) {
            return false;
        }
        if (!model || documentRegistry.getDocument(filePath) !== model
            || model.getRevision() !== revision || model.getContent() !== cached.content
            || model.getSaveState() === 'saving') {
            conflictResolution.complete(false);
            return false;
        }
        const token = model.beginSave(cached.content);
        try {
            if (localWriteKey && documentSessions.markLocalWrite) {
                documentSessions.markLocalWrite(localWriteKey);
            }
            await fileService.writeText(filePath, cached.content);
            documentSessions.markLocalWrite?.(localWriteKey);
            model.commitSave(token);
            await documentRegistry.refreshModifiedTime?.(filePath);
            conflictResolution.complete(true);
            logger?.info?.('saveFile:done', {
                requestedPath: filePath,
                writer: 'cached-session',
                contentLength: typeof cached.content === 'string' ? cached.content.length : 0,
            });
            return !model.dirty;
        } catch (error) {
            model.failSave(token, error);
            if (localWriteKey && documentSessions.clearLocalWriteSuppression) {
                documentSessions.clearLocalWriteSuppression(localWriteKey);
            }
            console.error('保存文件失败:', error);
            logger?.error?.('saveFile:failed', {
                requestedPath: filePath,
                writer: 'cached-session',
                error,
            });
            conflictResolution.complete(false);
            return false;
        }
    }

    /**
     * 检测到磁盘文件丢失（外部重命名/删除）时，把对应的 tab 转换成临时文件（untitled），
     * 保留当前内容、保留 tab 顺序。之后该 tab 的所有行为（保存=另存为、不再读盘、不再监听）
     * 都走 untitled 流程。
     * @param {string} filePath 已丢失的真实路径
     * @returns {string|null} 转换后的 untitled 路径；不需要/无法转换时返回 null
     */
    function convertMissingFileToUntitled(filePath) {
        if (!filePath) return null;
        if (untitledFileManager?.isUntitledPath?.(filePath)) return null;
        const normalizedOld = normalizeFsPath(filePath) || filePath;
        const doc = documentManager?.getDocumentByPath?.(normalizedOld);
        if (!doc) return null;

        const name = basename(normalizedOld) || 'untitled.md';
        const isCurrentFile = normalizeFsPath(getCurrentFile()) === normalizedOld;

        const editor = getEditor();
        const codeEditor = getCodeEditor();
        const activeViewMode = getActiveViewMode();

        // 获取内容：优先编辑器实时内容，回退到 documentRegistry 缓存
        let content;
        if (isCurrentFile && canSaveEditor(normalizedOld, activeViewMode, documentSessions.getActiveSession())) {
            if (activeViewMode === 'markdown' && editor) {
                content = editor.getMarkdown?.() || '';
            } else if (activeViewMode === 'code' && codeEditor) {
                content = codeEditor.getValue?.() || '';
            }
        }
        if (content === undefined) {
            const cached = documentRegistry?.getCachedEntry?.(normalizedOld);
            content = typeof cached?.content === 'string' ? cached.content : '';
        }

        // 创建 untitled 路径
        const untitledPath = untitledFileManager.createImportFile(name);
        untitledFileManager.setContent(untitledPath, content);

        // 迁移各组件内的路径引用（与 fileMenuActions.applyPathChange 一致的迁移步骤）
        documentRegistry?.renameEntry?.(normalizedOld, untitledPath);
        documentSessions?.updateSessionPath?.(normalizedOld, untitledPath);

        const tabManager = typeof getTabManager === 'function' ? getTabManager() : null;
        // 注意：updateTabPath 内部会调用 documentManager.renameDocument（不带 patch），
        // 这里调用是为了同步 sharedTab 的 path/label。下一步 renameDocument 第二次调用时
        // 因 documents 中已无 oldPath，会走幂等分支并合并我们传的 patch。
        tabManager?.updateTabPath?.(normalizedOld, untitledPath, name);

        const fileTree = getFileTree?.();
        fileTree?.replaceOpenFilePath?.(normalizedOld, untitledPath);
        // 停止对旧路径的文件监听，避免后续事件触发 stale reload 把编辑器清空
        fileTree?.stopWatchingFile?.(normalizedOld);

        editor?.renameDocumentPath?.(normalizedOld, untitledPath);
        editor?.renameViewStateForTab?.(normalizedOld, untitledPath);
        if (codeEditor && codeEditor.currentFile === normalizedOld) {
            codeEditor.currentFile = untitledPath;
        }
        codeEditor?.renameViewStateForTab?.(normalizedOld, untitledPath);

        const wasShared = doc.pinned === false;

        // DocumentManager 真源更新：kind 改成 untitled、保留 dirty、强制 pin
        // shared tab 转换后需要单独提升为 pinned（rename 不会自动加入 openOrder）
        documentManager.renameDocument(normalizedOld, untitledPath, {
            kind: 'untitled',
            viewMode: activeViewMode,
            tabId: untitledPath,
            label: name,
            dirty: content.length > 0,
            pinned: true,
        });
        if (wasShared) {
            // 把 shared 提升为 pinned 文件 tab，加入 openOrder
            documentManager.openDocument(untitledPath, {
                pinned: true,
                activate: isCurrentFile,
                kind: 'untitled',
                viewMode: activeViewMode,
                tabId: untitledPath,
                label: name,
                dirty: content.length > 0,
            });
        }

        if (isCurrentFile) {
            setCurrentFile(untitledPath, {
                tabId: untitledPath,
                kind: 'untitled',
                viewMode: activeViewMode,
                pinned: true,
            });
        }

        logger?.info?.('convertMissingFileToUntitled', {
            oldPath: normalizedOld,
            untitledPath,
            isCurrentFile,
            contentLength: content.length,
        });

        return untitledPath;
    }

    let loadPipeline = Promise.resolve();

    async function performLoad(filePath, options = {}) {
        // 等待加载队列时用户可能已切换文件或继续输入，旧的刷新请求随即失效。
        if (options.externalRefresh) {
            if (normalizeFsPath(getCurrentFile()) !== normalizeFsPath(filePath)) return;
            const model = documentRegistry.getDocument(filePath);
            const editor = getActiveViewMode() === 'code' ? getCodeEditor() : getEditor();
            const discard = options.discardSnapshot;
            if (model?.dirty || (editor?.currentFile === filePath && editor.hasUnsavedChanges?.())) {
                if (!discard || discard.model !== model || discard.revision !== model?.getRevision()) {
                    documentSessions.markExternalConflict(filePath, { source: 'queued-refresh' });
                    return;
                }
            }
        }
        const {
            skipWatchSetup = false,
            forceReload = false,
            autoFocus = true,
            suppressMissingFileErrors = false,
            previewReturnPath = documentManager?.getDocumentByPath?.(filePath)?.previewReturnPath ?? null,
        } = options;

        // A watcher reread of the same open document should not restart the
        // editor session while its translation is running. The model still
        // publishes genuine changes so the editor can cancel the stale task.
        const currentDocument = forceReload && getCurrentFile() === filePath
            ? documentRegistry.getDocument?.(filePath)
            : null;
        if (currentDocument && !currentDocument.dirty && isTranslationEditLocked(currentDocument)) {
            await documentRegistry.getFileContent(filePath, {
                skipCache: true,
                onExternalConflict: documentSessions.markExternalConflict,
            });
            return;
        }

        const session = documentSessions.beginSession(filePath);
        const sessionId = session?.id ?? null;
        logger?.info?.('loadFile:start', {
            path: filePath,
            sessionId,
            skipWatchSetup,
            forceReload,
            autoFocus,
        });
        let preparedEditors = false;
        const shouldAbort = (phase) => {
            if (!sessionId) {
                return false;
            }
            if (!documentSessions.isSessionActive(sessionId)) {
                logger?.debug?.('跳过已过期的 loadFile 调用', {
                    filePath,
                    phase,
                    sessionId,
                });
                // prepareForDocument 已把编辑器置为 editable=false + 清空内容，
                // abort 时恢复 editable，避免下一个 load 到来前编辑器卡在不可编辑状态。
                if (preparedEditors) {
                    try { getEditor()?.setEditable?.(true); } catch (_) { /* ignore */ }
                }
                return true;
            }
            return false;
        };
        const markSessionReady = () => {
            if (sessionId) {
                documentSessions.markSessionReady(sessionId);
            }
        };

        try {
            // 计算目标文件的视图模式
            const initialViewMode = viewManager.resolveViewMode(filePath);
            const renderer = viewManager.getRendererForPath(filePath);

            // PPTX 暂时保留导入流程；DOCX/电子表格直接进入只读原格式预览。
            if (importAsUntitled && initialViewMode === 'pptx') {
                const statusBar = getStatusBarController?.();
                const loading = statusBar?.beginTask?.('load', t('corner.loading'));
                try {
                    const fileData = await documentRegistry.getFileContent(filePath, { skipCache: forceReload });
                    if (shouldAbort('import-read')) return;
                    await renderer?.load({
                        filePath,
                        fileData,
                        fileService,
                        importAsUntitled: (content, suggestedName) => {
                            if (sessionId) documentSessions.closeSession(sessionId);
                            return importAsUntitled(content, suggestedName, filePath);
                        },
                    });
                } finally {
                    loading?.finish();
                }
                return;
            }

            const previousFile = getCurrentFile();
            const previousViewMode = getActiveViewMode();
            if (previousFile) {
                rememberMarkdownScrollPosition(previousFile, previousViewMode);
                // untitled 文件切换：离开前把编辑器当前内容同步到 untitledFileManager，
                // 确保切回时 TabStateManager.restore() 能做内容匹配。
                if (previousFile !== filePath && untitledFileManager?.isUntitledPath?.(previousFile)) {
                    saveCurrentEditorContentToCache({ currentFile: previousFile, activeViewMode: previousViewMode });
                }
            }
            if (previousFile !== filePath) {
                const markdownCodeMode = getMarkdownCodeMode();
                markdownCodeMode?.reset();
            }
            const normalizedTargetPath = typeof filePath === 'string'
                ? normalizeFsPath(filePath) || filePath
                : null;
            const fileTree = getFileTree();
            const providedTabId = typeof options.tabId === 'string' && options.tabId.length > 0
                ? options.tabId
                : null;
            const hasPersistentTab = normalizedTargetPath
                ? documentManager?.getDocumentByPath?.(normalizedTargetPath)?.pinned === true
                : false;
            const tabId = providedTabId
                || (hasPersistentTab ? normalizedTargetPath : null);

            const isUntitled = Boolean(untitledFileManager?.isUntitledPath?.(filePath));
            setCurrentFile(filePath, {
                tabId,
                kind: isUntitled ? 'untitled' : 'file',
                viewMode: initialViewMode,
                sessionId,
                previewReturnPath,
                // 不传 dirty，保留 DM 中文件已有的 dirty 状态（切回 dirty tab 时不丢失原点）
                // pinned=true → 作为 file tab 展示；pinned=false → 作为 shared tab 临时预览
                pinned: hasPersistentTab || isUntitled,
            });
            logger?.info?.('loadFile:setCurrentFile', {
                path: filePath,
                tabId,
                sessionId,
                initialViewMode,
            });

            const rendererViewMode = renderer?.getViewMode?.(filePath) || null;

            const editor = getEditor();
            const codeEditor = getCodeEditor();
            const imageViewer = getImageViewer();
            const mediaViewer = getMediaViewer();
            const spreadsheetViewer = getSpreadsheetViewer();
            const pdfViewer = getPdfViewer();
            const unsupportedViewer = getUnsupportedViewer();
            editor?.prepareForDocument?.(session, filePath, tabId);
            codeEditor?.prepareForDocument?.(session, filePath, tabId);
            preparedEditors = true;
            // 关闭旧文件可能仍在等待自动保存，提前清除避免写入到新文件
            editor?.clearAutoSaveTimer?.();

            // 处理 untitled 虚拟文件：不监听文件，不从磁盘读取，直接显示编辑器
            if (untitledFileManager?.isUntitledPath?.(filePath)) {
                const untitledViewMode = initialViewMode === 'code' ? 'code' : 'markdown';
                viewProtocol?.activate?.(untitledViewMode);
                const untitledContent = untitledFileManager.getContent?.(filePath) || '';
                let untitledDocument = documentRegistry.getDocument?.(filePath)
                    || documentRegistry.registerInMemoryDocument?.(filePath, {
                        viewMode: untitledViewMode,
                        content: untitledContent,
                    });
                if (untitledDocument && !untitledDocument.dirty
                    && untitledDocument.getContent() !== untitledContent) {
                    untitledDocument.reloadFromDisk(untitledContent);
                }
                untitledDocument?.markUnpersisted?.();
                if (untitledViewMode === 'code') {
                    if (codeEditor) {
                        await codeEditor.attachDocument(untitledDocument, {
                            session,
                            tabId,
                            autoFocus,
                            language: null,
                        });
                        if (shouldAbort('untitled-code-load')) {
                            return;
                        }
                    }
                } else {
                    if (editor) {
                        await editor.attachDocument(untitledDocument, {
                            session,
                            tabId,
                            autoFocus,
                        });
                        if (shouldAbort('untitled-editor-load')) {
                            return;
                        }
                    }
                }
                // 普通 untitled 尚无磁盘基线；云端 untitled 则沿用模型中的真实 dirty。
                // 不 await updateWindowTitle：Tauri 的 win.setTitle() 会调用原生窗口 API，
                // macOS 上可能导致 WebView 焦点丢失。标题更新不需要阻塞加载流程。
                void updateWindowTitle();
                markSessionReady();
                logger?.info?.('loadFile:done', {
                    path: filePath,
                    sessionId,
                    targetViewMode: untitledViewMode,
                    source: 'untitled',
                });
                return;
            }

            if (initialViewMode === 'image') {
                if (!renderer || rendererViewMode !== 'image') {
                    throw new Error('缺少 image 渲染器');
                }
                await renderer.load({
                    filePath,
                    editorRegistry: {
                        getMarkdownEditor: () => editor,
                        getCodeEditor: () => codeEditor,
                    },
                    imageViewer,
                    view: viewProtocol,
                });
                if (shouldAbort('image-load')) {
                    return;
                }
                setHasUnsavedChanges(false);
                await updateWindowTitle();
                if (shouldAbort('image-title')) {
                    return;
                }
                if (!skipWatchSetup) {
                    try {
                        await fileTree?.watchFile(filePath);
                        if (shouldAbort('image-watch')) {
                            return;
                        }
                    } catch (error) {
                        console.error('无法监听文件:', error);
                    }
                }
                if (shouldAbort('image-finalize')) {
                    return;
                }
                fileTree?.clearExternalModification?.(filePath);
                persistWorkspaceState();
                markSessionReady();
                logger?.info?.('loadFile:done', {
                    path: filePath,
                    sessionId,
                    targetViewMode: 'image',
                });
                return;
            }

            if (initialViewMode === 'media') {
                if (!renderer || rendererViewMode !== 'media') {
                    throw new Error('缺少 media 渲染器');
                }
                await renderer.load({
                    filePath,
                    editorRegistry: {
                        getMarkdownEditor: () => editor,
                        getCodeEditor: () => codeEditor,
                    },
                    mediaViewer,
                    fileService,
                    view: viewProtocol,
                });
                if (shouldAbort('media-load')) {
                    return;
                }
                setHasUnsavedChanges(false);
                await updateWindowTitle();
                if (shouldAbort('media-title')) {
                    return;
                }
                if (!skipWatchSetup) {
                    try {
                        await fileTree?.watchFile(filePath);
                        if (shouldAbort('media-watch')) {
                            return;
                        }
                    } catch (error) {
                        console.error('无法监听文件:', error);
                    }
                }
                if (shouldAbort('media-finalize')) {
                    return;
                }
                fileTree?.clearExternalModification?.(filePath);
                persistWorkspaceState();
                markSessionReady();
                logger?.info?.('loadFile:done', {
                    path: filePath,
                    sessionId,
                    targetViewMode: 'media',
                });
                return;
            }

            const fileData = await documentRegistry.getFileContent(filePath, {
                skipCache: forceReload,
                onExternalConflict: documentSessions.markExternalConflict,
            });
            if (shouldAbort('after-read')) {
                return;
            }
            const doc = await documentRegistry.acquireDocument?.(filePath) ?? null;
            const targetViewMode = fileData.viewMode || initialViewMode;
            // 判断是否应该自动聚焦编辑器：
            // 只有在 markdown 和 code 编辑器之间切换时才自动聚焦
            const isEditorMode = (mode) => mode === 'markdown' || mode === 'code';
            const shouldAutoFocus = autoFocus
                && isEditorMode(previousViewMode)
                && isEditorMode(targetViewMode)
                && previousViewMode !== targetViewMode;

            if (targetViewMode === 'unsupported') {
                viewProtocol?.activate?.('unsupported');
                unsupportedViewer?.show(filePath, fileData.error);
                setHasUnsavedChanges(false);
                await updateWindowTitle();
                if (shouldAbort('unsupported-title')) {
                    return;
                }
                if (!skipWatchSetup) {
                    fileTree?.stopWatchingFile?.(filePath);
                }
                if (shouldAbort('unsupported-finalize')) {
                    return;
                }
                fileTree?.clearExternalModification?.(filePath);
                persistWorkspaceState();
                markSessionReady();
                logger?.info?.('loadFile:done', {
                    path: filePath,
                    sessionId,
                    targetViewMode: 'unsupported',
                });
                return;
            }

            let effectiveRenderer = renderer;
            if (!effectiveRenderer || rendererViewMode !== targetViewMode) {
                effectiveRenderer = viewManager.resolveRenderer(filePath, targetViewMode);
            }
            if (!effectiveRenderer) {
                throw new Error(`缺少 ${targetViewMode} 渲染器`);
            }

            const handled = await effectiveRenderer.load({
                filePath,
                session,
                fileData,
                doc,
                editorRegistry: {
                    getMarkdownEditor: () => editor,
                    getCodeEditor: () => codeEditor,
                },
                view: viewProtocol,
                detectLanguageForPath,
                restoreMarkdownScrollPosition,
                restoreScrollPosition,
                setHasUnsavedChanges,
                updateWindowTitle,
                shouldAutoFocus,
                tabId,
                imageViewer,
                mediaViewer,
                spreadsheetViewer,
                pdfViewer,
                unsupportedViewer,
                embedHost: getEmbedPane?.(),
                fileService,
                importAsUntitled: importAsUntitled
                    ? (content, suggestedName) => {
                        if (sessionId) documentSessions.closeSession(sessionId);
                        return importAsUntitled(content, suggestedName, filePath);
                    }
                    : undefined,
                forceReload,
            });
            if (shouldAbort('renderer-load')) {
                return;
            }
            if (targetViewMode !== 'markdown' && targetViewMode !== 'code') {
                setHasUnsavedChanges(false);
                await updateWindowTitle();
            }

            if (!skipWatchSetup) {
                try {
                    await fileTree?.watchFile(filePath);
                    if (shouldAbort('watch-file')) {
                        return;
                    }
                } catch (error) {
                    console.error('无法监听文件:', error);
                }
            }
            if (shouldAbort('finalize')) {
                return;
            }
            if (!documentRegistry.isDirty?.(filePath)) {
                fileTree?.clearExternalModification?.(filePath);
                documentSessions.clearExternalConflict?.(getSessionPathKey(filePath));
            }
            persistWorkspaceState();

            // 记录文件打开历史
            if (!previewReturnPath && recentFilesService && typeof recentFilesService.recordOpen === 'function') {
                try {
                    recentFilesService.recordOpen(filePath, 'file');
                    // 更新菜单
                    if (updateRecentMenuFn && typeof updateRecentMenuFn === 'function') {
                        void updateRecentMenuFn();
                    }
                } catch (error) {
                    console.warn('[fileOperations] 记录最近文件失败:', error);
                }
            }

            markSessionReady();
            logger?.info?.('loadFile:done', {
                path: filePath,
                sessionId,
                targetViewMode,
                forceReload,
            });
        } catch (error) {
            if (sessionId) {
                documentSessions.closeSession(sessionId);
            }
            // 读取失败时模型可能是唯一副本，尤其是下方的文件丢失恢复流程。
            if (isMissingFileError(error)) {
                // 已打开的文档：文件被外部重命名/删除 → 转换为 untitled 保留内容
                if (filePath && documentManager?.getDocumentByPath?.(filePath)) {
                    const untitledPath = convertMissingFileToUntitled(filePath);
                    logger?.warn?.('loadFile:missing', {
                        path: filePath,
                        sessionId,
                        untitledPath,
                    });
                    if (untitledPath) {
                        // 异步触发对新 untitled 路径的加载，让编辑器显示保留的内容
                        queueMicrotask(() => {
                            loadFile(untitledPath, { tabId: untitledPath, autoFocus: false }).catch(() => {});
                        });
                    }
                    return;
                }
                // 未打开的文档（如 stale 最近文件）：按调用方意愿决定是否静默
                if (suppressMissingFileErrors) {
                    return;
                }
            }

            const readableMessage = getReadableErrorMessage(error);
            console.error('读取文件失败:', readableMessage, error);
            logger?.error?.('loadFile:failed', {
                path: filePath,
                sessionId,
                error: readableMessage,
            });
            if (isFileAccessPermissionError(error)) {
                getStatusBarController?.()?.showProgress?.(t('fileAccess.openDenied'), { state: 'error' });
            } else {
                alert('读取文件失败: ' + readableMessage);
            }
            throw error;
        }
    }

    async function loadFile(filePath, options = {}) {
        const previous = loadPipeline.catch(() => {});
        const next = (async () => {
            await previous;
            return performLoad(filePath, options);
        })();
        loadPipeline = next.catch(() => {});
        return next;
    }

    return {
        openPathsFromSelection,
        openFileOrFolder,
        openFileOnly,
        openFolderOnly,
        saveCurrentFile,
        saveCurrentFileAs,
        saveFile,
        loadFile,
    };
}
