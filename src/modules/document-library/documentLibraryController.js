/** 文档工作区协调器：订阅现有生命周期，文档历史不承担 tab 或正文管理。 */
import { DocumentHistory } from './DocumentHistory.js';
import { DocumentLibraryView } from './DocumentLibraryView.js';
import { buildDocumentLibraryEntries } from './documentLibraryModel.js';
import { t } from '../../i18n/index.js';
import { DocumentTitleReader } from './documentTitle.js';
import { getViewModeForPath } from '../../utils/fileTypeUtils.js';
import { DocumentLibraryContextMenu } from './DocumentLibraryContextMenu.js';
import { createDocumentContextActions } from './documentLibraryActions.js';
import { getPathIdentityKey } from '../../utils/pathUtils.js';
import { getDocumentCloseTarget, isEditorial, openLibraryDocument } from './documentNavigation.js';
import { isMissingDocumentError, pruneMissingDocuments } from './documentAvailability.js';
import { createDocumentRemovalAction } from './documentRemoval.js';
/** 创建 Editorial 文档导航，皮肤切换时保留文档历史。 */
export function createDocumentLibraryController({ host, documentManager, fileService, recentFilesService, fileTree,
    documentRegistry, untitledFileManager, handleFileSelect, handleTabClose, getCurrentPath, saveDocument,
    executeCommand, history = new DocumentHistory() }) {
    let disposed = false;
    let navigation;
    let frame = null;
    let titleTimer = null;
    let availabilityCheck = null;
    let refreshAfterDrag = false;
    const pendingEdits = new Set();

    /** 优先使用编辑器模型中的最新正文，后台磁盘读取不创建编辑器或文档会话。 */
    const memoryContent = path => {
        const content = documentRegistry?.getDocument?.(path)?.getContent?.();
        if (typeof content === 'string') return content;
        if (path.startsWith('untitled://')) return untitledFileManager?.getContent?.(path) || '';
        return null;
    };
    const titleReader = new DocumentTitleReader({
        /** 优先读取内存正文，其次读取用于提取标题的本地文本。 */
        readContent: async path => {
            const content = memoryContent(path);
            if (content !== null) return content;
            if (!['markdown', 'code'].includes(getViewModeForPath(path))) return '';
            const metadata = await fileService.metadata(path);
            if (metadata.file_size > 2 * 1024 * 1024) return null;
            return fileService.readText(path);
        },
        onTitle: (path, title) => { history.setTitle(path, title); refresh(); },
    });

    /** 磁盘记录与当前临时文档的联合视图。 */
    const entries = (records = history.list()) => {
        const documents = documentManager.getOpenDocuments();
        const active = documentManager.getActiveDocument();
        if (active && !documents.some(doc => doc.path === active.path)) documents.push(active);
        return buildDocumentLibraryEntries({ records, openDocuments: documents, activePath: active?.path,
            titles: titleReader.titles, excerpts: titleReader.excerpts });
    };

    /** 合并生命周期事件导致的重复重绘。 */
    const refresh = () => {
        if (disposed || !navigation || frame !== null || !isEditorial()) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            if (isEditorial()) {
                if (view.isDragging()) {
                    refreshAfterDrag = true;
                    return;
                }
                refreshAfterDrag = false;
                const records = history.list();
                const all = entries(records);
                // 已打开的文稿交给共享的文稿列表，原目录只显示其余磁盘文稿。
                view.render(all.filter(entry => !entry.open));
                navigation.syncLibrary(all);
                // 已有标题的历史文稿在靠近可见区域时再读摘录。
                for (const entry of all) {
                    if (!entry.temporary && (entry.open || !entry.title)) titleReader.ensure(entry.path);
                }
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
        if (disposed || !isEditorial() || availabilityCheck) return availabilityCheck;
        availabilityCheck = pruneMissingDocuments({ history,
            readMetadata: path => fileService.metadata(path), shouldKeep: hasUnsavedContent,
            isCurrent: () => !disposed,
        }).finally(() => { availabilityCheck = null; });
        return availabilityCheck;
    };

    /** 点击沿用文件夹的打开策略；点击期间确认文件缺失时立即清理其历史入口。 */
    const select = async path => {
        view.setStatus();
        try {
            if (!path.startsWith('untitled://')) await fileService.metadata(path);
            return await openLibraryDocument(path, { fileTree, handleFileSelect, getCurrentPath });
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

    /** 预览与固定草稿分别走原有关闭流程，沿用保存确认和文档资源释放。 */
    const close = (path, options) => handleTabClose(getDocumentCloseTarget(path, documentManager.getDocumentByPath(path)), options);
    /** 打开的文档沿用生命周期真源，不能把后台正文缓存误当作打开状态。 */
    const isOpen = path => Boolean(documentManager.getDocumentByPath(path))
        || getPathIdentityKey(getCurrentPath()) === getPathIdentityKey(path);
    const remove = createDocumentRemovalAction({ getEntries: entries,
        getCurrentPath, isOpen, close, select,
        removeRecord: path => history.remove(path) });
    const view = new DocumentLibraryView(host, {
        readPreview: path => titleReader.ensure(path),
        finishDrag: drop => {
            if (drop) history.reorder(drop.source, drop.target, drop.position);
            if (refreshAfterDrag) refresh();
        },
        select,
        remove: path => remove(path).catch(error => { view.setStatus(error?.message || t('documentLibrary.openFailed')); }),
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
        if (event.type === 'rename') {
            history.rename(event.oldPath, event.newPath);
            const content = memoryContent(event.newPath);
            if (content !== null) titleReader.update(event.newPath, content);
        }
        if (event.path && (['open', 'activate'].includes(event.type) || (event.type === 'dirty' && event.dirty))) {
            history.touch(event.path, {
                preserveExisting: event.type === 'open' && !event.document?.active,
                previewReturnPath: event.document?.previewReturnPath,
            });
            const content = memoryContent(event.path);
            if (content !== null) titleReader.update(event.path, content);
        }
        if (event.type === 'close' || event.type === 'rename') {
            const path = event.type === 'rename' ? event.oldPath : event.path;
            pendingEdits.delete(path);
            titleReader.titles.delete(path);
            titleReader.excerpts.delete(path);
        }
        refresh();
    });

    /** 编辑、重载和保存会更新标题；防抖避免每次输入都写文档索引。 */
    const unsubscribeContent = documentRegistry?.subscribe?.(({ path, event }) => {
        if (!['content', 'reload', 'saved'].includes(event?.type)) return;
        // 自动顺序随保存更新，手动调整过的列表保留用户指定的位置。
        history.recordSave(path, event);
        pendingEdits.add(path);
        clearTimeout(titleTimer);
        titleTimer = setTimeout(() => {
            for (const editedPath of pendingEdits) {
                const content = memoryContent(editedPath);
                if (content !== null) titleReader.update(editedPath, content);
            }
            pendingEdits.clear();
        }, 240);
    });

    /** 文稿库只在 Editorial 的文件页中显示，皮肤切换不清空历史。 */
    const syncProfile = () => {
        contextMenu.hideMenu();
        if (!isEditorial()) {
            view.cancelRename?.();
            view.cancelDrag();
        }
        host.hidden = !isEditorial();
        refresh();
        void checkAvailability();
    };
    document.addEventListener('workspace-profile-changed', syncProfile);
    window.addEventListener('focus', checkAvailability);
    syncProfile();
    return {
        /** 导航在工作区恢复后才挂载，首次同步必须包含已经读入的标题。 */
        bindNavigation(controller) {
            navigation = controller;
            refresh();
        },
        /** 关闭临时预览时恢复来源，关闭正式文档时继续走侧栏移除事务。 */
        async closeActiveDocument() {
            const active = documentManager.getActiveDocument();
            if (!active?.previewReturnPath) return remove();
            await close(active.path, { suppressFallback: true });
            if (!getCurrentPath()) return select(active.previewReturnPath);
            return false;
        },
        /** 提供 Editorial 额外的历史文稿全文搜索范围。 */
        getSavedPaths: () => history.list().map(record => record.path),
        /** 释放生命周期订阅和延迟刷新。 */
        destroy() {
            disposed = true;
            if (frame !== null) cancelAnimationFrame(frame);
            clearTimeout(titleTimer);
            titleReader.destroy();
            unsubscribeDocuments();
            unsubscribeHistory();
            unsubscribeContent?.();
            document.removeEventListener('workspace-profile-changed', syncProfile);
            window.removeEventListener('focus', checkAvailability);
            contextMenu.dispose();
            view.destroy();
        },
    };
}
