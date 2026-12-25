import { openSourceDocument, saveSourceBeforePreview } from './sourceDocument.js';
import { isEmbedFilePath } from '../utils/fileTypeUtils.js';

/**
 * embed(渲染视图)↔ code 切换。结构与 svgCodeMode 一致:
 * - 渲染视图 → code:使用绑定到当前文件模型的 CodeMirror 编辑源码。
 * - code → 渲染视图:有改动先写回磁盘,再重跑该文件的 embed renderer 重新渲染。
 *
 * 对 embed 类型保持通用:通过 renderer registry 取 handler 重渲染,不依赖具体类型(html 等)。
 */
export function createEmbedCodeMode({
    view,
    getRendererForPath,
    getFileContent,
    getEmbedHost,
}) {
    if (!view || typeof view.activate !== 'function') {
        throw new Error('createEmbedCodeMode 需要 view 协议');
    }

    async function toggle({ currentFile, activeViewMode, codeEditor, fileService, documentRegistry, isCurrent = () => true, saveCurrentFile }) {
        if (!currentFile || !codeEditor || !fileService) {
            return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
        }
        if (!isEmbedFilePath(currentFile)) {
            return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
        }

        // 渲染视图 → code:加载源码到 CodeMirror
        if (activeViewMode === 'embed') {
            return openSourceDocument({
                currentFile, codeEditor, documentRegistry, fileService, isCurrent, view,
                language: 'html',
            });
        }

        if (activeViewMode === 'code') {
            if (!await saveSourceBeforePreview({ currentFile, codeEditor, saveCurrentFile, isCurrent })) {
                return { changed: false, nextViewMode: 'code', hasUnsavedChanges: true };
            }
            const renderer = getRendererForPath?.(currentFile);
            const fileData = (await getFileContent?.(currentFile)) || {};
            if (!isCurrent() || codeEditor.hasUnsavedChanges?.()) return { changed: false };
            view.activate('embed');
            await renderer?.load?.({
                filePath: currentFile,
                fileData,
                embedHost: getEmbedHost?.(),
                view,
            });
            return { changed: true, nextViewMode: 'embed', hasUnsavedChanges: false };
        }

        return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
    }

    return { toggle };
}
