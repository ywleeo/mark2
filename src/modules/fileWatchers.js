import { dirname } from '../utils/pathUtils.js';
import { compareSavedFile } from '../core/documents/DocumentConflict.js';

export function createFileWatcherController({
    fileTree,
    fileService,
    normalizeFsPath,
    getCurrentFile,
    getActiveViewMode,
    getEditor,
    getCodeEditor,
    scheduleLoadFile,
    documentRegistry,
    documentSessions,
    getAdditionalFileContexts = () => [],
}) {
    const folderRefreshTimers = new Map();
    const fileRefreshTimers = new Map();
    const checks = new Map();
    const canVerify = model => fileService?.readText && ['markdown', 'code'].includes(model?.viewMode);
    const shouldIgnoreLocalWrite = (filePath) => {
        if (!filePath) {
            return false;
        }
        const sessions = [
            documentSessions,
            ...getAdditionalFileContexts().map(context => context?.documentSessions),
        ].filter(Boolean);
        let shouldIgnore = false;
        for (const session of sessions) {
            shouldIgnore = Boolean(session.shouldIgnoreWatcherEvent?.(filePath)) || shouldIgnore;
        }
        const model = documentRegistry?.getDocument?.(filePath);
        return shouldIgnore && (!canVerify(model) || model.getSaveState() === 'saving');
    };
    const clearLocalWatcherFlag = (filePath) => {
        fileTree?.clearExternalModification?.(filePath);
    };
    function sessionsFor(filePath) {
        const sessions = new Set([documentSessions]);
        for (const context of getAdditionalFileContexts()) {
            if (normalizeFsPath(context?.path) === normalizeFsPath(filePath)) {
                sessions.add(context.documentSessions);
            }
        }
        return sessions;
    }

    // 检测和延迟刷新之间也可能发生输入。后台文档只能从模型判断，不能跟着前台编辑器走。
    function protectUnsavedChanges(path) {
        const isCurrent = normalizeFsPath(getCurrentFile()) === path;
        const mode = getActiveViewMode();
        const editor = mode === 'markdown' ? getEditor() : getCodeEditor?.();
        if (documentRegistry?.isDirty?.(path) || documentRegistry?.getCachedEntry?.(path)?.hasChanges
            || (isCurrent && normalizeFsPath(editor?.currentFile) === path && editor?.hasUnsavedChanges?.())) {
            for (const session of sessionsFor(path)) {
                const pending = session?.getExternalConflict?.(path);
                if (!pending || pending.source === 'file-watcher') {
                    session?.markExternalConflict?.(path, { source: 'file-watcher' });
                }
            }
            return true;
        }
        return false;
    }

    // 文件与父目录可能先后通知同一变更。只有最新一次读取能更新状态，
    // 期间发生本地保存、切换模型或关闭工作区时，旧结果一律失效。
    async function handleChange(path) {
        const model = documentRegistry?.getDocument?.(path);
        clearTimeout(fileRefreshTimers.get(path));
        fileRefreshTimers.delete(path);
        checks.delete(path);
        const dirty = protectUnsavedChanges(path);
        if (!canVerify(model)) {
            if (!dirty) scheduleFileRefresh(path);
            return;
        }
        const pending = new Map();
        for (const session of sessionsFor(path)) {
            const conflict = session?.getExternalConflict?.(path);
            if (conflict?.source === 'file-watcher') pending.set(session, conflict);
        }
        const check = compareSavedFile(fileService, path, model);
        checks.set(path, check);
        const result = await check;
        if (checks.get(path) !== check) return;
        checks.delete(path);
        if (documentRegistry.getDocument(path) !== model || result === 'stale') return;
        if (result === 'same') {
            for (const [session, conflict] of pending) {
                if (session.getExternalConflict(path) === conflict) session.clearExternalConflict(path);
            }
            clearLocalWatcherFlag(path);
        } else if (!protectUnsavedChanges(path)) {
            scheduleFileRefresh(path);
        }
    }

    function handleFolderWatcherEvent(watchedPath, event) {
        if (!fileTree) return;

        // watchedPath 现在可能是 root 或任意已展开子目录（recursive:false per-folder watch）
        const normalizedWatched = normalizeFsPath(watchedPath);
        if (!normalizedWatched) return;

        const eventPaths = Array.isArray(event?.paths) ? event.paths.map(normalizeFsPath) : [];
        // 受影响的目录集合：每个 event path 的父目录（mkdir / rm 在该父目录下发生）。
        // 老逻辑无脑 refresh root，root.entries 没变时签名命中跳过 → 子目录里的 mkdir 不刷新。
        const dirsToRefresh = new Set();

        if (eventPaths.length === 0) {
            dirsToRefresh.add(normalizedWatched);
        }

        eventPaths.forEach((changedPath) => {
            if (!changedPath) return;
            // 把发生变化路径的父目录加入待刷新集合
            const parentDir = normalizeFsPath(dirname(changedPath));
            if (parentDir) dirsToRefresh.add(parentDir);

            if (shouldIgnoreLocalWrite(changedPath)) {
                clearLocalWatcherFlag(changedPath);
                return;
            }
            if (fileTree?.isFileOpen?.(changedPath)) void handleChange(changedPath);
        });

        // 触发各父目录的 refresh —— refreshFolder 内部会判断是 root 还是子节点，
        // 走对应的刷新路径
        dirsToRefresh.forEach((dirPath) => scheduleFolderRefresh(dirPath));
    }

    function handleFileWatcherEvent(filePath) {
        const normalizedPath = normalizeFsPath(filePath);
        if (!normalizedPath) return;
        if (shouldIgnoreLocalWrite(normalizedPath)) {
            clearLocalWatcherFlag(normalizedPath);
            return;
        }

        return handleChange(normalizedPath);
    }

    // 接收 root 或任意已展开子目录路径。refreshFolder 内部按 isRootPath 决定走哪条
    // 刷新路径，子目录通过 querySelector(`.tree-folder[data-path="..."]`) 找到对应节点。
    function scheduleFolderRefresh(folderPath) {
        const normalizedPath = normalizeFsPath(folderPath);
        if (!normalizedPath) return;

        const existing = folderRefreshTimers.get(normalizedPath);
        if (existing) {
            clearTimeout(existing);
        }

        const timer = setTimeout(async () => {
            folderRefreshTimers.delete(normalizedPath);

            try {
                await fileTree.refreshFolder(normalizedPath);
            } catch (error) {
                console.error('刷新目录失败:', error);
            }
        }, 100);

        folderRefreshTimers.set(normalizedPath, timer);
    }

    function scheduleFileRefresh(filePath) {
        const normalizedPath = normalizeFsPath(filePath);
        if (!normalizedPath) return;

        const existing = fileRefreshTimers.get(normalizedPath);
        if (existing) {
            clearTimeout(existing);
        }

        const timer = setTimeout(async () => {
            fileRefreshTimers.delete(normalizedPath);
            if (shouldIgnoreLocalWrite(normalizedPath) || protectUnsavedChanges(normalizedPath)) return;
            const currentFilePath = normalizeFsPath(getCurrentFile());
            const additionalContext = getAdditionalFileContexts().find(context => {
                return normalizeFsPath(context?.path) === normalizedPath;
            });
            const isTrackedOpenFile = typeof fileTree?.isFileOpen === 'function'
                ? fileTree.isFileOpen(normalizedPath)
                : false;
            const isActiveFile = currentFilePath === normalizedPath;

            if (!isTrackedOpenFile && !isActiveFile && !additionalContext) {
                documentRegistry.clearEntry(normalizedPath);
                return;
            }

            if (additionalContext?.reload) {
                try {
                    await additionalContext.reload(normalizedPath);
                } catch (error) {
                    console.error('刷新附加 Pane 文件失败:', error);
                }
                return;
            }

            if (!isActiveFile) {
                documentRegistry.clearEntry(normalizedPath);
                return;
            }

            try {
                await scheduleLoadFile(normalizedPath);
            } catch (error) {
                console.error('刷新文件失败:', error);
            }
        }, 50);

        fileRefreshTimers.set(normalizedPath, timer);
    }

    function cleanup() {
        checks.clear();
        folderRefreshTimers.forEach((timer) => clearTimeout(timer));
        folderRefreshTimers.clear();
        fileRefreshTimers.forEach((timer) => clearTimeout(timer));
        fileRefreshTimers.clear();
    }

    return {
        handleFolderWatcherEvent,
        handleFileWatcherEvent,
        cleanup,
    };
}
