import { searchWorkspace, cancelWorkspaceSearch } from '../api/workspaceSearch.js';
import { WorkspaceSearchPanel } from '../components/WorkspaceSearchPanel.js';
import { t } from '../i18n/index.js';
import { fileExclusionService } from './file-exclusions/fileExclusionService.js';
import {
    collectWorkspaceSearchTargets,
    getWorkspaceSearchMatchText,
} from '../utils/workspaceSearchUtils.js';

const SEARCH_DEBOUNCE_MS = 180;

/**
 * 创建工作区全文搜索控制器。
 * @param {Object} dependencies - 应用级依赖。
 * @returns {{show: Function, hide: Function, destroy: Function}}
 */
export function createWorkspaceSearchController(dependencies) {
    const {
        host,
        fileTree,
        appState,
        editorRegistry,
        handleFileSelect,
        onVisibilityChange,
        getDocumentPaths,
    } = dependencies;
    let debounceTimer = null;
    let requestSerial = 0;

    /** 文档模式搜索文档历史，普通模式合并目录与打开文件；临时文档不进入磁盘搜索。 */
    const getSearchTargets = () => collectWorkspaceSearchTargets(
        document.documentElement.dataset.workspaceProfile === 'writing' ? []
            : fileTree?.getRootPaths?.() || Array.from(fileTree?.rootPaths || []),
        document.documentElement.dataset.workspaceProfile === 'writing' ? getDocumentPaths?.() || []
            : fileTree?.getOpenFilePaths?.() || Array.from(fileTree?.openFiles || []),
        fileTree?.normalizePath?.bind(fileTree) || (path => path),
    );

    /** 清除所有文本编辑视图中的工作区搜索导航高亮。 */
    const clearDocumentHighlight = () => {
        editorRegistry?.getMarkdownEditor?.()?.clearNavigationHighlight?.();
        editorRegistry?.getCodeEditor?.()?.clearNavigationHighlight?.();
    };

    /** 把搜索结果打开到主栏，并按源文件行列定位。 */
    const openResult = async (result) => {
        if (!result?.filePath) return;
        await fileTree?.selectFile?.(result.filePath, {
            autoFocus: false,
            preserveFocus: true,
            silent: true,
        });
        await handleFileSelect?.(result.filePath, { autoFocus: false });

        const currentPath = appState?.getCurrentFile?.();
        const normalize = fileTree?.normalizePath?.bind(fileTree) || String;
        if (normalize(currentPath) !== normalize(result.filePath)) return;

        const viewMode = appState?.getActiveViewMode?.();
        const matchText = getWorkspaceSearchMatchText(result);
        if (viewMode === 'markdown') {
            editorRegistry?.getMarkdownEditor?.()?.highlightSourceMatch?.(
                result.lineNumber,
                result.columnNumber,
                matchText,
            );
        } else if (viewMode === 'code') {
            const codeEditor = editorRegistry?.getCodeEditor?.();
            codeEditor?.highlightPosition?.(
                result.lineNumber,
                result.utf16ColumnNumber || result.columnNumber,
                matchText.length,
            );
            codeEditor?.editor?.focus?.();
        }
    };

    /** 立即执行一次搜索，并屏蔽已过期响应。 */
    const executeSearch = async ({ query, options }) => {
        const serial = ++requestSerial;
        const trimmedQuery = query.trim();
        if (!trimmedQuery) {
            panel.setMessage(t('workspaceSearch.startTyping'));
            void cancelWorkspaceSearch().catch(() => {});
            return;
        }
        const roots = getSearchTargets();
        if (roots.length === 0) {
            panel.setMessage(t('workspaceSearch.noFolder'));
            return;
        }

        panel.setLoading();
        try {
            const response = await searchWorkspace({
                roots,
                query: trimmedQuery,
                options: {
                    ...options,
                    maxResults: 500,
                    maxFileSize: 2 * 1024 * 1024,
                    exclusions: fileExclusionService.getSettings(),
                },
            });
            if (serial !== requestSerial || !panel.isVisible() || response?.cancelled) return;
            panel.setResults(response);
        } catch (error) {
            if (serial !== requestSerial || !panel.isVisible()) return;
            panel.setError(error);
        }
    };

    /** 合并快速连续输入，避免每个按键都启动一次目录遍历。 */
    const scheduleSearch = (request) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => void executeSearch(request), SEARCH_DEBOUNCE_MS);
    };

    const panel = new WorkspaceSearchPanel({
        host,
        onQueryChange: scheduleSearch,
        onSubmit: (request) => {
            clearTimeout(debounceTimer);
            void executeSearch(request);
        },
        onClose: () => controller.hide(),
        onOpenResult: (result) => void openResult(result),
    });

    /** 对外暴露的控制器接口。 */
    const controller = {
        /** 显示工作区搜索，并确保侧栏处于可见状态。 */
        show(query) {
            if (typeof query === 'string') panel.input.value = query;
            panel.show();
            onVisibilityChange?.();
            if (query && typeof query === 'string') {
                clearTimeout(debounceTimer);
                void executeSearch(panel.getRequest());
            } else if (!panel.getRequest().query) {
                panel.setMessage(getSearchTargets().length > 0
                    ? t('workspaceSearch.startTyping')
                    : t('workspaceSearch.noFolder'));
            }
        },

        /** 隐藏面板并取消仍在运行的搜索。 */
        hide() {
            requestSerial += 1;
            clearTimeout(debounceTimer);
            clearDocumentHighlight();
            panel.hide();
            onVisibilityChange?.();
            void cancelWorkspaceSearch().catch(() => {});
        },

        /** 释放控制器和面板资源。 */
        destroy() {
            unsubscribeExclusions();
            controller.hide();
            panel.destroy();
        },
    };

    // 使旧请求立即失效，防止新规则提交后仍显示旧结果；可见面板重新查询。
    const unsubscribeExclusions = fileExclusionService.subscribe(() => {
        const serial = ++requestSerial;
        clearTimeout(debounceTimer);
        if (panel.isVisible()) panel.setLoading();
        void cancelWorkspaceSearch().catch(() => {}).then(() => {
            if (serial === requestSerial && panel.isVisible()) void executeSearch(panel.getRequest());
        });
    });

    panel.hide();
    return controller;
}
