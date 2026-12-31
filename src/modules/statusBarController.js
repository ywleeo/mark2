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
    corner,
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
        || !corner) {
        throw new Error('缺少状态栏元素，无法初始化状态栏控制器');
    }
    if (!fileService) {
        throw new Error('缺少 fileService，无法初始化状态栏控制器');
    }

    let isStatusBarHidden = false;
    let statusBarPathCleanup = null;
    let progressHideTimer = null;
    let zoomControlsCleanup = null;

    let context;
    let reading;
    let notice;
    let aiTask;
    let lastPath;
    let fileStats;
    let zoom = '100%';
    let zoomVisible = true;
    let page = '';
    const jobs = new Set();
    const saveErrors = new Map();

    function sync() {
        const path = context ? context.path : lastPath;
        const failure = saveErrors.get(path);
        const tasks = [...jobs];
        if (aiTask) tasks.push(aiTask);
        // 优先显示当前文档的保存异常，任务仍能从同一面板取消。
        const feedback = notice?.copyResult && notice.path === path ? notice
            : failure || (notice?.state !== 'success' && notice) || tasks[0] || notice;
        const hidden = !feedback && (isStatusBarHidden || !path || (context?.editor && !reading));
        statusBarElement.hidden = Boolean(hidden);
        statusBarElement.classList.toggle('has-feedback', Boolean(feedback));
        if (hidden) {
            statusBarElement.setAttribute('aria-hidden', 'true');
            corner.close();
            return;
        }
        statusBarElement.removeAttribute('aria-hidden');
        corner.render({
            path, reading, feedback, tasks, zoom: zoomVisible ? zoom : null, page,
            stats: lastPath === path ? fileStats : null,
            dismiss: () => hideProgress(),
        });
    }

    function setReadingContext(path, editor) {
        if (context && context.path === path && context.editor === editor) return;
        context?.release?.();
        corner.close();
        reading = null;
        if (lastPath !== path) {
            statusBarFilePathElement.textContent = path || '';
            statusBarFilePathElement.title = path || '';
            statusBarWordCountElement.textContent = '';
            statusBarLastModifiedElement.textContent = '';
        }
        context = { path, editor: editor && !editor.isDestroyed && editor.view?.dom ? editor : null };
        if (notice?.path && path !== notice.path) hideProgress();
        corner.attach(context.editor?.view.dom);
        syncReadingStatus();
        sync();
    }

    function syncReadingStatus() {
        if (!context?.editor) return;
        if (isStatusBarHidden) {
            context.release?.();
            context.release = null;
            reading = null;
        } else if (!context.release) {
            context.release = bindReadingStatus(context.editor, next => {
                reading = next;
                sync();
            });
        }
    }

    function setTask(message, cancel) {
        aiTask = cancel ? { message, cancel, state: 'busy', action: 'generate' } : null;
        sync();
    }

    // 每个任务单独结束。已提交给系统的写入不能再取消。
    function beginTask(action, message, cancel) {
        const job = { action, message, cancel, state: 'busy' };
        jobs.add(job);
        sync();
        return {
            committing() {
                if (!jobs.has(job) || !job.cancel) return;
                job.cancel = null;
                corner.close();
                sync();
            },
            finish() { if (jobs.delete(job)) sync(); },
        };
    }

    function clearSaveError(path) {
        if (path && saveErrors.delete(path)) sync();
    }

    function saved(path, { automatic = false } = {}) {
        const recovered = saveErrors.has(path);
        clearSaveError(path);
        if (automatic && !recovered) return;
        if (!isStatusBarHidden && path && path === (context ? context.path : lastPath) && !notice) {
            showProgress(t('classic.savedState'), { state: 'success', path });
        }
    }

    // 副本写入不改变原稿的未保存状态，短暂确认后仍保留处理入口。
    function copyResult(path, success, reason) {
        if (path !== context?.path || !saveErrors.has(path)) return;
        window.clearTimeout(progressHideTimer);
        notice = {
            state: success ? 'success' : 'error',
            message: success ? t('corner.copied') : [t('corner.copyFailed'), reason].filter(Boolean).join(' · '),
            copyResult: true, path,
        };
        sync();
        if (success) hideProgress({ delay: 1450 });
    }

    function setStatusBarVisibility(hidden) {
        const changed = isStatusBarHidden !== Boolean(hidden);
        isStatusBarHidden = Boolean(hidden);
        document.body.classList.toggle('is-status-bar-hidden', isStatusBarHidden);
        syncReadingStatus();
        sync();
        if (changed) onVisibilityChange?.({ hidden: isStatusBarHidden });
    }

    function showProgress(message = t('statusBar.processing'), { state = 'busy', path, action = 'process' } = {}) {
        if (state === 'error' && path) {
            saveErrors.set(path, { message, path, state: 'unsaved' });
            sync();
            return;
        }
        if (state === 'success' && notice && notice.state !== 'success') return;
        window.clearTimeout(progressHideTimer);
        notice = { message, state, action, path };
        sync();
        if (state === 'success') hideProgress({ delay: 1450 });
    }

    function hideProgress({ delay = 0 } = {}) {
        window.clearTimeout(progressHideTimer);
        if (delay > 0) {
            progressHideTimer = window.setTimeout(() => hideProgress(), delay);
            return;
        }
        notice = null;
        sync();
    }

    function toggleStatusBarVisibility() {
        setStatusBarVisibility(!isStatusBarHidden);
    }

    function updateStatusBar({ filePath, wordCount, lineCount, lastModified, isDirty } = {}) {
        if (context && filePath !== context.path) return;
        if (filePath && typeof filePath === 'string') {
            statusBarFilePathElement.textContent = filePath;
            statusBarFilePathElement.title = filePath;
        } else {
            statusBarFilePathElement.textContent = t('statusBar.noFile');
            statusBarFilePathElement.removeAttribute('title');
        }
        fileStats = lineCount?.total != null ? { kind: 'lines', value: lineCount.total }
            : wordCount != null ? { kind: 'words', value: wordCount.words ?? wordCount } : null;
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
        lastPath = filePath;
        statusBarWordCountElement.textContent = statsText;
        sync();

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
            zoom = percent + '%';
            statusBarZoomValueElement.textContent = zoom;
            sync();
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
        zoomVisible = isVisible;
        statusBarZoomElement.style.display = isVisible ? '' : 'none';
        sync();
    }

    function setPageInfo(text = '') {
        if (!statusBarPageInfoElement) {
            return;
        }
        page = text;
        sync();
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

    function teardown() {
        context?.release?.();
        window.clearTimeout(progressHideTimer);
        jobs.clear();
        saveErrors.clear();
        corner.destroy();
        if (statusBarPathCleanup) {
            statusBarPathCleanup();
            statusBarPathCleanup = null;
        }
        if (zoomControlsCleanup) {
            zoomControlsCleanup();
            zoomControlsCleanup = null;
        }

    }

    return {
        setReadingContext,
        setTask,
        beginTask,
        saved,
        copyResult,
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
