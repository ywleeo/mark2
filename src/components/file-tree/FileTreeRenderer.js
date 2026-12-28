import { addClickHandler } from '../../utils/PointerHelper.js';
import { createCompactFileNameElement } from '../../utils/fileNameDisplay.js';
import { getFileIconSvg } from '../../utils/fileIcons.js';
import { t } from '../../i18n/index.js';
import { COMMAND_IDS } from '../../core/commands/commandIds.js';

/**
 * FileTree 的 DOM 渲染模块
 * 负责创建文件树节点、渲染UI等
 */
export class FileTreeRenderer {
    constructor(fileTree) {
        this.fileTree = fileTree;
        this.articleTitleQueue = [];
        this.activeArticleTitleReads = 0;
        this.maxArticleTitleReads = 3;
    }

    /**
     * 创建文件夹节点
     */
    createFolderItem(name, path, entries, isRoot = false, parentPath = null) {
        const item = document.createElement('div');
        item.className = 'tree-folder';
        item.dataset.path = path;
        item.dataset.parentPath = parentPath ?? '';
        item.dataset.nodeKey = this.fileTree.buildFolderKey(path, parentPath, isRoot);
        item.dataset.isRoot = isRoot ? 'true' : 'false';

        const header = document.createElement('div');
        header.className = `tree-folder-header ${isRoot ? 'root' : ''}`;
        header.title = name;

        const folderIconClosed = `
            <svg class="tree-folder-icon tree-folder-icon-closed" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
            </svg>
        `;

        const folderIconOpen = `
            <svg class="tree-folder-icon tree-folder-icon-open" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2"/>
            </svg>
        `;

        const expandIcon = `
            <svg class="tree-expand-icon" width="10" height="10" viewBox="0 0 10 10">
                <path d="M2 3 L5 6 L8 3" stroke="currentColor" stroke-width="1.5" fill="none"/>
            </svg>
        `;

        const rootActions = isRoot
            ? `
                <div class="root-folder-actions">
                    <button class="root-folder-action-btn move-up-btn" type="button" title="上移">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="18 15 12 9 6 15"/>
                        </svg>
                    </button>
                    <button class="root-folder-action-btn move-down-btn" type="button" title="下移">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="6 9 12 15 18 9"/>
                        </svg>
                    </button>
                    <button class="root-folder-action-btn close-folder-btn" type="button" title="移除文件夹">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                            <line x1="18" y1="6" x2="6" y2="18"/>
                            <line x1="6" y1="6" x2="18" y2="18"/>
                        </svg>
                    </button>
                </div>
            `
            : '';

        header.innerHTML = `
            ${expandIcon}
            ${folderIconClosed}
            ${folderIconOpen}
            ${rootActions}
        `;
        const rootActionsElement = header.querySelector('.root-folder-actions');
        header.insertBefore(createCompactFileNameElement('tree-item-name', name), rootActionsElement);

        // Drag & Drop support
        item.addEventListener('dragenter', (e) => this.fileTree.mover?.handleDragEnter(e, header));
        item.addEventListener('dragover', (e) => this.fileTree.mover?.handleDragOver(e, header));
        item.addEventListener('dragleave', (e) => this.fileTree.mover?.handleDragLeave(e, header));
        item.addEventListener('drop', (e) => this.fileTree.mover?.handleDrop(e, path, header));

        // 文件夹拖拽
        header.draggable = true;
        const onFolderNativeDragStart = (event) => {
            if (this.fileTree.mover?.shouldBlockInteraction?.()) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.target.closest('.root-folder-actions')) return;
            if (event.target.closest('.tree-expand-icon')) return;
            this.fileTree.mover?.interceptNativeDragStart(event, path, { isDirectory: true });
        };
        const onFolderNativeDragEnd = () => this.fileTree.mover?.cancelNativeDragState?.();
        header.addEventListener('dragstart', onFolderNativeDragStart);
        header.addEventListener('dragend', onFolderNativeDragEnd);
        this.fileTree.cleanupFunctions.push(() => {
            header.removeEventListener('dragstart', onFolderNativeDragStart);
            header.removeEventListener('dragend', onFolderNativeDragEnd);
        });

        // 点击处理
        const cleanup1 = addClickHandler(header, (event) => {
            if (event.target.closest('.close-folder-btn') ||
                event.target.closest('.move-up-btn') ||
                event.target.closest('.move-down-btn')) {
                return;
            }
            this.fileTree.toggleFolder(path, item);
        }, { shouldHandle: () => !this.fileTree.mover?.shouldBlockInteraction?.() });
        this.fileTree.cleanupFunctions.push(cleanup1);

        if (isRoot) {
            const closeButton = header.querySelector('.close-folder-btn');
            if (closeButton) {
                const cleanup2 = addClickHandler(closeButton, (event) => {
                    event.stopPropagation();
                    this.fileTree.closeFolder(path);
                });
                this.fileTree.cleanupFunctions.push(cleanup2);
            }

            const moveUpButton = header.querySelector('.move-up-btn');
            if (moveUpButton) {
                const cleanup3 = addClickHandler(moveUpButton, (event) => {
                    event.stopPropagation();
                    this.fileTree.moveRootFolderUp(path);
                });
                this.fileTree.cleanupFunctions.push(cleanup3);
            }

            const moveDownButton = header.querySelector('.move-down-btn');
            if (moveDownButton) {
                const cleanup4 = addClickHandler(moveDownButton, (event) => {
                    event.stopPropagation();
                    this.fileTree.moveRootFolderDown(path);
                });
                this.fileTree.cleanupFunctions.push(cleanup4);
            }
        }

        const children = document.createElement('div');
        children.className = 'tree-folder-children';
        children.style.display = 'none';

        item.appendChild(header);
        item.appendChild(children);

        return item;
    }

    /**
     * 创建文件节点
     */
    createFileItem(name, path) {
        const item = document.createElement('div');
        item.className = 'tree-file';
        item.dataset.path = path;
        item.tabIndex = '0';
        item.title = name;
        const isMarkdownArticle = /\.(md|markdown)$/i.test(path);
        if (isMarkdownArticle) item.classList.add('editorial-article');

        // 启用原生 dragstart
        item.draggable = true;
        const onNativeDragStart = (e) => this.fileTree.mover?.interceptNativeDragStart(e, path);
        const onNativeDragEnd = () => this.fileTree.mover?.cancelNativeDragState?.();
        item.addEventListener('dragstart', onNativeDragStart);
        item.addEventListener('dragend', onNativeDragEnd);
        this.fileTree.cleanupFunctions.push(() => {
            item.removeEventListener('dragstart', onNativeDragStart);
            item.removeEventListener('dragend', onNativeDragEnd);
        });

        item.innerHTML = getFileIconSvg(path, { className: 'tree-file-icon', size: 18 });
        item.appendChild(createCompactFileNameElement('tree-item-name', name));
        if (isMarkdownArticle) {
            const articleTitle = document.createElement('span');
            articleTitle.className = 'editorial-article-title';
            articleTitle.textContent = name;
            item.appendChild(articleTitle);
            const documentKind = document.createElement('span');
            documentKind.className = 'editorial-entry-kind';
            documentKind.textContent = t('sidebar.editorialDocumentKind');
            item.appendChild(documentKind);
        } else {
            const fileKind = document.createElement('span');
            fileKind.className = 'editorial-entry-kind';
            const extension = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1) : '';
            fileKind.textContent = extension ? extension.slice(0, 5).toUpperCase() : t('sidebar.editorialFileKind');
            item.appendChild(fileKind);
        }
        if (isMarkdownArticle && document.documentElement.dataset.workspaceProfile === 'writing') {
            queueMicrotask(() => {
                if (item.isConnected && !item.dataset.articleTitleState) {
                    this._enqueueArticleTitle(item, path, name);
                }
            });
        }

        // 键盘：回车和 F2 触发重命名
        const onKeyDown = (e) => {
            if (this.fileTree.isRenaming()) return;
            if (e.key === 'Enter' || e.key === 'F2') {
                e.preventDefault();
                e.stopPropagation();
                this.fileTree.startRenaming(path);
            }
        };
        item.addEventListener('keydown', onKeyDown);
        this.fileTree.cleanupFunctions.push(() => item.removeEventListener('keydown', onKeyDown));

        // 点击处理
        let clickCount = 0;
        let clickTimer = null;

        const cleanup = addClickHandler(item, (event) => {
            clickCount++;

            if (clickCount === 1) {
                // Classic 的文稿列表保留从文件夹打开的每一篇，避免下一次选择替换它。
                if (document.documentElement.dataset.appSkin === 'classic' && !/\.pptx$/i.test(path)) {
                    this.fileTree.addToOpenFiles(path);
                }
                this.fileTree.selectFile(path, { autoFocus: false });

                // 启动定时器，等待可能的第二次点击
                clickTimer = setTimeout(() => {
                    clickCount = 0;
                }, 300);
            } else if (clickCount === 2) {
                // 第二次点击（双击）：添加到打开的文件
                clearTimeout(clickTimer);
                this.fileTree.addToOpenFiles(path);
                clickCount = 0;
            }
        }, {
            preventDefault: true,
            shouldHandle: (event) => {
                if (this.fileTree.mover?.shouldBlockInteraction?.()) {
                    return false;
                }
                if (event.target.closest('.tree-file-rename-input')) {
                    return false;
                }
                return true;
            },
        });
        this.fileTree.cleanupFunctions.push(cleanup);

        return item;
    }

    /** 为 Editorial 目录惰性提取 Markdown 一级标题，使用有界并发避免展开大目录时集中读盘。 */
    _enqueueArticleTitle(item, path, fallbackName) {
        if (!/\.(md|markdown)$/i.test(path)) return;
        item.dataset.articleTitleState = 'pending';
        this.articleTitleQueue.push({ item, path, fallbackName });
        this._drainArticleTitleQueue();
    }

    /** 以固定并发读取 Markdown 文稿标题；节点离开目录时跳过过期任务。 */
    _drainArticleTitleQueue() {
        while (this.activeArticleTitleReads < this.maxArticleTitleReads && this.articleTitleQueue.length > 0) {
            const job = this.articleTitleQueue.shift();
            if (!job.item.isConnected) continue;

            this.activeArticleTitleReads += 1;
            void this._loadArticleTitle(job)
                .catch((error) => {
                    job.item.dataset.articleTitleState = 'error';
                    console.warn('[EditorialDirectory] 读取文章标题失败', { path: job.path, error });
                })
                .finally(() => {
                    this.activeArticleTitleReads -= 1;
                    this._drainArticleTitleQueue();
                });
        }
    }

    /** 从 Markdown 正文提取文章开头句；没有可读正文或读取失败时保留文件名。 */
    async _loadArticleTitle({ item, path, fallbackName }) {
        const content = await this.fileTree.ensureFileService().readText(path);
        const title = this._extractArticleLead(content) || fallbackName;
        if (!item.isConnected || item.dataset.path !== path) return;

        const label = item.querySelector('.editorial-article-title');
        if (!label) return;
        label.textContent = title;
        label.title = title;
        item.dataset.articleTitle = title;
        item.dataset.articleTitleState = 'loaded';
        item.title = title;
    }

    /** 跳过元数据、注释和代码块，提取第一段中的第一句话，不依赖特定标题语法。 */
    _extractArticleLead(markdown) {
        if (typeof markdown !== 'string') return '';
        const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
        let start = 0;
        if (lines[0]?.trim() === '---') {
            const frontMatterEnd = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line.trim()));
            if (frontMatterEnd > 0) start = frontMatterEnd + 1;
        }

        let fence = null;
        let insideComment = false;
        const paragraph = [];
        for (let index = start; index < lines.length; index += 1) {
            let line = lines[index];

            if (insideComment) {
                const commentEnd = line.indexOf('-->');
                if (commentEnd < 0) continue;
                line = line.slice(commentEnd + 3);
                insideComment = false;
            }

            const commentStart = line.indexOf('<!--');
            if (commentStart >= 0) {
                const commentEnd = line.indexOf('-->', commentStart + 4);
                if (commentEnd >= 0) {
                    line = `${line.slice(0, commentStart)} ${line.slice(commentEnd + 3)}`;
                } else {
                    line = line.slice(0, commentStart);
                    insideComment = true;
                }
            }

            const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
            if (fenceMatch) {
                if (!fence) fence = fenceMatch[1][0];
                else if (fenceMatch[1][0] === fence) fence = null;
                continue;
            }
            if (fence) continue;

            if (!line.trim()) {
                if (paragraph.length > 0) break;
                continue;
            }

            if (/^\s{0,3}={3,}\s*$/.test(line)) {
                if (paragraph.length > 0) break;
                continue;
            }

            if (/^(?: {4}|\t)/.test(line)) {
                if (paragraph.length > 0) break;
                continue;
            }

            if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)) {
                if (paragraph.length > 0) break;
                continue;
            }

            const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
            if (heading) {
                if (paragraph.length > 0) break;
                return this._firstSentence(this._stripMarkdownLeadMarkup(heading[1]));
            }

            if (paragraph.length > 0 && /^\s{0,3}(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s)/.test(line)) break;
            const text = this._stripMarkdownLeadMarkup(line);
            if (text) paragraph.push(text);
        }

        return this._firstSentence(paragraph.join(' '));
    }

    /** 移除首段中的常见 Markdown 行内标记，仅保留适合目录展示的可读文本。 */
    _stripMarkdownLeadMarkup(value) {
        return String(value || '')
            .replace(/^\s{0,3}>\s?/, '')
            .replace(/^\s{0,3}(?:[-*+]\s+|\d+[.)]\s+)/, '')
            .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/<[^>]*>/g, '')
            .replace(/[*_~]{1,3}/g, '')
            .replace(/\\([\\`*_{}\[\]()#+.!|>-])/g, '$1')
            .trim();
    }

    /** 截取首个句末标点，处理小数点并保留结尾引号。 */
    _firstSentence(value) {
        const text = String(value || '').replace(/\s+/g, ' ').trim();
        if (!text) return '';

        for (let index = 0; index < text.length; index += 1) {
            const character = text[index];
            const isSentenceEnd = '。！？!?'.includes(character)
                || (character === '.'
                    && (index === text.length - 1 || /\s|[”’"'」』】）》）\]]/.test(text[index + 1] || ''))
                    && !(/\d/.test(text[index - 1] || '') && /\d/.test(text[index + 1] || '')));
            if (!isSentenceEnd) continue;

            let end = index + 1;
            while (end < text.length && /[”’"'」』】）》）\]]/.test(text[end])) end += 1;
            return text.slice(0, end).trim();
        }
        return text;
    }

    /**
     * 初始化容器 HTML
     */
    initContainer() {
        this.fileTree.container.innerHTML = `
            <!-- 侧栏页眉承载应用标识与跨栏目的全局操作。 -->
            <div class="skin-masthead">
                <span class="skin-masthead__name" role="img" aria-label="Mark2"><span class="skin-masthead__word" aria-hidden="true">Mark</span><span class="skin-masthead__edition" aria-hidden="true">2</span></span>
                <div class="skin-masthead__actions">
                    <button
                        class="skin-masthead__action"
                        id="workspaceSearchAction"
                        type="button"
                        title="${t('workspaceSearch.title')}"
                        aria-label="${t('workspaceSearch.title')}"
                    >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <circle cx="11" cy="11" r="7"/>
                            <path d="m20 20-4-4"/>
                        </svg>
                    </button>
                </div>
            </div>
            <!-- 打开的文件区域 -->
            <div class="sidebar-section open-files-section">
                <div class="section-header" id="openFilesHeader">
                    <span class="section-title section-title__default">${t('sidebar.openFiles')}</span>
                    <span class="section-title section-title__writing">${t('sidebar.editorialOpenFiles')}</span>
                    <span class="section-has-items-hint" aria-hidden="true"></span>
                    <div class="section-header-actions">
                        <span class="section-collapse-indicator" aria-hidden="true">
                            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M2.5 4.5 6 8l3.5-3.5"/>
                            </svg>
                        </span>
                        <button
                            class="section-action-btn"
                            id="openFilesAction"
                            type="button"
                            title="${t('sidebar.openFile')}"
                            aria-label="${t('sidebar.openFile')}"
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                                <path d="M14 2v6h6"/>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="section-content" id="openFilesContent"></div>
            </div>

            <!-- 文件夹区域 -->
            <div class="sidebar-section folders-section">
                <div class="section-header" id="foldersHeader">
                    <span class="section-title section-title__default">${t('sidebar.folders')}</span>
                    <span class="section-title section-title__writing">${t('sidebar.editorialFolders')}</span>
                    <span class="section-has-items-hint" aria-hidden="true"></span>
                    <div class="section-header-actions">
                        <span class="section-collapse-indicator" aria-hidden="true">
                            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M2.5 4.5 6 8l3.5-3.5"/>
                            </svg>
                        </span>
                        <button
                            class="section-action-btn"
                            id="foldersAction"
                            type="button"
                            title="${t('sidebar.openFolder')}"
                            aria-label="${t('sidebar.openFolder')}"
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3z"/>
                                <path d="M3 9h18l-1.4 9.1A2 2 0 0 1 17.62 20H6.38a2 2 0 0 1-1.98-1.9z"/>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="section-content" id="foldersContent"></div>
            </div>
        `;

        this._observeSectionContent('openFilesContent', 'openFilesHeader');
        this._observeSectionContent('foldersContent', 'foldersHeader');

        const syncArticleTitles = () => {
            if (document.documentElement.dataset.workspaceProfile !== 'writing') return;
            this.fileTree.container.querySelectorAll('.tree-file.editorial-article').forEach((item) => {
                if (!['pending', 'loaded'].includes(item.dataset.articleTitleState)) {
                    this._enqueueArticleTitle(item, item.dataset.path, item.querySelector('.tree-item-name')?.dataset.fullName || '');
                }
            });
        };
        document.addEventListener('workspace-profile-changed', syncArticleTitles);
        this.fileTree.cleanupFunctions.push(() => document.removeEventListener('workspace-profile-changed', syncArticleTitles));

        const workspaceSearchAction = this.fileTree.container.querySelector('#workspaceSearchAction');
        if (workspaceSearchAction) {
            const cleanup = addClickHandler(workspaceSearchAction, (event) => {
                event.stopPropagation();
                void this.fileTree.executeCommand?.(COMMAND_IDS.WORKSPACE_SEARCH, {}, {
                    source: 'sidebar',
                });
            });
            this.fileTree.cleanupFunctions.push(cleanup);
        }

    }

    /**
     * 观察 section 内容变化，在有内容时给 header 添加 .has-items 类，
     * 用于折叠状态下显示小圆点提示。
     */
    _observeSectionContent(contentId, headerId) {
        const content = this.fileTree.container.querySelector(`#${contentId}`);
        const header = this.fileTree.container.querySelector(`#${headerId}`);
        if (!content || !header) return;

        const sync = () => {
            header.classList.toggle('has-items', content.children.length > 0);
        };
        sync();

        const observer = new MutationObserver(sync);
        observer.observe(content, { childList: true });
        this.fileTree.cleanupFunctions.push(() => observer.disconnect());
    }

    /**
     * 重新应用当前文件的选中状态
     */
    reapplyCurrentFileSelection() {
        if (!this.fileTree.currentFile) return;
        const normalized = this.fileTree.normalizePath(this.fileTree.currentFile);
        if (!normalized) return;

        // 用遍历 + 严格相等替代 CSS 属性选择器，避免 Windows 反斜杠/中文路径被 CSS 当作转义
        const fileItem = Array.from(this.fileTree.container.querySelectorAll('.tree-file'))
            .find(el => el.dataset.path === normalized) || null;
        if (fileItem && !fileItem.classList.contains('selected')) {
            fileItem.classList.add('selected');
        }
    }
}
