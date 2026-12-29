import { t } from '../i18n/index.js';
import { lineIcon } from '../icons/uiIcons.js';
import { isEditorial } from '../modules/document-library/documentNavigation.js';
import { navigationHistory } from '../modules/navigationHistory.js';
import { getPathIdentityKey } from '../utils/pathUtils.js';
import { isMac } from '../utils/platform.js';
import { addClickHandler } from '../utils/PointerHelper.js';

function node(tag, className, text = '') {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
}

function button(className, key, path) {
    const el = node('button', className, path ? '' : t(key));
    el.type = 'button';
    if (path) {
        el.title = t(key);
        el.setAttribute('aria-label', el.title);
        el.innerHTML = lineIcon(`<path d="${path}"/>`, { strokeWidth: 1.65 });
    }
    return el;
}

function docRow(item) {
    const row = node('button', 'classic-doc');
    row.type = 'button';
    row.title = item.path;
    row.append(node('span', '', item.label));
    return row;
}

/** 复用 TabManager 的文稿、改名、右键和关闭事务。两套皮肤共用同一组控件和导航状态。 */
export function setupClassicNavigation({
    tabManager, fileTree, recentFilesService, openFolderOnly, openFileOnly,
    openRecentPath, toggleSidebarVisibility, getManager, workspaceSearch,
}) {
    const sidebar = document.getElementById('sidebar');
    const tree = document.getElementById('fileTree');
    const header = document.getElementById('primaryPaneHeader');
    const tabs = tabManager.root;
    const library = document.getElementById('documentLibraryHost');
    let catalog = new Map();
    const controls = node('div', 'classic-segments');
    const files = button('', 'classic.files');
    const folderTree = button('', 'sidebar.folders');
    const outline = button('', 'classic.outline');
    const editorialActions = node('div', 'manuscript-actions');
    const newTabHost = node('div', 'manuscript-new');
    const openManuscript = button('', 'documentLibrary.open');
    editorialActions.append(newTabHost, openManuscript);
    controls.append(files, folderTree, outline, editorialActions);
    const openFolder = button('classic-open-folder', 'sidebar.openFolder');
    const list = node('div', 'classic-list');
    const heading = node('div', 'classic-caption');
    const caption = node('div', '');
    const count = node('span', '');
    const open = button('classic-icon', 'sidebar.openFile',
        'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 12h8M8 16h5');
    heading.append(caption, count, open);
    const recent = node('div', 'classic-recent');
    list.append(heading, recent);
    if (library) list.append(library);
    const switcher = button('titlebar-btn', 'classic.search', 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6');
    switcher.id = 'classicSwitcher';
    switcher.title += isMac ? '  ⌘P' : '  Ctrl+P';
    switcher.setAttribute('aria-expanded', 'false');
    const dialog = node('dialog', 'classic-picker');
    dialog.setAttribute('aria-label', t('classic.search'));
    const scopes = node('div', 'classic-scopes');
    const documents = button('', 'classic.documents');
    const fullText = button('', 'classic.fullText');
    documents.title = isMac ? '⌘P' : 'Ctrl+P';
    fullText.title = isMac ? '⇧⌘F' : 'Ctrl+Shift+F';
    scopes.append(documents, fullText);
    const workspace = document.getElementById('workspaceSearchHost');
    const workspaceInput = workspace.querySelector('.workspace-search__input');
    const input = node('input', '');
    const results = node('div', 'classic-results');
    dialog.append(scopes, input, results);

    let enabled = false;
    let previousSkin = document.documentElement.dataset.appSkin;
    let classicFolders = false;
    let previousList;
    let lastRoots = fileTree.getRootPaths().length;
    let peekTimer;
    let recentDocs = [];
    let matches = [];
    let cursor = 0;
    const isHidden = () => document.body.classList.contains('is-sidebar-hidden');
    const toc = () => getManager()?.toolbar?.tocPanel;
    const peeking = () => document.body.classList.contains('classic-peek');
    const listeners = [];
    function listen(target, type, fn, capture = false) {
        target.addEventListener(type, fn, capture);
        listeners.push(() => target.removeEventListener(type, fn, capture));
    }
    function click(target, fn, options) {
        listeners.push(addClickHandler(target, fn, options));
    }

    function dismissPeek() {
        clearTimeout(peekTimer);
        peekTimer = null;
        if (!peeking()) return;
        document.body.classList.remove('classic-peek');
        if (isHidden()) sidebar.setAttribute('aria-hidden', 'true');
    }

    function edge(event) {
        if (!enabled || !isHidden() || event.buttons || dialog.open) return;
        if (event.clientX > 9 && !peekTimer && !peeking()) return;
        if (peeking()) {
            if (event.clientX > sidebar.getBoundingClientRect().right && !document.querySelector('.file-tree-context-menu:not(.hidden)') && !tabManager.renamingTabId) dismissPeek();
        } else if (event.clientX > 9 || event.clientY < 36) {
            dismissPeek();
        } else if (!peekTimer) {
            peekTimer = setTimeout(() => {
                if (!enabled || !isHidden() || dialog.open) return;
                document.body.classList.add('classic-peek');
                sidebar.removeAttribute('aria-hidden');
            }, 260);
        }
    }

    function syncView() {
        if (!enabled) return;
        const panel = toc();
        if (panel?.container && panel.container.parentElement !== sidebar) sidebar.append(panel.container);
        const showing = Boolean(panel?.isVisible);
        folderTree.hidden = isEditorial();
        const folders = !folderTree.hidden && classicFolders;
        sidebar.dataset.classicView = showing ? 'outline' : folders ? 'folders' : 'files';
        files.setAttribute('aria-pressed', String(!showing && !folders));
        folderTree.setAttribute('aria-pressed', String(!showing && folders));
        outline.setAttribute('aria-pressed', String(showing));
        openFolder.hidden = showing || !folders || fileTree.getRootPaths().length > 0;
    }

    function showFiles(treeMode = false) {
        // 在 Editorial 查看文件或大纲时，保留 Classic 上次浏览的目录树。
        if (!isEditorial()) classicFolders = treeMode;
        else if (treeMode) return;
        if (toc()?.isVisible) getManager().toggleToc();
        syncView();
        if (!treeMode) tabManager.scrollActiveTabIntoView(tabs.querySelector('.active'));
    }

    // 文章标题只用于展示和匹配，改名、保存与定位始终使用真实文件名和路径。
    function displayTab(tab) {
        const label = isEditorial() && catalog.get(getPathIdentityKey(tab.path))?.label;
        return label ? { ...tab, label } : tab;
    }

    function syncLibrary(entries) {
        catalog = new Map(entries.map(entry => [getPathIdentityKey(entry.path), entry]));
        previousList = null;
        refreshList();
    }

    function refreshList() {
        if (!enabled) return;
        const openDocs = tabManager.getAllTabs();
        if (isEditorial()) {
            const byId = new Map(openDocs.map(tab => [tab.id, tab]));
            for (const row of tabManager.getRenderedTabElements()) {
                const label = row.querySelector('.tab-label');
                const tab = byId.get(row.dataset.tabId);
                if (!tab || !label) continue;
                const entry = catalog.get(getPathIdentityKey(tab.path));
                const text = entry?.label || tab.label;
                if (label.textContent !== text) label.textContent = text;
                let excerpt = row.querySelector('.manuscript-excerpt');
                if (!entry?.excerpt) {
                    excerpt?.remove();
                    continue;
                }
                if (!excerpt) {
                    excerpt = node('span', 'manuscript-excerpt');
                    label.after(excerpt);
                }
                if (excerpt.textContent !== entry.excerpt) excerpt.textContent = entry.excerpt;
            }
        }
        const paths = JSON.stringify(openDocs.map(tab => tab.path));
        if (previousList === paths && !tabManager.renamingTabId && !dialog.open) return;
        previousList = paths;
        count.textContent = String(openDocs.length);
        heading.hidden = isEditorial() && !openDocs.length;
        const opened = new Set(openDocs.map(tab => getPathIdentityKey(tab.path)));
        recent.replaceChildren();
        if (isEditorial()) {
            recentDocs = [...catalog.values()].filter(entry => !entry.temporary && !opened.has(getPathIdentityKey(entry.path)));
        } else {
            recentDocs = recentFilesService.getRecentFiles(20)
                .filter(item => !opened.has(getPathIdentityKey(item.path)) && !item.path.startsWith('untitled://'))
                .map(({ path }) => ({ path, label: path.split(/[\\/]/).pop() }));
            if (recentDocs.length) {
                recent.append(node('div', 'classic-caption', t('classic.recent')), ...recentDocs.slice(0, 10).map(docRow));
            }
        }
        if (tabManager.renamingTabId) {
            if (isHidden()) toggleSidebarVisibility();
            showFiles();
        }
        if (dialog.open && workspace.hidden) filter();
    }

    function select(item) {
        if (!item) return;
        dismissPeek();
        if (dialog.open) closeSearch();
        if (item.id) tabManager.setActiveTab(item.id);
        else void openRecentPath(item.path);
    }

    function highlight() {
        const choices = results.querySelectorAll('button');
        choices.forEach((el, i) => {
            el.classList.toggle('current', i === cursor && matches.length > 0);
        });
        choices[cursor]?.scrollIntoView({ block: 'nearest' });
    }

    function filter() {
        const query = input.value.trim().toLocaleLowerCase();
        const visits = new Map(navigationHistory.classicVisits().map((path, i) => [path, i]));
        const rank = tab => visits.get(tab.path) ?? Infinity;
        const match = item => (item.label + ' ' + item.path).toLocaleLowerCase().includes(query);
        const opened = tabManager.getAllTabs().map(displayTab).filter(match).sort((a, b) => rank(a) - rank(b));
        const recentMatches = recentDocs.filter(match);
        matches = [...opened, ...recentMatches];
        cursor = opened[0]?.id === tabManager.activeTabId && matches.length > 1 ? 1 : 0;
        results.replaceChildren();
        for (const [key, docs] of [['classic.open', opened], [isEditorial() ? 'documentLibrary.title' : 'classic.recent', recentMatches]]) {
            if (!docs.length) continue;
            results.append(node('div', 'classic-caption', t(key)));
            for (const item of docs) {
                const row = docRow(item);
                row.tabIndex = -1;
                const current = item.id && item.id === tabManager.activeTabId;
                row.classList.toggle('is-current', Boolean(current));
                const action = current ? 'classic.current' : item.id ? 'classic.activate' : 'classic.load';
                row.append(node('small', '', t(action)));
                results.append(row);
            }
        }
        if (!matches.length) results.append(node('div', 'classic-caption', t('search.noMatches')));
        highlight();
    }

    // 两种搜索共用弹窗，切换范围保留关键词。全文检索仍由原控制器处理。
    function search(text) {
        const opening = !dialog.open;
        const query = opening ? (text ? workspaceInput.value : '')
            : workspace.hidden ? input.value : workspaceInput.value;
        dismissPeek();
        documents.setAttribute('aria-pressed', String(!text));
        fullText.setAttribute('aria-pressed', String(text));
        input.hidden = results.hidden = text;
        if (opening) {
            dialog.showModal();
            switcher.setAttribute('aria-expanded', 'true');
        }
        if (text) {
            workspaceSearch.show(query);
        } else {
            if (!workspace.hidden) workspaceSearch.hide();
            input.value = query;
            filter();
            input.focus();
            input.select();
        }
    }

    function pick() { search(false); }
    function searchText() { search(true); }
    function closeSearch() {
        if (!workspace.hidden) workspaceSearch.hide();
        if (dialog.open) dialog.close();
        switcher.setAttribute('aria-expanded', 'false');
    }

    function keydown(event) {
        if (!enabled || event.isComposing || event.defaultPrevented) return;
        if (!dialog.open && !event.ctrlKey && !event.metaKey && event.key !== 'Escape') return;
        if (document.querySelector('dialog[open]:not(.classic-picker), .settings-modal:not(.hidden)')) return;
        // 编辑器内保留已绑定的 Markdown 缩进快捷键。
        if (!dialog.open && (isMac ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey
            && ['[', ']'].includes(event.key) && !event.target.closest('input, textarea, [contenteditable=true]')) {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === '[') void navigationHistory.goBack();
            else void navigationHistory.goForward();
            return;
        }
        if (!dialog.open && event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'Tab') {
            const docs = tabManager.getAllTabs();
            if (docs.length < 2) return;
            event.preventDefault();
            event.stopPropagation();
            const index = docs.findIndex(tab => tab.id === tabManager.activeTabId);
            select(docs[(index + (event.shiftKey ? -1 : 1) + docs.length) % docs.length]);
            return;
        }
        if (event.key === 'Escape' && peeking()) return dismissPeek();
        if ((isMac ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey
            && event.key.toLowerCase() === 'p') {
            event.preventDefault();
            event.stopPropagation();
            pick();
            return;
        }
        if (!dialog.open) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            return closeSearch();
        }
        if ((isMac ? event.metaKey : event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
            event.preventDefault();
            event.stopPropagation();
            return searchText();
        }
        if (event.target !== input || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        event.stopPropagation();
        event.preventDefault();
        if (event.key === 'Enter') return select(matches[cursor]);
        if (!matches.length) return;
        cursor = (cursor + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
        highlight();
    }

    const rows = new MutationObserver(refreshList);
    const syncOutline = () => { outline.disabled = !document.body.classList.contains('is-paper-view'); };
    const paper = new MutationObserver(syncOutline);
    const size = new ResizeObserver(() => {
        if (!enabled) return;
        if (!isHidden()) dismissPeek();
        const width = sidebar.getBoundingClientRect().width;
        if (width) document.body.style.setProperty('--classic-rail', width + 'px');
    });
    function syncRoots() {
        if (!enabled) return;
        const next = fileTree.getRootPaths().length;
        if (!isEditorial() && next > lastRoots) showFiles(true);
        else if (next !== lastRoots) syncView();
        lastRoots = next;
    }
    function syncProfile() {
        const editorial = isEditorial();
        files.textContent = t(editorial ? 'documentLibrary.files' : 'classic.files');
        caption.textContent = t(editorial ? 'documentLibrary.writing' : 'classic.open');
        editorialActions.hidden = !editorial;
        tabManager.newTabHost = editorial ? newTabHost : null;
        if (!editorial) newTabHost.replaceChildren();
        input.placeholder = t(isEditorial() ? 'documentLibrary.search' : 'classic.hint');
        input.setAttribute('aria-label', input.placeholder);
        if (enabled) {
            if (previousSkin !== document.documentElement.dataset.appSkin) {
                previousSkin = document.documentElement.dataset.appSkin;
                previousList = null;
                syncView();
                tabManager.render();
                refreshList();
            }
            return;
        }
        enabled = true;
        sidebar.insertBefore(controls, tree);
        sidebar.insertBefore(list, tree);
        sidebar.insertBefore(openFolder, tree);
        list.insertBefore(tabs, recent);
        document.getElementById('documentSearch').before(switcher);
        if (!workspace.hidden) workspaceSearch.hide();
        dialog.append(workspace);
        document.body.append(dialog);
        tabManager.vertical = true;
        tabManager.render();
        rows.observe(tabManager.container, { childList: true });
        size.observe(sidebar);
        paper.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        syncOutline();
        lastRoots = fileTree.getRootPaths().length;
        syncView();
        refreshList();
    }

    function detach() {
        if (!enabled) return;
        enabled = false;
        rows.disconnect();
        size.disconnect();
        paper.disconnect();
        dismissPeek();
        closeSearch();
        if (library) sidebar.prepend(library);
        sidebar.prepend(workspace);
        header.prepend(tabs);
        if (toc()?.container) document.getElementById('contentArea').append(toc().container);
        delete sidebar.dataset.classicView;
        document.body.style.removeProperty('--classic-rail');
        for (const el of [controls, list, openFolder, switcher, dialog]) el.remove();
        tabManager.newTabHost = null;
        tabManager.vertical = false;
        tabManager.render();
    }

    // 固定入口只切换视图，保留树的展开状态和滚动位置。
    click(files, () => {
        if (sidebar.dataset.classicView !== 'files') showFiles();
    });
    click(folderTree, () => showFiles(true));
    click(openFolder, openFolderOnly);
    click(outline, () => {
        if (!toc()?.isVisible) getManager()?.toggleToc();
    });
    async function showFolders() {
        if (isEditorial()) return;
        if (!fileTree.getRootPaths().length) await openFolderOnly();
        if (enabled && fileTree.getRootPaths().length) {
            if (isHidden() && !peeking()) toggleSidebarVisibility();
            showFiles(true);
        }
    }
    click(openManuscript, openFileOnly);
    click(open, openFileOnly);
    click(documents, pick);
    click(fullText, searchText);
    click(switcher, pick);
    function chosen(container, event) {
        return Array.from(container.querySelectorAll('button')).indexOf(event.target.closest('button'));
    }
    click(recent, event => select(recentDocs[chosen(recent, event)]));
    click(results, event => select(matches[chosen(results, event)]));
    click(dialog, event => {
        // 结果行已交给工作区控制器导航；关闭弹层后再由编辑器显示命中位置。
        if (event.target.closest('[data-result-index]')) return closeSearch();
        if (event.target !== dialog) return;
        const { left, right, top, bottom } = dialog.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) closeSearch();
    });
    click(sidebar, event => {
        if (enabled && peeking() && !event.target.closest('.tab-close') &&
            event.target.closest('.tab:not(.is-renaming), .tree-file, .toc-panel__item, .document-library__entry')) dismissPeek();
    }, { capture: true });
    listen(dialog, 'cancel', event => { event.preventDefault(); closeSearch(); });
    listen(dialog, 'keydown', event => event.stopPropagation());
    listen(input, 'input', filter);
    listen(tabs, 'keydown', event => {
        if (enabled && event.target.matches('.tab') && ['Enter', ' '].includes(event.key)) {
            event.preventDefault();
            tabManager.setActiveTab(event.target.dataset.tabId);
        }
    });
    listen(document, 'keydown', keydown, true);
    listen(document, 'pointermove', edge);
    listen(document.documentElement, 'pointerleave', dismissPeek);
    listen(document, 'workspace-profile-changed', syncProfile);
    listen(document, 'toc-visibility-changed', event => {
        if (!enabled) return;
        if (event.detail.isVisible && isHidden() && !peeking() && event.detail.userInitiated) toggleSidebarVisibility();
        syncView();
    });
    listen(document, 'recent-files-changed', () => {
        previousList = null;
        refreshList();
    });
    syncProfile();
    return {
        get active() { return enabled; },
        get docs() { return tabManager.getAllTabs().map(displayTab); },
        pick, searchText, showFolders, syncRoots, syncLibrary,
        revealFiles() {
            if (isHidden()) toggleSidebarVisibility();
            showFiles();
        },
        revealOutline() {
            if (isHidden()) toggleSidebarVisibility();
            if (!toc()?.isVisible) getManager()?.toggleToc();
        },
        dispose() {
            for (const cleanup of listeners) cleanup();
            detach();
        },
    };
}
