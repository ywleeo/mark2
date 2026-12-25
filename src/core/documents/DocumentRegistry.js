/**
 * DocumentRegistry —— 文档注册表,替代 fileSession。
 *
 * 职责:
 *   - 对文本类文件(markdown/code)创建 DocumentModel,作为内容/dirty 的真源。
 *   - 对二进制/不可编辑文件(spreadsheet/pdf/docx/pptx/media/image)维持轻量 cache。
 *   - 兼容 fileSession 的 API 形状,作为原地替换,调用方无需改动。
 *
 * 设计要点:
 *   - dirty 永远从 DocumentModel 的 revision 状态机派生；编辑器只提交内容快照。
 *   - saveCurrentEditorContentToCache 只是把编辑器内部状态同步到 Document,
 *     并保留原 fileSession 的行为语义(未变更时不写入内容)。
 */

import { parseCsvToSpreadsheetData } from '../../utils/csvParser.js';
import { basename } from '../../utils/pathUtils.js';
import { DocumentModel } from './DocumentModel.js';

const UTF8_ERROR_SNIPPETS = ['valid utf-8', 'invalid utf-8', 'utf8 error'];
const TEXT_VIEW_MODES = new Set(['markdown', 'code']);

function isLikelyBinaryReadError(error) {
    if (!error) return false;
    const message = typeof error === 'string' ? error : (error.message || error.error || '');
    if (!message) return false;
    const normalized = message.toLowerCase();
    return UTF8_ERROR_SNIPPETS.some(snippet => normalized.includes(snippet));
}

function snapshotFromDocument(doc) {
    if (!doc) return null;
    return {
        content: doc.getContent(),
        originalContent: doc.getOriginalContent(),
        hasChanges: doc.dirty,
        viewMode: doc.viewMode,
        modifiedTime: doc.getModifiedTime() || null,
        revision: doc.getRevision(),
        persistedRevision: doc.getPersistedRevision(),
        saveState: doc.getSaveState(),
    };
}

export function createDocumentRegistry({
    fileService,
    readFile,
    readSpreadsheet,
    readBinaryBase64,
    getViewModeForPath,
    isCsvFilePath,
    logger,
}) {
    if (typeof getViewModeForPath !== 'function') {
        throw new Error('createDocumentRegistry 需要 getViewModeForPath');
    }
    const readText = fileService?.readText || readFile;
    const readSpreadsheetFn = fileService?.readSpreadsheet || readSpreadsheet;
    const readBinaryBase64Fn = fileService?.readBinaryBase64 || readBinaryBase64;

    if (typeof readText !== 'function') throw new Error('createDocumentRegistry 需要 readText');
    if (typeof readSpreadsheetFn !== 'function') throw new Error('createDocumentRegistry 需要 readSpreadsheet');
    if (typeof readBinaryBase64Fn !== 'function') throw new Error('createDocumentRegistry 需要 readBinaryBase64');

    /** @type {Map<string, DocumentModel>} */
    const documents = new Map();
    const documentUnsubscribers = new Map();
    /** @type {Map<string, Set<string>>} */
    const documentLeases = new Map();
    const listeners = new Set();
    /** @type {Map<string, { content: any, hasChanges: boolean, viewMode: string, modifiedTime: number|null, error?: any }>} */
    const nonTextCache = new Map();

    /** 注册 DocumentModel，并把模型事件转发给注册表订阅者。 */
    function registerDocumentModel(path, doc) {
        documentUnsubscribers.get(path)?.();
        documents.set(path, doc);
        const unsubscribe = doc.subscribe(event => {
            const payload = { path: doc.uri, event, document: doc };
            for (const listener of listeners) {
                try {
                    listener(payload);
                } catch (error) {
                    console.error('[DocumentRegistry] listener 异常:', error);
                }
            }
        });
        documentUnsubscribers.set(path, unsubscribe);
        return doc;
    }

    /** 移除 DocumentModel 及其事件订阅。 */
    function removeDocumentModel(path) {
        documentUnsubscribers.get(path)?.();
        documentUnsubscribers.delete(path);
        documents.delete(path);
    }

    async function fetchModifiedTime(path) {
        if (!path || typeof fileService?.metadata !== 'function') return null;
        try {
            const metadata = await fileService.metadata(path);
            return metadata?.modified_time ?? null;
        } catch {
            return null;
        }
    }

    /**
     * 将当前活跃编辑器的内容与 dirty 同步到对应 DocumentModel。
     * 保留原 fileSession.saveCurrentEditorContentToCache 的行为语义。
     */
    function saveCurrentEditorContentToCache({
        currentFile,
        activeViewMode,
        editor,
        codeEditor,
    }) {
        if (!currentFile) return;

        const defaultViewMode = getViewModeForPath(currentFile);
        const viewModeToStore = defaultViewMode === 'markdown' ? 'markdown' : activeViewMode;
        let content = null;
        let originalContent;
        let hasChanges = false;

        // 关键守卫：编辑器实例必须确实装载着 currentFile 且不在加载中，
        // 否则我们读到的是其他 tab 残留 / 加载中的半成品 DOM，会把错误内容写入 DocumentModel。
        // 这里 silently 跳过即可——真实属于 currentFile 的 saveCache 调用一定会随后到来。
        if (activeViewMode === 'markdown' && editor) {
            if (editor.currentFile !== currentFile) return;
            if (typeof editor.isLoading === 'function' && editor.isLoading()) return;
            content = editor.getMarkdown();
            originalContent = editor.originalMarkdown;
            hasChanges = editor.hasUnsavedChanges();
        } else if (activeViewMode === 'code' && codeEditor) {
            if (codeEditor.currentFile !== currentFile) return;
            if (typeof codeEditor.isLoading === 'function' && codeEditor.isLoading()) return;
            // saveCache 是编辑器内存快照，不是落盘保存。这里必须保留 CodeMirror 原文，
            // 否则自动保存/视图切换会把尾部空行等用户输入过早规范化，造成内容跳动。
            content = codeEditor.getValue();
            hasChanges = codeEditor.hasUnsavedChanges();
        }

        if (content === null) return;

        const resolvedViewMode = TEXT_VIEW_MODES.has(viewModeToStore) ? viewModeToStore : 'code';
        let doc = documents.get(currentFile);
        if (!doc) {
            doc = new DocumentModel({
                uri: currentFile,
                viewMode: resolvedViewMode,
                content: typeof originalContent === 'string' ? originalContent : content,
            });
            registerDocumentModel(currentFile, doc);
        }
        doc.applyEditorSnapshot({
            content,
            originalContent,
            dirty: hasChanges,
        });
    }

    async function getFileContent(filePath, options = {}) {
        const { skipCache = false } = options;
        const initialModel = documents.get(filePath);
        const initialRevision = initialModel?.getRevision();
        // 文本编辑器可能同时绑定同一个 DocumentModel。强制刷新和 mtime 变化时
        // 必须原地 reload，不能替换对象，否则另一 Pane 会继续持有失联的旧模型。
        let documentToReload = null;

        if (!skipCache) {
            const doc = documents.get(filePath);
            if (doc && TEXT_VIEW_MODES.has(doc.viewMode)) {
                // 未 dirty 时校验磁盘 mtime;与 fileSession 行为一致。
                if (!doc.dirty) {
                    const latest = await fetchModifiedTime(filePath);
                    if (latest !== null) {
                        const cachedMt = doc.getModifiedTime();
                        if (!cachedMt || cachedMt !== latest) {
                            documentToReload = doc;
                        }
                    }
                }
                if (!documentToReload) {
                    const defaultViewMode = getViewModeForPath(filePath);
                    if (defaultViewMode === 'markdown' && doc.viewMode !== 'markdown') {
                        doc.viewMode = 'markdown';
                    }
                    return snapshotFromDocument(doc);
                }
            }
            const cached = nonTextCache.get(filePath);
            if (cached) {
                const latest = await fetchModifiedTime(filePath);
                if (latest === null || latest === cached.modifiedTime) {
                    return { ...cached };
                }
                nonTextCache.delete(filePath);
            }
        } else {
            const existingDocument = documents.get(filePath);
            if (existingDocument && TEXT_VIEW_MODES.has(existingDocument.viewMode)) {
                documentToReload = existingDocument;
            } else {
                removeDocumentModel(filePath);
            }
            nonTextCache.delete(filePath);
        }

        const viewMode = getViewModeForPath(filePath);
        const modifiedTime = await fetchModifiedTime(filePath);

        try {
            if (viewMode === 'spreadsheet') {
                let workbook;
                if (isCsvFilePath && isCsvFilePath(filePath)) {
                    const csvText = await readText(filePath);
                    workbook = parseCsvToSpreadsheetData(csvText, basename(filePath) || 'Sheet1');
                } else {
                    workbook = await readSpreadsheetFn(filePath);
                }
                const entry = {
                    content: workbook,
                    hasChanges: false,
                    viewMode,
                    modifiedTime,
                };
                nonTextCache.set(filePath, entry);
                return { ...entry };
            }
            if (viewMode === 'pdf' || viewMode === 'docx' || viewMode === 'pptx') {
                const base64 = await readBinaryBase64Fn(filePath);
                const entry = {
                    content: base64,
                    hasChanges: false,
                    viewMode,
                    modifiedTime,
                };
                nonTextCache.set(filePath, entry);
                return { ...entry };
            }
            if (viewMode === 'media') {
                const entry = {
                    content: null,
                    hasChanges: false,
                    viewMode,
                    modifiedTime,
                };
                nonTextCache.set(filePath, entry);
                return { ...entry };
            }
            if (viewMode === 'embed') {
                // 嵌入渲染类型当文本读(供源码视图),但保持 viewMode='embed',
                // 不落到下面 TEXT_VIEW_MODES 的兜底('code')而被当成源码打开
                const embedText = await readText(filePath);
                const entry = {
                    content: embedText,
                    hasChanges: false,
                    viewMode,
                    modifiedTime,
                };
                nonTextCache.set(filePath, entry);
                return { ...entry };
            }

            const content = await readText(filePath);
            // 读取 mtime 和正文期间，另一个编辑窗格可能已经提交了新输入。
            const latestModel = documents.get(filePath);
            if (latestModel && (latestModel !== initialModel || latestModel.getRevision() !== initialRevision)) {
                if (latestModel.dirty && content !== latestModel.getOriginalContent()) {
                    options.onExternalConflict?.(filePath);
                }
                return snapshotFromDocument(latestModel);
            }
            const resolvedViewMode = TEXT_VIEW_MODES.has(viewMode) ? viewMode : 'code';
            if (documentToReload) {
                documentToReload.viewMode = resolvedViewMode;
                // A delayed watcher event can arrive after our own save. Replacing
                // an identical document would map the live editor's undo steps away.
                if (!documentToReload.dirty && content === documentToReload.getContent()) {
                    documentToReload.updateModifiedTime(modifiedTime);
                } else {
                    documentToReload.reloadFromDisk(content, modifiedTime || 0);
                }
                return snapshotFromDocument(documentToReload);
            }
            const doc = new DocumentModel({
                uri: filePath,
                viewMode: resolvedViewMode,
                content,
                modifiedTime: modifiedTime || 0,
            });
            registerDocumentModel(filePath, doc);
            return snapshotFromDocument(doc);
        } catch (error) {
            if (
                viewMode === 'spreadsheet'
                || viewMode === 'pdf'
                || viewMode === 'docx'
                || viewMode === 'pptx'
                || isLikelyBinaryReadError(error)
            ) {
                return {
                    content: null,
                    hasChanges: false,
                    viewMode: 'unsupported',
                    error,
                    modifiedTime,
                };
            }
            throw error;
        }
    }

    function getCachedEntry(filePath) {
        const doc = documents.get(filePath);
        if (doc) return snapshotFromDocument(doc);
        const nonText = nonTextCache.get(filePath);
        return nonText ? { ...nonText } : null;
    }

    async function refreshModifiedTime(filePath) {
        if (!filePath) return null;
        const mt = await fetchModifiedTime(filePath);
        if (mt === null) return null;
        const doc = documents.get(filePath);
        if (doc) {
            doc.updateModifiedTime(mt);
        }
        const nonText = nonTextCache.get(filePath);
        if (nonText) {
            nonTextCache.set(filePath, { ...nonText, modifiedTime: mt });
        }
        return mt;
    }

    /** 丢弃本地编辑并通知共享该模型的编辑器，优先恢复当前磁盘正文。 */
    async function discardChanges(filePath) {
        const doc = documents.get(filePath);
        if (!doc?.dirty) return true;
        const revision = doc.getRevision();
        let content = doc.getOriginalContent();
        let modifiedTime = doc.getModifiedTime();
        try {
            content = await readText(filePath, { requestAuthorization: false });
            modifiedTime = await fetchModifiedTime(filePath);
        } catch (error) {
            // 文件不可读时仍允许关闭；持有同一模型的视图回到最近一次已知磁盘内容。
            logger?.warn?.('discardChanges:readFailed', { path: filePath, error });
        }
        if (documents.get(filePath) !== doc || doc.getRevision() !== revision) return false;
        doc.reloadFromDisk(content, modifiedTime);
        return true;
    }

    function clearEntry(filePath, options = {}) {
        const activeLeases = documentLeases.get(filePath);
        if (activeLeases?.size > 0 && options.force !== true) {
            return false;
        }
        removeDocumentModel(filePath);
        documentLeases.delete(filePath);
        nonTextCache.delete(filePath);
        return true;
    }

    function clearAll() {
        documentUnsubscribers.forEach(unsubscribe => unsubscribe());
        documentUnsubscribers.clear();
        documents.clear();
        documentLeases.clear();
        nonTextCache.clear();
    }

    function renameEntry(oldPath, newPath) {
        if (!oldPath || !newPath || oldPath === newPath) return;

        const doc = documents.get(oldPath);
        if (doc) {
            documentUnsubscribers.get(oldPath)?.();
            documentUnsubscribers.delete(oldPath);
            documents.delete(oldPath);
            const defaultViewMode = getViewModeForPath(newPath);
            if (defaultViewMode === 'markdown') {
                doc.viewMode = 'markdown';
            } else if (defaultViewMode === 'code') {
                doc.viewMode = 'code';
            } else if (defaultViewMode) {
                doc.viewMode = defaultViewMode;
            }
            doc.rename(newPath);
            registerDocumentModel(newPath, doc);
        }

        const nonText = nonTextCache.get(oldPath);
        if (nonText) {
            nonTextCache.delete(oldPath);
            const defaultViewMode = getViewModeForPath(newPath);
            nonTextCache.set(newPath, {
                ...nonText,
                viewMode: defaultViewMode || nonText.viewMode,
            });
        }

        const leases = documentLeases.get(oldPath);
        if (leases) {
            documentLeases.delete(oldPath);
            documentLeases.set(newPath, leases);
        }
    }

    /**
     * 查询 DocumentModel(若存在)。
     */
    function getDocument(path) {
        return path ? (documents.get(path) || null) : null;
    }

    /**
     * 获取指定路径的 DocumentModel,若不存在则通过 getFileContent 懒加载。
     * 仅对可编辑的文本类视图(markdown/code)返回 Document;二进制/媒体类返回 null。
     * 调用方可通过返回值驱动视图 attachDocument 流程。
     *
     * 当传入 ownerId 时会建立幂等租约，避免关闭标签时销毁仍被另一 Pane 使用的模型。
     */
    async function acquireDocument(path, options = {}) {
        if (!path) return null;
        let doc = documents.get(path);
        if (!doc) {
            await getFileContent(path, options);
            doc = documents.get(path) || null;
        }
        const ownerId = typeof options.ownerId === 'string' && options.ownerId.trim()
            ? options.ownerId.trim()
            : null;
        if (doc && ownerId) {
            let leases = documentLeases.get(path);
            if (!leases) {
                leases = new Set();
                documentLeases.set(path, leases);
            }
            if (!leases.has(ownerId)) {
                leases.add(ownerId);
                doc.acquire();
            }
        }
        return doc;
    }

    /**
     * 释放一个 Pane 对文档模型的租约。
     * @param {string} path - 文档路径。
     * @param {string} ownerId - 稳定的租约所有者标识。
     * @returns {number} 释放后的引用数。
     */
    function releaseDocument(path, ownerId) {
        const normalizedOwnerId = typeof ownerId === 'string' ? ownerId.trim() : '';
        if (!path || !normalizedOwnerId) {
            return documents.get(path)?.getRefCount?.() || 0;
        }
        const leases = documentLeases.get(path);
        const doc = documents.get(path);
        if (!leases?.delete(normalizedOwnerId)) {
            return doc?.getRefCount?.() || 0;
        }
        if (leases.size === 0) {
            documentLeases.delete(path);
        }
        return doc?.release?.() || 0;
    }

    /**
     * 查询某文档当前持有的租约数量。
     * @param {string} path - 文档路径。
     * @returns {number} 租约数量。
     */
    function getLeaseCount(path) {
        return documentLeases.get(path)?.size || 0;
    }

    /**
     * 查询某路径的 dirty 状态,跨 active editor 也能回答。
     */
    function isDirty(path) {
        const doc = documents.get(path);
        return doc ? doc.dirty : false;
    }

    /**
     * 保存成功后调用:把 Document 锁定为"已保存"状态,重置 dirty。
     */
    function markSaved(path, content, modifiedTime) {
        const doc = documents.get(path);
        if (!doc) return;
        const token = doc.beginSave(typeof content === 'string' ? content : doc.getContent());
        doc.commitSave(token, modifiedTime);
    }

    /** 创建指定文档的保存令牌。 */
    function beginSave(path, content) {
        return documents.get(path)?.beginSave(content) || null;
    }

    /** 提交指定文档的保存令牌。 */
    function commitSave(path, token, modifiedTime) {
        return documents.get(path)?.commitSave(token, modifiedTime) ?? false;
    }

    /** 标记指定文档保存失败。 */
    function failSave(path, token, error) {
        documents.get(path)?.failSave(token, error);
    }

    /**
     * 注册(或获取)一份内存中无磁盘对应的文档,如 untitled。
     */
    function registerInMemoryDocument(uri, { viewMode, content = '' }) {
        if (!uri || !viewMode) throw new Error('registerInMemoryDocument 需要 uri 与 viewMode');
        const resolvedViewMode = TEXT_VIEW_MODES.has(viewMode) ? viewMode : 'code';
        let doc = documents.get(uri);
        if (!doc) {
            doc = new DocumentModel({ uri, viewMode: resolvedViewMode, content });
            registerDocumentModel(uri, doc);
        }
        return doc;
    }

    /** 订阅所有 DocumentModel 状态变化。 */
    function subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    return {
        // fileSession 兼容 API
        saveCurrentEditorContentToCache,
        getFileContent,
        getCachedEntry,
        refreshModifiedTime,
        clearEntry,
        discardChanges,
        clearAll,
        renameEntry,
        // 新增 API(DocumentModel 通道)
        getDocument,
        acquireDocument,
        releaseDocument,
        getLeaseCount,
        isDirty,
        markSaved,
        beginSave,
        commitSave,
        failSave,
        registerInMemoryDocument,
        subscribe,
    };
}
