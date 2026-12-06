/** 文档工作区协调器：订阅现有生命周期，文档历史不承担 tab 或正文管理。 */
import { DocumentHistory } from './DocumentHistory.js';
import { DocumentLibraryView } from './DocumentLibraryView.js';
import { buildDocumentLibraryEntries } from './documentLibraryModel.js';
import { COMMAND_IDS } from '../../core/commands/commandIds.js';
import { t } from '../../i18n/index.js';
import { DocumentTitleReader } from './documentTitle.js';
import { getViewModeForPath } from '../../utils/fileTypeUtils.js';
import { DocumentLibraryContextMenu } from './DocumentLibraryContextMenu.js';
import { createDocumentContextActions } from './documentLibraryActions.js';
import { getPathIdentityKey } from '../../utils/pathUtils.js';
import { getDocumentCloseTarget, isDocumentWorkspace } from './documentNavigation.js';
import { isMissingDocumentError, pruneMissingDocuments } from './documentAvailability.js';
import { createDocumentRemovalAction } from './documentRemoval.js';
import { findDocumentBodyMatches } from './documentLibrarySearch.js';

const SEARCH_DEBOUNCE_MS = 180;

/** 创建 Editorial 文档导航，皮肤切换时保留历史和搜索输入。 */
export function createDocumentLibraryController({ host, documentManager, fileService, recentFilesService, fileTree,
    documentRegistry, untitledFileManager, editorRegistry, handleFileSelect, handleTabClose, getCurrentPath,
    getActiveViewMode, saveDocument,
    executeCommand, history = new DocumentHistory() }) {
    let query = '';
    let disposed = false;
    let frame = null;
    let titleTimer = null;
    let availabilityCheck = null;
    let refreshAfterDrag = false;
    let bodySearch = null;
    let highlightRequest = 0;
    let highlightedResult = null;
    const pendingEdits = new Set();
    const isWriting = isDocumentWorkspace;

    /** 优先使用编辑器模型中的最新正文，后台磁盘读取不创建编辑器或文档会话。 */
    const memoryContent = path => {
        const content = documentRegistry?.getDocument?.(path)?.getContent?.();
        if (typeof content === 'string') return content;
        if (path.startsWith('untitled://')) return untitledFileManager?.getContent?.(path) || '';
        return null;
    };
    /** 标题和正文搜索沿用相同的本地文本读取范围与文件大小限制。 */
    const readSavedContent = async (path, options) => {
        if (!['markdown', 'code'].includes(getViewModeForPath(path))) return '';
        const metadata = await fileService.metadata(path);
        if (metadata.file_size > 2 * 1024 * 1024) return '';
        return fileService.readText(path, options);
    };
    const titleReader = new DocumentTitleReader({
        readContent: path => memoryContent(path) ?? readSavedContent(path),
        onTitle: (path, title) => { history.setTitle(path, title); refresh(); },
    });

    /** 当前编辑器内容优先，已删除的未保存文字不会命中磁盘旧版本。 */
    const matchesBody = (path, needle) => {
        const content = memoryContent(path);
        if (content !== null) return content.toLocaleLowerCase().includes(needle);
        return bodySearch?.needle === needle && bodySearch.matches.has(getPathIdentityKey(path));
    };

    /** 磁盘记录与当前临时文档的联合视图。 */
    const entries = (searchQuery = query, records = history.list()) => {
        const documents = documentManager.getOpenDocuments();
        const active = documentManager.getActiveDocument();
        if (active && !documents.some(doc => doc.path === active.path)) documents.push(active);
        return buildDocumentLibraryEntries({ records, openDocuments: documents, activePath: active?.path,
            titles: titleReader.titles, query: searchQuery, matchesBody });
    };

    /** 输入、搜索范围或工作区变化后丢弃过期查询。 */
    const stopBodySearch = () => {
        if (!bodySearch) return;
        clearTimeout(bodySearch.timer);
        bodySearch.controller.abort();
        bodySearch = null;
    };

    /** 只在关键词或文档范围变化时启动查询，排序和标题刷新复用当前结果。 */
    const updateBodySearch = records => {
        const needle = query.trim().toLocaleLowerCase();
        const paths = records.map(record => record.path);
        if (bodySearch?.needle === needle && paths.length === bodySearch.paths.size
            && paths.every(path => bodySearch.paths.has(path))) return;
        stopBodySearch();
        if (!needle || !paths.length) return;

        const controller = new AbortController();
        const search = { needle, controller, paths: new Set(paths), matches: new Set(), pending: true };
        bodySearch = search;
        search.timer = setTimeout(async () => {
            const matches = await findDocumentBodyMatches(paths, needle,
                path => readSavedContent(path, { requestAuthorization: false }), controller.signal);
            if (controller.signal.aborted) return;
            search.matches = matches;
            search.pending = false;
            refresh();
        }, SEARCH_DEBOUNCE_MS);
    };

    /** 合并生命周期事件导致的重复重绘，避免重建搜索框。 */
    const refresh = () => {
        if (disposed || frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            if (isWriting()) {
                const records = history.list();
                updateBodySearch(records);
                if (view.isDragging()) {
                    refreshAfterDrag = true;
                    return;
                }
                refreshAfterDrag = false;
                view.render(entries(query, records), query.trim(), bodySearch?.pending);
                for (const record of records) titleReader.ensure(record.path, record.title);
                for (const doc of documentManager.getOpenDocuments()) {
                    if (doc.path.startsWith('untitled://') && !titleReader.titles.has(doc.path)) {
                        titleReader.update(doc.path, memoryContent(doc.path) || '');
                    }
                }
            }
        });
    };

    /** 尚未保存的内存内容必须保留入口，即使文件已在外部被删除。 */
    const hasUnsavedContent = path => Boolean(documentRegistry?.getDocument?.(path)?.dirty
        || documentManager.getDocumentByPath(path)?.dirty);

    /** 恢复、返回窗口及切换模式时清理失效历史，重复触发共享同一次校验。 */
    const checkAvailability = () => {
        if (disposed || !isWriting() || availabilityCheck) return availabilityCheck;
        availabilityCheck = pruneMissingDocuments({ history,
            readMetadata: path => fileService.metadata(path), shouldKeep: hasUnsavedContent,
            isCurrent: () => !disposed,
        }).finally(() => { availabilityCheck = null; });
        return availabilityCheck;
    };

    /** 点击直接替换主栏内容；点击期间确认文件缺失时立即清理其历史入口。 */
    const select = async path => {
        view.setStatus();
        try {
            if (!path.startsWith('untitled://')) await fileService.metadata(path);
            await handleFileSelect(path);
            // 导航可能被旧文档保存失败阻止；检查最终路径，不能误保存当前另一篇文档。
            return getPathIdentityKey(getCurrentPath()) === getPathIdentityKey(path);
        } catch (error) {
            if (isMissingDocumentError(error)) {
                if (!hasUnsavedContent(path)) history.remove(path);
                view.setStatus(t('documentLibrary.missing'));
                return false;
            }
            view.setStatus(error?.message || t('documentLibrary.openFailed'));
            return false;
        }
    };

    /** 清除侧栏上一次结果创建的高亮，保留编辑器内搜索。 */
    const clearResultHighlight = () => {
        highlightedResult?.editor.clearNavigationHighlight?.();
        highlightedResult = null;
    };

    /** 文档和滚动状态就绪后，只对仍有效的侧栏点击标记正文。 */
    const selectResult = async path => {
        const request = ++highlightRequest;
        const term = query.trim();
        clearResultHighlight();
        if (!await select(path) || !term) return;
        const key = getPathIdentityKey(path);
        requestAnimationFrame(() => {
            if (disposed || request !== highlightRequest || !isWriting()
                || getPathIdentityKey(getCurrentPath()) !== key) return;
            const mode = getActiveViewMode?.();
            const editor = mode === 'markdown' ? editorRegistry?.getMarkdownEditor()
                : mode === 'code' ? editorRegistry?.getCodeEditor() : null;
            if (editor?.highlightTextMatches(term)) highlightedResult = { editor, key };
        });
    };
    /** 预览与固定草稿分别走原有关闭流程，沿用保存确认和文档资源释放。 */
    const close = (path, options) => handleTabClose(getDocumentCloseTarget(path, documentManager.getDocumentByPath(path)), options);
    /** 打开的文档沿用生命周期真源，不能把后台正文缓存误当作打开状态。 */
    const isOpen = path => Boolean(documentManager.getDocumentByPath(path))
        || getPathIdentityKey(getCurrentPath()) === getPathIdentityKey(path);
    const remove = createDocumentRemovalAction({ getEntries: entries, getAllEntries: () => entries(''),
        getCurrentPath, isOpen, close, select,
        removeRecord: path => history.remove(path) });
    const view = new DocumentLibraryView(host, {
        new: () => executeCommand(COMMAND_IDS.DOCUMENT_NEW_UNTITLED),
        open: () => executeCommand(COMMAND_IDS.APP_OPEN_FILE),
        fullSearch: () => executeCommand(COMMAND_IDS.WORKSPACE_SEARCH),
        filter: value => {
            query = value;
            highlightRequest += 1;
            clearResultHighlight();
            refresh();
        },
        finishDrag: drop => {
            if (drop) history.reorder(drop.source, drop.target, drop.position);
            if (refreshAfterDrag) refresh();
        },
        select: selectResult,
        remove: path => remove(path).catch(error => { view.setStatus(error?.message || t('documentLibrary.openFailed')); }),
        close,
    });
    const contextMenu = new DocumentLibraryContextMenu({
        container: host,
        onAction: createDocumentContextActions({ select, saveDocument, history, fileTree, fileService, executeCommand,
            close, remove,
            requestName: filename => view.requestName(filename) }),
        onError: error => view.setStatus(error?.code === 'document-name-exists'
            ? t('documentLibrary.duplicateFilename') : error?.message || t('documentLibrary.openFailed')),
    });
    const unsubscribeHistory = history.subscribe(({ persisted }) => {
        if (!persisted) view.setStatus(t('documentLibrary.storageFailed'));
        refresh();
    });
    history.migrateRecent(recentFilesService?.getRecentFiles?.(Number.MAX_SAFE_INTEGER) || []);

    /** 恢复打开的文件补入历史，但保留已知的最近使用时间。 */
    for (const doc of documentManager.getOpenDocuments()) {
        history.touch(doc.path, { preserveExisting: true, previewReturnPath: doc.previewReturnPath });
    }

    /** 文档打开、编辑、重命名与关闭都由既有管理器提供，临时路径不会持久化。 */
    const unsubscribeDocuments = documentManager.subscribe(event => {
        if (event.type === 'activate' && highlightedResult
            && highlightedResult.key !== getPathIdentityKey(event.path)) clearResultHighlight();
        if (event.type === 'rename') history.rename(event.oldPath, event.newPath);
        if (event.path && (['open', 'activate'].includes(event.type) || (event.type === 'dirty' && event.dirty))) {
            history.touch(event.path, {
                preserveExisting: event.type === 'open' && !event.document?.active,
                previewReturnPath: event.document?.previewReturnPath,
            });
            const content = memoryContent(event.path);
            if (content !== null) titleReader.update(event.path, content);
        }
        if (event.type === 'close' && event.path.startsWith('untitled://')) titleReader.titles.delete(event.path);
        refresh();
    });

    /** 编辑、重载和保存会更新标题；防抖避免每次输入都写文档索引。 */
    const unsubscribeContent = documentRegistry?.subscribe?.(({ path, event }) => {
        if (!['content', 'reload', 'saved'].includes(event?.type)) return;
        // 自动顺序随保存更新，手动调整过的列表保留用户指定的位置。
        history.recordSave(path, event);
        if (event.type === 'reload' || (event.type === 'saved' && event.contentChanged)) stopBodySearch();
        pendingEdits.add(path);
        clearTimeout(titleTimer);
        titleTimer = setTimeout(() => {
            for (const editedPath of pendingEdits) {
                const content = memoryContent(editedPath);
                if (content !== null) titleReader.update(editedPath, content);
            }
            pendingEdits.clear();
            if (query.trim()) refresh();
        }, 240);
    });

    /** 返回窗口时重新搜索磁盘，反映其他程序写入的正文。 */
    const onWindowFocus = () => {
        if (!isWriting()) return;
        stopBodySearch();
        refresh();
        void checkAvailability();
    };

    /** 文档模式切换与文件夹模式使用独立视图，隐藏的文件树仍负责已有文件导航。 */
    const syncProfile = () => {
        contextMenu.hideMenu();
        if (!isWriting()) {
            highlightRequest += 1;
            clearResultHighlight();
            stopBodySearch();
            view.cancelRename?.();
            view.cancelDrag();
        }
        host.hidden = !isWriting();
        refresh();
        void checkAvailability();
    };
    document.addEventListener('workspace-profile-changed', syncProfile);
    window.addEventListener('focus', onWindowFocus);
    syncProfile();
    return {
        /** 关闭临时预览时恢复来源，关闭正式文档时继续走侧栏移除事务。 */
        async closeActiveDocument() {
            const active = documentManager.getActiveDocument();
            if (!active?.previewReturnPath) return remove();
            await close(active.path, { suppressFallback: true });
            if (!getCurrentPath()) return select(active.previewReturnPath);
            return false;
        },
        /** 提供文档模式全文搜索范围，不再遍历旧工作区目录。 */
        getSavedPaths: () => history.list().map(record => record.path),
        /** 释放生命周期订阅和延迟刷新。 */
        destroy() {
            disposed = true;
            if (frame !== null) cancelAnimationFrame(frame);
            clearTimeout(titleTimer);
            clearResultHighlight();
            stopBodySearch();
            titleReader.destroy();
            unsubscribeDocuments();
            unsubscribeHistory();
            unsubscribeContent?.();
            document.removeEventListener('workspace-profile-changed', syncProfile);
            window.removeEventListener('focus', onWindowFocus);
            contextMenu.dispose();
            view.destroy();
        },
    };
}
