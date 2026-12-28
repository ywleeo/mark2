/** 状态栏控制器：按当前界面语言展示路径、统计和处理状态。 */
import { bindReadingStatus } from './readingStatus.js';
import { t, getLocale } from '../i18n/index.js';
import { addClickHandler } from '../utils/PointerHelper.js';

/** 创建与文稿生命周期共享的状态栏适配器。 */
export function createStatusBarController({
    statusBarElement,
    statusBarFilePathElement,
    statusBarWordCountElement,
    statusBarLastModifiedElement,
    statusBarProgressElement,
    statusBarProgressTextElement,
    statusBarZoomElement = null,
    statusBarZoomValueElement = null,
    statusBarZoomInButton = null,
    statusBarZoomOutButton = null,
    statusBarPageInfoElement = null,
    normalizeFsPath,
    fileService,
    onVisibilityChange,
}) {
    if (!statusBarElement
        || !statusBarFilePathElement
        || !statusBarWordCountElement
        || !statusBarLastModifiedElement
        || !statusBarProgressElement) {
        throw new Error('缺少状态栏元素，无法初始化状态栏控制器');
    }
    if (!fileService) {
        throw new Error('缺少 fileService，无法初始化状态栏控制器');
    }

    let isStatusBarHidden = false;
    let statusBarPathCleanup = null;
    let progressHideTimer = null;
    let zoomControlsCleanup = null;

    const reading = statusBarElement.querySelector?.('#readingStatus');
    const task = statusBarElement.querySelector?.('#statusBarTask');
    const dismiss = statusBarElement.querySelector?.('#dismissProgress');
    let readingContext;
    let cancelTask;
    let errorPath;
    const stopTaskListener = addClickHandler(task, () => cancelTask?.(), { preventDefault: true });
    const stopDismissListener = addClickHandler(dismiss, () => hideProgress(), { preventDefault: true });
    if (dismiss) dismiss.setAttribute('aria-label', t('common.close'));

    function setReadingContext(path, editor) {
        if (!reading || (readingContext?.path === path && readingContext?.editor === editor)) return;
        readingContext?.cleanup?.();
        const active = Boolean(editor && !editor.isDestroyed && editor.view?.dom);
        statusBarElement.classList.toggle('is-reading', active);
        readingContext = { path, editor };
        syncReadingStatus();
    }

    function syncReadingStatus() {
        if (!readingContext) return;
        const { editor, cleanup } = readingContext;
        const visible = !isStatusBarHidden && statusBarElement.classList.contains('reading-pinned')
            && statusBarElement.classList.contains('is-reading') && !editor.isDestroyed;
        if (visible && !cleanup) {
            readingContext.cleanup = bindReadingStatus(reading, editor, { pinned: true });
        } else if (!visible && cleanup) {
            cleanup();
            readingContext.cleanup = null;
        }
    }

    function syncFeedback() {
        const feedback = Boolean(cancelTask) || statusBarProgressElement.classList.contains('is-active');
        statusBarElement.classList.toggle('has-feedback', feedback);
        if (isStatusBarHidden && !feedback) statusBarElement.setAttribute('aria-hidden', 'true');
        else statusBarElement.removeAttribute('aria-hidden');
    }

    // 任务独立于保存错误，后台任务结束不应清空错误提示。
    function setTask(message, cancel) {
        cancelTask = cancel;
        if (task) {
            task.textContent = cancel ? message + ' · ' + t('aiFileTask.stop') : '';
            task.hidden = !cancel;
        }
        syncFeedback();
    }

    function clearSaveError(path) {
        if (path && errorPath === path) hideProgress();
    }

    function setStatusBarVisibility(hidden) {
        const body = document.body;
        if (!body) {
            return;
        }

        const nextHidden = Boolean(hidden);

        if (nextHidden) {
            body.classList.add('is-status-bar-hidden');
        } else {
            body.classList.remove('is-status-bar-hidden');
        }

        const visibilityChanged = nextHidden !== isStatusBarHidden;
        isStatusBarHidden = nextHidden;
        syncReadingStatus();
        syncFeedback();

        if (visibilityChanged && typeof onVisibilityChange === 'function') {
            onVisibilityChange({ hidden: nextHidden });
        }
    }

    function showProgress(message = t('statusBar.processing'), { state, path } = {}) {
        if (!statusBarProgressElement) {
            return;
        }

        window.clearTimeout(progressHideTimer);
        progressHideTimer = null;

        statusBarProgressElement.classList.add('is-active');
        statusBarProgressElement.classList.remove('is-success', 'is-error');
        if (state === 'success') {
            statusBarProgressElement.classList.add('is-success');
        }
        if (state === 'error') {
            statusBarProgressElement.classList.add('is-error');
        }
        statusBarProgressElement.removeAttribute('aria-hidden');
        errorPath = state === 'error' ? path : null;
        if (dismiss) dismiss.hidden = !['warning', 'error'].includes(state);
        statusBarProgressElement.title = message;
        syncFeedback();

        if (statusBarProgressTextElement) {
            statusBarProgressTextElement.textContent = message;
        } else {
            statusBarProgressElement.textContent = message;
        }
        if (state === 'success') hideProgress({ delay: 2200 });
    }

    function hideProgress({ delay = 0 } = {}) {
        if (!statusBarProgressElement) {
            return;
        }

        const clearState = () => {
            statusBarProgressElement.classList.remove('is-active', 'is-success', 'is-error');
            statusBarProgressElement.setAttribute('aria-hidden', 'true');
            errorPath = null;
            syncFeedback();
            if (statusBarProgressTextElement) {
                statusBarProgressTextElement.textContent = '';
            } else {
                statusBarProgressElement.textContent = '';
            }
        };

        if (delay && delay > 0) {
            window.clearTimeout(progressHideTimer);
            progressHideTimer = window.setTimeout(() => {
                clearState();
                progressHideTimer = null;
            }, delay);
        } else {
            window.clearTimeout(progressHideTimer);
            progressHideTimer = null;
            clearState();
        }
    }

    function toggleStatusBarVisibility() {
        if (statusBarElement.classList.contains('is-reading')
            && !statusBarElement.classList.contains('reading-pinned')) {
            statusBarElement.classList.add('reading-pinned');
            setStatusBarVisibility(false);
            return;
        }
        setStatusBarVisibility(!isStatusBarHidden);
    }

    function updateStatusBar({ filePath, wordCount, lineCount, lastModified, isDirty } = {}) {
        if (filePath && typeof filePath === 'string') {
            statusBarFilePathElement.textContent = filePath;
            statusBarFilePathElement.title = filePath;
        } else {
            statusBarFilePathElement.textContent = t('statusBar.noFile');
            statusBarFilePathElement.removeAttribute('title');
        }
        let statsText = '';
        if (typeof wordCount === 'object' && wordCount !== null) {
            // Markdown 文件：显示字数统计
            statsText = t('statusBar.wordStats', wordCount);
        } else if (typeof lineCount === 'object' && lineCount !== null) {
            // 代码文件：显示行数统计
            statsText = t('statusBar.lineStats', lineCount);
        } else if (typeof wordCount === 'number' && !Number.isNaN(wordCount)) {
            statsText = t('statusBar.wordTotal', { count: wordCount });
        }
        statusBarWordCountElement.textContent = statsText;

        if (lastModified && typeof lastModified === 'string') {
            statusBarLastModifiedElement.textContent = lastModified;
        } else {
            statusBarLastModifiedElement.textContent = '';
        }
    }

    function setupStatusBarPathInteraction({ getCurrentFile }) {
        if (statusBarPathCleanup) {
            statusBarPathCleanup();
            statusBarPathCleanup = null;
        }

        let pointerDownWithMetaKey = false;

        const resetPointerMetaState = () => {
            pointerDownWithMetaKey = false;
        };

        const handlePointerDown = (event) => {
            pointerDownWithMetaKey = Boolean(event.metaKey || event.ctrlKey);
        };

        statusBarFilePathElement.addEventListener('pointerdown', handlePointerDown);
        statusBarFilePathElement.addEventListener('pointercancel', resetPointerMetaState);

        const cleanupClickHandler = addClickHandler(
            statusBarFilePathElement,
            () => handleStatusBarPathActivate(getCurrentFile),
            {
                shouldHandle: (event) => {
                    const hasFile = Boolean(getCurrentFile());
                    const hasMetaKey = Boolean(event.metaKey || event.ctrlKey);
                    const shouldHandleEvent = hasFile && hasMetaKey && pointerDownWithMetaKey;
                    if (event.type === 'pointerup' || event.type === 'click') {
                        resetPointerMetaState();
                    }
                    return shouldHandleEvent;
                },
                preventDefault: true,
            }
        );

        statusBarPathCleanup = () => {
            cleanupClickHandler?.();
            statusBarFilePathElement.removeEventListener('pointerdown', handlePointerDown);
            statusBarFilePathElement.removeEventListener('pointercancel', resetPointerMetaState);
        };
    }

    async function handleStatusBarPathActivate(getCurrentFile) {
        const currentFile = getCurrentFile();
        if (!currentFile) {
            return;
        }

        const normalizedPath = normalizeFsPath(currentFile);
        if (!normalizedPath) {
            return;
        }

        try {
            await fileService.reveal(normalizedPath);
        } catch (error) {
            const message = typeof error === 'string' ? error : error?.message;
            if (message === 'unsupported') {
                console.warn('当前平台暂不支持定位此文件:', normalizedPath);
                return;
            }
            console.error('在文件管理器中显示路径失败:', error);
        }
    }

    function setupZoomControls({ onZoomIn, onZoomOut } = {}) {
        if (zoomControlsCleanup) {
            zoomControlsCleanup();
            zoomControlsCleanup = null;
        }
        if (!statusBarZoomInButton || !statusBarZoomOutButton) {
            return;
        }
        const cleanupZoomIn = addClickHandler(
            statusBarZoomInButton,
            () => {
                onZoomIn?.();
            },
            { preventDefault: true }
        );
        const cleanupZoomOut = addClickHandler(
            statusBarZoomOutButton,
            () => {
                onZoomOut?.();
            },
            { preventDefault: true }
        );

        zoomControlsCleanup = () => {
            cleanupZoomIn?.();
            cleanupZoomOut?.();
        };
    }

    function updateZoomDisplay({ zoomValue = 1, canZoomIn = true, canZoomOut = true } = {}) {
        if (statusBarZoomValueElement) {
            const percent = Math.round((Number(zoomValue) || 1) * 100);
            statusBarZoomValueElement.textContent = `${percent}%`;
        }
        if (statusBarZoomInButton) {
            statusBarZoomInButton.disabled = !canZoomIn;
        }
        if (statusBarZoomOutButton) {
            statusBarZoomOutButton.disabled = !canZoomOut;
        }
    }

    function setZoomVisibility(isVisible = true) {
        if (!statusBarZoomElement) {
            return;
        }
        statusBarZoomElement.style.display = isVisible ? '' : 'none';
    }

    function setPageInfo(text = '') {
        if (!statusBarPageInfoElement) {
            return;
        }
        if (text && text.length > 0) {
            statusBarPageInfoElement.textContent = text;
            statusBarPageInfoElement.style.display = '';
        } else {
            statusBarPageInfoElement.textContent = '';
            statusBarPageInfoElement.style.display = 'none';
        }
    }

    function calculateWordCount({ activeViewMode, editor, codeEditor }) {
        try {
            let content = '';

            if (activeViewMode === 'markdown' && editor) {
                content = editor.getMarkdown() || '';
            } else if (activeViewMode === 'code' && codeEditor) {
                content = codeEditor.getValue() || '';
            }

            if (!content) return { words: 0, characters: 0 };

            const cleaned = content
                .replace(/```[\s\S]*?```/g, '')
                .replace(/`[^`]+`/g, '')
                .replace(/!\[.*?\]\(.*?\)/g, '')
                .replace(/\[.*?\]\(.*?\)/g, '')
                .replace(/[#*_\-~>`]/g, '')
                .replace(/\s+/g, ' ')
                .trim();

            const chineseChars = cleaned.match(/[\u4e00-\u9fa5]/g) || [];
            const englishWords = cleaned.match(/[a-zA-Z0-9]+/g) || [];

            return {
                words: chineseChars.length + englishWords.length,
                characters: content.length
            };
        } catch (error) {
            console.error('计算字数失败:', error);
            return { words: 0, characters: 0 };
        }
    }

    function calculateLineCount({ activeViewMode, editor, codeEditor }) {
        try {
            let content = '';

            if (activeViewMode === 'code' && codeEditor) {
                content = codeEditor.getValue() || '';
            } else if (activeViewMode === 'markdown' && editor) {
                content = editor.getMarkdown() || '';
            }

            if (!content) return 0;

            // 计算非空行的数量
            const lines = content.split('\n');
            const nonEmptyLines = lines.filter(line => line.trim().length > 0);

            return {
                total: lines.length,
                nonEmpty: nonEmptyLines.length
            };
        } catch (error) {
            console.error('计算行数失败:', error);
            return { total: 0, nonEmpty: 0 };
        }
    }

    async function getLastModifiedTime(filePath) {
        if (!filePath) {
            return null;
        }

        try {
            const exists = typeof fileService.exists === 'function'
                ? await fileService.exists(filePath)
                : true;
            if (!exists) {
                return null;
            }

            const metadata = await fileService.metadata(filePath);
            if (!metadata || !metadata.modified_time) return null;

            const date = new Date(metadata.modified_time);
            const now = new Date();

            if (date.toDateString() === now.toDateString()) {
                return date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });
            }

            if (date.getFullYear() === now.getFullYear()) {
                return (
                    date.toLocaleDateString(getLocale(), { month: '2-digit', day: '2-digit' }) + ' ' +
                    date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })
                );
            }

            return date.toLocaleDateString(getLocale(), {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            });
        } catch (error) {
            const message = typeof error === 'string' ? error : error?.message;
            if (message?.includes('No such file or directory')) {
                // 文件已经被删除，UI 上不需要打扰用户
                return null;
            }
            console.error('获取文件修改时间失败:', error);
            return null;
        }
    }

    function teardownProgress() {
        if (!statusBarProgressElement) {
            return;
        }
        window.clearTimeout(progressHideTimer);
        progressHideTimer = null;
        hideProgress();
    }

    function teardown() {
        readingContext?.cleanup?.();
        stopTaskListener?.();
        stopDismissListener?.();
        if (statusBarPathCleanup) {
            statusBarPathCleanup();
            statusBarPathCleanup = null;
        }
        if (zoomControlsCleanup) {
            zoomControlsCleanup();
            zoomControlsCleanup = null;
        }
        teardownProgress();
    }

    return {
        setReadingContext,
        setTask,
        clearSaveError,
        setStatusBarVisibility,
        toggleStatusBarVisibility,
        updateStatusBar,
        setupStatusBarPathInteraction,
        setupZoomControls,
        updateZoomDisplay,
        setZoomVisibility,
        setPageInfo,
        calculateWordCount,
        calculateLineCount,
        getLastModifiedTime,
        teardown,
        showProgress,
        hideProgress,
        isHidden: () => isStatusBarHidden,
    };
}
