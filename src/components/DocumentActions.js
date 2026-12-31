import { actionIcon } from '../icons/uiIcons.js';
import { createMenuBranches, positionMenu } from './menuSurface.js';
import { COMMAND_IDS as CMD } from '../core/commands/commandIds.js';
import { t } from '../i18n/index.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { isMac } from '../utils/platform.js';
import { renderClassicDocumentMenu, renderClassicHeader } from './ClassicDocumentMenu.js';
import { countReadingWords } from '../modules/readingStatus.js';
import { BUTTON_CONFIG, SELECT_CONFIGS } from './markdown-toolbar/toolbarConfig.js';
import { editFormula, renderObjectMenu } from './markdown-editor/objectMenu.js';
import { tableTarget } from './markdown-editor/objectEditing.js';
import { marginTarget } from './markdown-editor/marginTarget.js';
import { folded, sectionRange, toggleSection } from './markdown-editor/sectionFolds.js';
import { beginBlockEdit } from './markdown-editor/blockEditing.js';
import { captureActionTarget, levels, styles, insertions, currentStyle, changeStyle, insertBlock, slashQuery, matchesAction } from './markdown-editor/documentEditing.js';

const marks = ['bold', 'italic', 'strikethrough', 'code', 'link', 'clearFormatting'];
const heading = level => t('settings.kb.mdHeading' + level);
const label = id => id === 'mathBlock' ? t('document.mathBlock') : t('toolbar.' + id);
const shortcut = isMac ? '⇧⌘P' : 'Ctrl+Shift+P';

function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
}

export function setupDocumentActions({
    classicNavigation, getManager, getContext, getDocument, toggleSidebar, showDocumentTask, execute, getModified, isUntitled, onError,
}) {
    const trigger = document.getElementById('documentActions');
    const search = document.getElementById('documentSearch');
    const title = document.getElementById('paperTitle');
    const sidebar = document.getElementById('sidebarToggle');
    const panel = element('div', 'document-actions');
    panel.setAttribute('role', 'menu');
    panel.hidden = true;
    document.body.append(panel);
    for (const [button, key] of [[trigger, 'document.actions'], [search, 'document.search'], [sidebar, 'menu.toggleSidebar']]) {
        button.title = t(key);
        button.setAttribute('aria-label', button.title);
    }
    search.title += '  ' + shortcut;

    for (const [button, id] of [[trigger, 'more'], [sidebar, 'side'], [search, 'search']]) {
        button.innerHTML = actionIcon(id, { size: 17 });
    }
    const theme = document.getElementById('theme-toggle');
    if (theme) theme.innerHTML = ['sun', 'moon'].map(id => actionIcon(id, { size: 17, className: 'icon-' + id })).join('');

    const handlers = new WeakMap();
    const itemCleanups = [];
    function clearItems() {
        for (const dispose of itemCleanups) dispose();
        itemCleanups.length = 0;
    }
    let back, restore, mode, frame, menuRelease, branches, marginTrigger;
    function close(returnFocus = false) {
        marginTrigger?.setAttribute('aria-expanded', 'false');
        marginTrigger = null;
        if (menuRelease != null) cancelAnimationFrame(menuRelease);
        menuRelease = null;
        branches?.dispose();
        branches = null;
        panel.hidden = true;
        clearItems();
        panel.replaceChildren();
        trigger.setAttribute('aria-expanded', 'false');
        search.setAttribute('aria-expanded', 'false');
        if (returnFocus) restore?.();
        back = restore = mode = null;
    }

    function open(kind, x, y, keyboard = false, object = null, query = '') {
        const manager = getManager();
        if (!manager?.isInitialized || trigger.hidden) return;
        if (!manager.editorInstance || manager.editorInstance.isDestroyed) return;
        const { valid, sameDocument, restoreCursor, documentPath, editor, rich, doc, selection, editable } = captureActionTarget(getContext, getManager);
        const classicMore = kind === 'more' && classicNavigation?.active;
        if (!rich && kind !== 'more' && !(kind === 'search' && classicNavigation?.active)) return;
        const active = rich && currentStyle(editor);
        const anchor = object?.margin;
        const selected = rich && !selection.empty;
        const checkTarget = kind === 'object' ? () => {
            if (!sameDocument()) return false;
            if (object.node.type.name === 'table') return restoreCursor();
            return valid();
        } : kind === 'heading' || anchor || (kind === 'text' && !selected) ? restoreCursor : valid;
        const run = (id, payload) => manager.executeMarkdownAction(id, payload);
        const command = id => () => execute(id);
        const focus = () => {
            if (valid() && rich) editor.view.focus();
            else if (!rich) trigger.focus();
        };

        let surface = panel;
        function item(name, action, { parent = surface, more = false, hint, icon } = {}) {
            const button = element('button', more ? 'has-more' : '');
            button.type = 'button';
            button.setAttribute('role', 'menuitem');
            const svg = actionIcon(icon);
            if (svg) {
                const glyph = element('span', 'document-glyph');
                glyph.innerHTML = svg;
                button.append(glyph);
            }
            if (parent === panel) branches?.hover(button);
            button.append(element('span', '', name));
            if (hint) button.append(element('kbd', '', hint));
            const activate = () => {
                if (!checkTarget()) return close();
                if (!more) close(panel.contains(document.activeElement));
                try { Promise.resolve(action()).catch(onError); } catch (error) { onError(error); }
            };
            handlers.set(button, activate);
            itemCleanups.push(addClickHandler(button, event => {
                if (menuRelease != null) return;
                // 轻点在 pointerup 时已经命中。保留原按钮到本次抬起结束，
                // 防止后续 mouseup/click 命中菜单下方的编辑区或下一层菜单。
                if (event.type === 'pointerup' && (classicMore || anchor || ['text', 'heading', 'blank', 'object', 'slash'].includes(kind))) {
                    menuRelease = requestAnimationFrame(() => {
                        menuRelease = null;
                        activate();
                    });
                } else activate();
            }, { preventDefault: true }));
            parent.append(button);
            return button;
        }
        const divider = () => surface.append(element('hr'));
        function submenu(name, icon, render) {
            const menu = element('section', 'document-actions menu-branch');
            menu.setAttribute('role', 'menu');
            menu.setAttribute('aria-label', name);
            menu.hidden = true;
            const button = item(name, () => show(), { more: true, icon });
            const previous = surface;
            surface = menu;
            const backButton = item(name, () => branches.hide(true), { more: true, icon: 'left' });
            backButton.className = 'back';
            backButton.hidden = true;
            const show = branches.bind(button, menu, backButton);
            render();
            surface = previous;
            panel.append(menu);
        }
        function group(name, render, icon) {
            if (branches) return submenu(name, icon, render);
            item(name, () => page(render, name), { more: true, icon });
        }
        const action = id => item(BUTTON_CONFIG[id].title, () => run(id), { icon: id });
        const choices = id => SELECT_CONFIGS[id].items.forEach(({ value, label }) =>
            item(label, () => id === 'heading' ? run(id, { level: value }) : run(value),
                { icon: id === 'heading' ? value ? 'heading' + value : 'paragraph' : value }));
        const format = () => marks.forEach(action);
        const writing = () => item(t('toolbar.aiWriting'), () => manager.toolbar.aiMenu?.toggle(trigger), { icon: 'ai' });
        const chat = () => item(t('aiFileTask.workspaceTitle'), () => showDocumentTask(documentPath), { icon: 'ai' });
        const canWrite = editable && manager.getAiWritingState().hasApiKey;

        async function insert(id, where) {
            let payload;
            if (id === 'image') {
                payload = await manager.toolbar.tipTap.chooseImage();
                if (!payload) return focus();
            } else if (id === 'mathBlock') {
                const { showMathBlockDialog } = await import('./markdown-toolbar/InsertDialogs.js');
                if (!valid()) return;
                const result = await showMathBlockDialog({ anchor: editor.view.coordsAtPos(selection.from) });
                if (!result?.latex) return focus();
                payload = { type: id, attrs: { latex: result.latex } };
            }
            if (valid()) insertBlock(editor, id, id === 'image' && where === 'cursor' ? 'figure' : where, payload);
        }
        function insertMenu(where) {
            const grid = element('section', 'document-grid');
            surface.append(grid);
            for (const id of insertions) {
                if (!matchesAction(query, label(id), id, aliases(id))) continue;
                item(label(id), () => insert(id, where), { parent: grid, icon: id });
            }
            if (!grid.childElementCount) return close();
            if (where === 'slash') grid.firstChild.classList.add('hot');
            else if (where === 'here') {
                divider();
                item(t('menu.paste'), command(CMD.EDITOR_PASTE), { icon: 'paste' });
                item(t('document.search'), () => open('search'), { hint: shortcut, icon: 'search' });
            }
        }
        function marginInsert() {
            panel.append(element('div', '', t('document.insertHere')));
            for (const id of ['image', 'table', 'mathBlock', 'codeBlock', 'quote']) {
                item(label(id), () => insert(id, 'here'), { icon: id });
            }
            item(t('margin.subtitle'), () => changeStyle(editor, 'heading2'), { icon: 'heading2' });
        }
        function quoteMenu() {
            panel.append(element('div', '', t('margin.quoteStyle')));
            for (const [style, name] of [[null, 'normal'], ['QUOTE', 'excerpt'], ['TIP', 'tip']]) {
                const button = item(t('margin.' + name), () => {
                    if (style !== object.node.attrs.quoteStyle) {
                        const tr = editor.state.tr;
                        beginBlockEdit({ tr });
                        editor.view.dispatch(tr.setNodeAttribute(object.pos, 'quoteStyle', style));
                    }
                    editor.view.focus();
                }, { icon: style === 'TIP' ? 'tip' : 'quote' });
                button.setAttribute('aria-pressed', String(style === object.node.attrs.quoteStyle));
            }
            divider();
            item(t('document.changeTo', { style: label('paragraph') }),
                () => editor.chain().focus().command(beginBlockEdit).unsetBlockquote().run(), { icon: 'paragraph' });
        }
        function levelMenu() {
            const current = selection.$cursor.parent.attrs.level;
            const caption = element('div', '', heading(current));
            caption.append(element('kbd', '', (isMac ? '⌘ ' : 'Ctrl + ') + current));
            const row = element('section', 'level-options');
            panel.append(caption, row);
            for (const level of levels) {
                const id = 'heading' + level;
                const button = item(String(level), () => {
                    changeStyle(editor, id);
                    // 换级会替换标题 DOM。把编辑器保留的光标同步回 WebView。
                    editor.view.focus();
                }, { parent: row });
                button.setAttribute('aria-label', heading(level));
                button.setAttribute('aria-pressed', String(id === active));
            }
            if (sectionRange(doc, object.pos)) {
                divider();
                item(t(folded(editor.state, object.pos) ? 'margin.expand' : 'margin.collapse'),
                    () => toggleSection(editor.view, object.pos), { icon: folded(editor.state, object.pos) ? 'right' : 'down' });
            }
        }
        function styleMenu() {
            if (!rich) { choices('heading'); choices('list'); action('quote'); action('codeBlock'); return; }
            const grid = element('section', 'document-grid levels');
            surface.append(element('div', '', t('document.headingLevel')), grid);
            for (const level of levels) {
                const id = 'heading' + level;
                const button = item(heading(level), () => changeStyle(editor, id), { parent: grid, icon: id });
                button.setAttribute('aria-pressed', String(id === active));
            }
            divider();
            for (const id of styles) {
                if (id === active) continue;
                item(t('document.changeTo', { style: label(id) }), () => changeStyle(editor, id), { icon: id });
            }
            if (kind === 'heading') {
                divider();
                group(t('document.insertBelow'), () => insertMenu('below'), 'plus');
            }
        }
        function classicHeader() {
            const current = classicNavigation.docs.find(tab => tab.path === documentPath);
            const model = getDocument(documentPath);
            const details = {
                path: documentPath, label: current?.label, untitled: isUntitled(documentPath), model,
                text: rich ? doc.textBetween(0, doc.content.size, ' ')
                    : manager.rawEditorInstance?.getValue?.() ?? model?.getContent() ?? '',
            };
            const unsubscribe = renderClassicHeader(panel, details);
            if (unsubscribe) itemCleanups.push(unsubscribe);
            return details;
        }
        function info() {
            if (classicMore) {
                if (classicHeader().untitled) return;
                divider();
            }
            panel.append(element('div', '', documentPath));
            if (isUntitled(documentPath)) return;
            const modified = element('div');
            panel.append(modified);
            getModified(documentPath).then(time => {
                if (time) modified.textContent = t('document.modified', { time });
            }).catch(onError);
            item(t(classicMore && isMac ? 'classic.finder' : 'contextMenu.revealInFileManager'),
                () => execute(CMD.WORKSPACE_REVEAL_IN_FINDER, { path: documentPath }), { icon: 'folder' });
        }
        function moreMenu() {
            if (!classicMore) return editorMenu();
            renderClassicDocumentMenu({
                submenu, item, divider, execute, shortcut, rich, details: classicHeader(),
                search: () => open('search'),
                chat: () => showDocumentTask(documentPath),
                card: () => run('cardExport'),
                info: () => page(info, t('document.info')),
            });
        }
        function editorMenu() {
            if (rich) {
                const count = countReadingWords(doc.textBetween(selected ? selection.from : 0, selected ? selection.to : doc.content.size, ' '));
                panel.append(element('div', '', t(selected ? 'statusBar.selected' : 'statusBar.wordTotal', { count })));
                item(t('statusBar.toc'), command(CMD.FEATURE_TOC_TOGGLE), { icon: 'list' });
                item(t('menu.toggleSidebar'), toggleSidebar, { icon: 'side' });
            }
            action('toggleViewMode');
            if (rich) item(t('menu.toggleTheme'), command(CMD.THEME_TOGGLE), { icon: 'moon' });
            divider();
            item(t('menu.undo'), command(CMD.EDITOR_UNDO), { icon: 'undo' });
            item(t('menu.redo'), command(CMD.EDITOR_REDO), { icon: 'redo' });
            group(t('menu.edit'), () => {
                choices('copy');
                if (!rich || editable) { divider(); format(); }
            }, 'edit');
            if (!rich || editable) {
                group(t('document.styles'), styleMenu, 'text');
                group(t('document.insert'), () => {
                    choices('insert');
                    if (rich) {
                        item(label('mathBlock'), () => run('mathBlock'), { icon: 'mathBlock' });
                        action('codeBlock');
                    }
                }, 'plus');
            }
            divider();
            group(t('document.share'), () => { action('cardExport'); action('shareLink'); }, 'share');
            if (canWrite && !manager.isVisible) group('AI', () => { writing(); chat(); }, 'ai');
            else chat();
            group(t('document.info'), info, 'info');
            if (title.getClientRects().length) {
                divider();
                item(t('tab.newTab'), command(CMD.DOCUMENT_NEW_UNTITLED), { icon: 'plus' });
                item(t('settings.kb.closeTab'), command(CMD.DOCUMENT_CLOSE_TAB), { icon: 'close' });
            }
        }
        function textMenu() {
            if (selected) {
                const row = element('section', 'document-marks');
                panel.append(row);
                for (const id of marks) {
                    const button = item('', () => run(id), { parent: row, icon: id });
                    button.title = label(id);
                    button.setAttribute('aria-label', button.title);
                }
                divider();
                item(t('menu.copy'), command(CMD.EDITOR_COPY), { icon: 'copy' });
                item(t('menu.cut'), command(CMD.EDITOR_CUT), { icon: 'cut' });
                item(t('menu.paste'), command(CMD.EDITOR_PASTE), { icon: 'paste' });
            } else {
                group(t('document.styles'), styleMenu, 'text');
                if (selection.$from.parent.type.name === 'paragraph') {
                    group(t('document.insertHere'), () => insertMenu('cursor'), 'plus');
                } else {
                    group(t('document.insertBelow'), () => insertMenu('below'), 'plus');
                }
                divider();
                item(t('menu.paste'), command(CMD.EDITOR_PASTE), { icon: 'paste' });
                group(t('document.format'), format, 'bold');
            }
            if (canWrite) writing();
            divider();
            item(t('document.search'), () => open('search'), { hint: shortcut, icon: 'search' });
        }
        function objectMenu() {
            renderObjectMenu({
                object, editor, item, divider, page, panel, valid: sameDocument, cleanups: itemCleanups,
                chooseImage: initial => manager.toolbar.tipTap.chooseImage(initial), type: label(object.node.type.name),
            });
        }
        function aliases(id) {
            if (id === 'horizontalRule') return t('document.ruleAliases') + ' hr ---';
            if (id === 'mathBlock') return 'latex math $$';
            return id.startsWith('heading') ? 'h' + id.slice(-1) + ' 标题' + id.slice(-1) : '';
        }
        const commandIcons = {
            [CMD.FEATURE_TOC_TOGGLE]: 'toc', [CMD.EDITOR_FIND]: 'search',
            [CMD.EDITOR_UNDO]: 'undo', [CMD.EDITOR_REDO]: 'redo',
            [CMD.VIEW_TOGGLE_SIDEBAR]: 'side', [CMD.THEME_TOGGLE]: 'moon',
            [CMD.TOOLBAR_TOGGLE_MARKDOWN]: 'tools', [CMD.VIEW_TOGGLE_STATUS_BAR]: 'status',
            [CMD.VIEW_TOGGLE_SOURCE_MODE]: 'code', [CMD.APP_SETTINGS]: 'tune',
            [CMD.DOCUMENT_SAVE]: 'save', [CMD.EXPORT_PDF]: 'file',
            [CMD.EXPORT_IMAGE]: 'image', [CMD.EXPORT_IMAGE_MOBILE]: 'mobile',
        };
        function palette() {
            const input = element('input');
            input.type = 'text';
            input.placeholder = t('document.searchHint');
            input.setAttribute('aria-label', t('document.search'));
            input.autocomplete = 'off';
            const results = element('section', 'document-results');
            panel.append(input, results);
            function filter() {
                clearItems();
                results.replaceChildren();
                function result(id, name, handler) {
                    if (matchesAction(input.value, name, id, aliases(id))) item(name, handler, { parent: results, icon: commandIcons[id] || id });
                }
                if (editable) {
                    for (const id of ['table', 'horizontalRule', 'image', 'mathBlock', 'video', ...marks, 'emoji']) {
                        result(id, label(id), () => run(id));
                    }
                    for (const level of levels) result('heading' + level, heading(level), () => changeStyle(editor, 'heading' + level));
                    for (const id of styles) result(id, label(id), () => changeStyle(editor, id));
                }
                for (const [key, id] of [
                    ['statusBar.toc', CMD.FEATURE_TOC_TOGGLE], ['settings.kb.find', CMD.EDITOR_FIND],
                    ['menu.undo', CMD.EDITOR_UNDO], ['menu.redo', CMD.EDITOR_REDO],
                    ['menu.toggleSidebar', CMD.VIEW_TOGGLE_SIDEBAR], ['menu.toggleTheme', CMD.THEME_TOGGLE],
                    ['menu.toggleToolbar', CMD.TOOLBAR_TOGGLE_MARKDOWN], ['menu.toggleStatusBar', CMD.VIEW_TOGGLE_STATUS_BAR],
                    ['toolbar.toggleViewMode', CMD.VIEW_TOGGLE_SOURCE_MODE], ['menu.settings', CMD.APP_SETTINGS],
                    ['menu.save', CMD.DOCUMENT_SAVE], ['menu.exportPdf', CMD.EXPORT_PDF],
                ]) result(id, t(key), command(id));
                if (classicNavigation?.active) {
                    result(CMD.EXPORT_IMAGE, t('menu.exportImage'), command(CMD.EXPORT_IMAGE));
                    result(CMD.EXPORT_IMAGE_MOBILE, t('menu.exportImageMobile'), command(CMD.EXPORT_IMAGE_MOBILE));
                    result('copyPlainText', t('toolbar.copyPlainText'), command(CMD.DOCUMENT_COPY_PLAIN_TEXT));
                    result('aiChat', t('aiFileTask.workspaceTitle'), () => showDocumentTask(documentPath), { icon: 'ai' });
                    if (canWrite) result('aiWriting', t('toolbar.aiWriting'), () => manager.toolbar.aiMenu?.toggle(trigger), { icon: 'ai' });
                }
                for (const id of ['cardExport', 'shareLink', 'copyMarkdown']) result(id, label(id), () => run(id));
                if (results.firstChild) results.firstChild.classList.add('hot');
                else results.append(element('div', '', t('search.noMatches')));
                results.scrollTop = 0;
            }
            input.addEventListener('input', filter);
            filter();
        }

        const main = {
            more: moreMenu, heading: styleMenu, levels: levelMenu, text: textMenu, object: objectMenu,
            marginInsert, quote: quoteMenu,
            blank: () => insertMenu('here'), slash: () => insertMenu('slash'), search: palette,
        }[kind];
        function page(render, name) {
            close();
            mode = kind;
            if (!name && (classicMore || (kind === 'text' && !selected))) branches = createMenuBranches(panel);
            restore = focus;
            panel.classList.toggle('is-search', kind === 'search');
            panel.classList.toggle('is-levels', kind === 'levels');
            panel.classList.toggle('is-margin', Boolean(anchor));
            panel.classList.toggle('classic-more', Boolean(classicMore));
            panel.hidden = false;
            if (anchor) {
                marginTrigger = object.trigger;
                marginTrigger.setAttribute('aria-expanded', 'true');
                // Opening a different file from Finder bypasses the outside pointer handler.
                const invalidate = () => { if (!valid()) close(); };
                editor.on('transaction', invalidate);
                itemCleanups.push(() => editor.off('transaction', invalidate));
            }
            if (kind === 'more') trigger.setAttribute('aria-expanded', 'true');
            if (kind === 'search') search.setAttribute('aria-expanded', 'true');
            if (name) {
                back = () => page(main);
                item(name, back, { more: true, icon: 'left' }).className = 'back';
                divider();
            }
            render();
            if (panel.hidden) return;
            const left = kind === 'search' ? (innerWidth - panel.offsetWidth) / 2 : kind === 'more' ? x - panel.offsetWidth : x;
            let top = kind === 'search' ? innerHeight * 0.12 : y;
            if (anchor && y + panel.offsetHeight > innerHeight - 6) {
                top = anchor.top - panel.offsetHeight - 4;
            }
            positionMenu(panel, left, top);
            panel.scrollTop = 0;
            if (kind === 'search') panel.querySelector('input').focus({ preventScroll: true });
            else if (keyboard) panel.querySelector('button')?.focus({ preventScroll: true });
        }
        page(main);
    }

    function targetEditor(event) {
        const manager = getManager();
        if (event.defaultPrevented || manager?.editorType !== 'tiptap' || trigger.hidden) return;
        const editor = manager.editorInstance;
        if (!editor || editor.isDestroyed || !editor.isEditable || editor.view.composing
            || event.target.closest('input, textarea, .csv-table, .csv-table-node, a, button')) return;
        const { dom } = editor.view;
        if (dom.contains(event.target)) return editor;
        if (event.type === 'contextmenu' && event.target.contains(dom)
            && dom.closest('.view-pane.markdown-pane')?.contains(event.target)) return editor;
    }

    // 在右侧页边距按同一水平线命中标题，避免 posAtCoords 落到下一段或返回空值。
    function headingAt(view, target, x, y) {
        const { dom } = view;
        if (target.contains(dom)) {
            const bounds = dom.getBoundingClientRect();
            const middle = (bounds.left + bounds.right) / 2;
            if (x < middle) return;
            target = dom.ownerDocument.elementFromPoint(middle, y);
        }
        const heading = target?.closest('h1,h2,h3,h4,h5,h6');
        if (!heading || !dom.contains(heading) || heading.closest('table, [contenteditable=false]')) return;
        const start = view.posAtDOM(heading, 0);
        const $start = view.state.doc.resolve(start);
        if ($start.parent.type.name !== 'heading') return;
        const range = document.createRange();
        range.selectNodeContents(heading);
        return { start, end: $start.end(), right: range.getBoundingClientRect().right };
    }

    function contextMenu(event) {
        const editor = targetEditor(event);
        if (!editor || event.shiftKey) return;
        const { view, state } = editor;
        const { clientX: x, clientY: y } = event;
        const cell = event.target.closest('td, th');
        if (cell && view.dom.contains(cell)) {
            const start = view.posAtDOM(cell, 0);
            if (start < 0) return;
            const $start = state.doc.resolve(start);
            if (!['cell', 'header_cell'].includes($start.parent.type.spec.tableRole)) return;
            event.preventDefault();
            editor.commands.setTextSelection(start + 1);
            const object = tableTarget(editor.state);
            if (object) open('object', x, y, false, object);
            return;
        }
        const heading = headingAt(view, event.target, x, y);
        if (!heading && !view.dom.contains(event.target)) return;
        let hit = view.posAtCoords({ left: x, top: y });
        const afterTitle = heading && x > heading.right;
        if (heading && (!hit || afterTitle || hit.pos < heading.start || hit.pos > heading.end)) {
            hit = { pos: heading.end };
        }
        if (!hit) return;
        const { from, to } = state.selection;
        if (!afterTitle && from !== to && hit.pos >= from && hit.pos <= to && !state.selection.node) {
            event.preventDefault();
            open('text', x, y);
            return;
        }
        const target = event.target.closest('img:not(.ProseMirror-separator), .math-block, hr, pre');
        if (target) {
            const pos = view.posAtDOM(target.parentNode, Array.prototype.indexOf.call(target.parentNode.childNodes, target));
            const node = state.doc.nodeAt(pos);
            if (!node || !['codeBlock', 'horizontalRule', 'image', 'mathBlock'].includes(node.type.name)) return;
            event.preventDefault();
            editor.commands.setNodeSelection(pos);
            const caret = node.type.name === 'codeBlock' ? Math.max(pos + 1, Math.min(hit.pos, pos + node.nodeSize - 1)) : undefined;
            open('object', x, y, false, { pos, node, caret });
            return;
        }
        if (event.target.closest('[contenteditable=false]')) return;
        const $pos = state.doc.resolve(hit.pos);
        if (!$pos.parent.isTextblock) return;
        event.preventDefault();
        editor.commands.setTextSelection(hit.pos);
        if ($pos.parent.type.name === 'heading') {
            const rect = view.nodeDOM($pos.before()).getBoundingClientRect();
            const end = heading?.right ?? rect.right;
            if (end + 300 < innerWidth) open('heading', Math.max(x, end + 16), rect.top - 28);
            else open('heading', x, rect.bottom + 6);
        } else {
            open($pos.parent.content.size ? 'text' : 'blank', x, y);
        }
    }
    function marginMenu(event) {
        const editor = getManager()?.editorInstance;
        if (editor !== event.detail.editor || !editor?.isEditable || editor.isDestroyed) return;
        if (event.target === marginTrigger) return close();
        const target = marginTarget(editor.state);
        if (!target) return;
        if (target.kind === 'mathBlock') {
            close();
            const { sameDocument } = captureActionTarget(getContext, getManager);
            editFormula(editor, target.pos, sameDocument).catch(onError);
            return;
        }
        const rect = event.target.getBoundingClientRect();
        const kind = { heading: 'levels', blank: 'marginInsert', quote: 'quote' }[target.kind] || 'object';
        open(kind, rect.left, rect.bottom + 4, false, { ...target, margin: rect, trigger: event.target });
    }
    function languageMenu(event) {
        const editor = getManager()?.editorInstance;
        if (!editor?.isEditable || editor.isDestroyed || !editor.view.dom.contains(event.target)) return;
        const { pos } = event.detail;
        const node = editor.state.doc.nodeAt(pos);
        if (node?.type.name !== 'codeBlock') return;
        const rect = event.target.getBoundingClientRect();
        const { $from } = editor.state.selection;
        const caret = $from.parent === node ? $from.pos : pos + 1;
        open('object', rect.left, rect.bottom + 3, false, { pos, node, caret, languages: true });
    }
    function formula(event) {
        const target = event.target.closest('.math-block');
        if (!target) return;
        const editor = targetEditor(event);
        if (!editor) return;
        const pos = editor.view.posAtDOM(target.parentNode, Array.prototype.indexOf.call(target.parentNode.childNodes, target));
        if (editor.state.doc.nodeAt(pos)?.type.name !== 'mathBlock') return;
        event.preventDefault();
        editor.commands.setNodeSelection(pos);
        const { sameDocument } = captureActionTarget(getContext, getManager);
        editFormula(editor, pos, sameDocument).catch(onError);
    }
    function input(event) {
        const editor = targetEditor(event);
        if (!editor || event.target.closest('table') || event.isComposing || (mode !== 'slash' && event.data !== '/')) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            if (editor !== getManager()?.editorInstance || editor.isDestroyed || !editor.isFocused) return;
            const query = slashQuery(editor.state.selection);
            if (query == null) { if (mode === 'slash') close(); return; }
            const rect = editor.view.coordsAtPos(editor.state.selection.from);
            open('slash', rect.left, rect.bottom + 6, false, null, query);
        });
    }
    function keydown(event) {
        if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
        const { key } = event;
        if (panel.hidden) {
            if (event.shiftKey && (isMac ? event.metaKey : event.ctrlKey) && key.toLowerCase() === 'p'
                && !event.altKey && !search.hidden && (targetEditor(event) || event.target === document.body || event.target.closest('#titlebar'))) {
                event.preventDefault();
                open('search');
            } else if (key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
                const editor = targetEditor(event);
                if (editor?.state.selection.node?.type.name !== 'mathBlock') return;
                event.preventDefault();
                event.stopPropagation();
                const { sameDocument } = captureActionTarget(getContext, getManager);
                editFormula(editor, editor.state.selection.from, sameDocument).catch(onError);
            } else if (event.shiftKey && key === 'F10') {
                const editor = targetEditor(event);
                if (!editor) return;
                event.preventDefault();
                const rect = editor.view.coordsAtPos(editor.state.selection.from);
                const { selection } = editor.state;
                const table = tableTarget(editor.state);
                if (table && selection.$cursor) return open('object', rect.left, rect.bottom, true, table);
                if (['image', 'codeBlock', 'mathBlock', 'horizontalRule'].includes(selection.node?.type.name)) {
                    return open('object', rect.left, rect.bottom, true, { pos: selection.from, node: selection.node });
                }
                if (selection.$cursor?.parent.type.name === 'codeBlock') {
                    return open('object', rect.left, rect.bottom, true,
                        { pos: selection.$cursor.before(), node: selection.$cursor.parent, caret: selection.from });
                }
                const kind = !selection.empty ? 'text' : editor.isActive('heading') ? 'heading' : selection.$from.parent.content.size ? 'text' : 'blank';
                open(kind, rect.left, rect.bottom, true);
            }
            return;
        }
        if (branches?.keydown(key)) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        const buttons = [...panel.querySelectorAll('button')].filter(button => !button.hidden && !button.disabled);
        const hot = panel.querySelector('.hot');
        if (key === 'ArrowRight' && panel.contains(document.activeElement) && document.activeElement.classList.contains('has-more')) {
            handlers.get(document.activeElement)?.();
        } else if (key === 'Escape' || (key === 'ArrowLeft' && back)) {
            if (back) back();
            else close(true);
        } else if (buttons.length && (['ArrowDown', 'ArrowUp'].includes(key)
            || (mode === 'levels' && ['ArrowLeft', 'ArrowRight'].includes(key)))) {
            const current = mode === 'levels' ? panel.querySelector('[aria-pressed=true]') : null;
            const index = buttons.indexOf(hot || current || document.activeElement);
            const offset = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
            const next = buttons[(index < 0 ? (offset > 0 ? 0 : buttons.length - 1) : index + offset + buttons.length) % buttons.length];
            if (mode === 'search' || mode === 'slash' || mode === 'levels') {
                hot?.classList.remove('hot');
                next.classList.add('hot');
                next.scrollIntoView({ block: 'nearest' });
            } else next.focus();
        } else if (key === 'Enter' && hot && !event.target.closest('button')) {
            handlers.get(hot)?.();
        } else {
            if (mode === 'search' && key !== 'Tab') return;
            if (mode === 'slash' && !event.ctrlKey && !event.metaKey &&
                (key.length === 1 || key === 'Backspace' || key === 'Delete')) return;
            if ((key === 'Enter' || key === ' ') && panel.contains(event.target)) return;
            close();
            return;
        }
        event.stopPropagation();
        event.preventDefault();
    }
    const preserve = event => { if (!event.target.closest('input')) event.preventDefault(); };
    const outside = event => {
        if (marginTrigger?.contains(event.target)) return;
        if (!panel.hidden && !panel.contains(event.target) && !trigger.contains(event.target) && !search.contains(event.target)) close();
    };
    const options = { preventDefault: true };
    const cleanup = [
        addClickHandler(sidebar, toggleSidebar, options),
        addClickHandler(title, () => execute(CMD.FEATURE_TOC_TOGGLE), options),
        addClickHandler(search, () => mode === 'search' ? close(true) : open('search'), options),
        addClickHandler(trigger, event => {
            if (mode === 'more') return close();
            const { right, bottom } = trigger.getBoundingClientRect();
            open('more', right, bottom + 4, event.type === 'click' && event.detail === 0);
        }, options),
    ];
    const welcome = document.getElementById('paperWelcome');
    for (const [key, id] of [['menu.newFile', CMD.DOCUMENT_NEW_UNTITLED], ['menu.openFile', CMD.APP_OPEN_FILE]]) {
        const button = element('button', '', t(key));
        button.type = 'button';
        welcome.append(button);
        cleanup.push(addClickHandler(button, () => Promise.resolve(execute(id)).catch(onError), options));
    }
    const listeners = [
        [panel, 'pointerdown', event => {
            if (event.button === 0 && event.target.closest('button')) event.preventDefault();
        }],
        [trigger, 'mousedown', preserve], [panel, 'mousedown', preserve], [search, 'mousedown', preserve], [title, 'mousedown', preserve],
        [document, 'pointerdown', outside, true], [document, 'keydown', keydown, true],
        [document, 'mark2-code-language', languageMenu], [document, 'dblclick', formula],
        [document, 'mark2-margin-menu', marginMenu],
        [document, 'contextmenu', contextMenu], [document, 'input', input],
        [document, 'scroll', event => { if (!panel.hidden && !panel.contains(event.target)) close(); }, true],
        [window, 'resize', () => close()], [window, 'blur', () => close()],
    ];
    listeners.forEach(([target, ...args]) => target.addEventListener(...args));
    return () => {
        close();
        cancelAnimationFrame(frame);
        listeners.forEach(([target, ...args]) => target.removeEventListener(...args));
        cleanup.forEach(dispose => dispose());
        welcome.replaceChildren();
        panel.remove();
    };
}
