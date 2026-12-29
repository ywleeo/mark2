import { t } from '../i18n/index.js';
import { isMac } from '../utils/platform.js';
import { basename } from '../utils/pathUtils.js';
import { lineIcon } from '../icons/uiIcons.js';
import { countReadingWords } from '../modules/readingStatus.js';
import { COMMAND_IDS as CMD } from '../core/commands/commandIds.js';

const icons = {
    search: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0m-2 6 5.5 5.5',
    ai: 'M10 4C9 11 8 12 2 13c6 1 7 2 8 9 1-7 2-8 8-9-6-1-7-2-8-9ZM18 1v7m-3.5-3.5h7',
    code: 'm7 6-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
    preview: 'M12 6v15M2 4q5-2 10 2 5-4 10-2v15q-5-2-10 2-5-4-10-2Z',
    copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2M15 5V4q0-2-2-2H5Q3 2 3 4v9q0 2 2 2',
    export: 'M12 3v12m-5-5 5 5 5-5M3 14v4q0 3 3 3h12q3 0 3-3v-4',
    share: 'M12 15V2m-4 4 4-4 4 4M8 9H6q-2 0-2 2v9q0 2 2 2h12q2 0 2-2v-9q0-2-2-2h-2',
    folder: 'M2 7q0-3 3-3h5l2 3h7q3 0 3 3v8q0 2-2 2H4q-2 0-2-2ZM2 10h19',
    info: 'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M12 11v5m0-9v.4',
    file: 'M14 2H6q-2 0-2 2v16q0 2 2 2h12q2 0 2-2V8ZM14 2v6h6M8 12h8m-8 4h5',
    image: 'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM3 18l5-5 3 3 5-6 5 6M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    mobile: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2M11 18h2',
    link: 'm10 14 4-4M9 7l2-2a5.65 5.65 0 1 1 8 8l-2 2M7 9l-2 2a5.65 5.65 0 0 0 8 8l2-2',
};

// 选区只影响复制等具体命令。菜单头始终描述当前整篇文稿。
export function renderClassicHeader(panel, { path, label, model, text, untitled }) {
    const header = document.createElement('header');
    const title = document.createElement('strong');
    const meta = document.createElement('small');
    const state = document.createElement('span');
    title.textContent = title.title = label || basename(path) || t('settings.untitled');
    const count = countReadingWords(text);
    const minutes = Math.max(1, Math.ceil(count / 320));
    meta.textContent = t('statusBar.wordTotal', { count: count.toLocaleString() })
        + (count ? ' · ' + t('classic.readTime', { minutes }) : '');
    function update() {
        const status = model?.getSaveState();
        const key = status === 'error' ? 'tabClose.saveFailed.title'
            : status === 'saving' ? 'classic.saving'
            : untitled ? 'documentLibrary.untitled'
            : status === 'dirty' ? 'classic.unsaved'
            : status === 'clean' ? 'classic.savedState' : null;
        state.textContent = key ? t(key) : '';
        state.className = status === 'error' ? 'danger' : '';
    }
    update();
    meta.append(state);
    header.append(title, meta);
    panel.append(header);
    return model?.subscribe(event => { if (event.type === 'save-state') update(); });
}

export function renderClassicDocumentMenu({
    panel, item, divider, details, rich,
    execute, search, shortcut, chat, card, info,
}) {
    const { untitled, path } = details;
    const command = id => () => execute(id);
    const branches = new Map();
    let active, timer;
    function hide() {
        clearTimeout(timer);
        if (!active) return;
        active.button.setAttribute('aria-expanded', 'false');
        active.menu.hidden = true;
        active = null;
    }
    function show(branch, focus = false) {
        hide();
        active = branch;
        const { button, menu } = branch;
        button.setAttribute('aria-expanded', 'true');
        menu.hidden = false;
        const root = panel.getBoundingClientRect();
        const row = button.getBoundingClientRect();
        const left = root.left - menu.offsetWidth;
        menu.style.left = Math.max(6, left >= 6 ? left : Math.min(root.right, innerWidth - menu.offsetWidth - 6)) + 'px';
        menu.style.top = Math.max(6, Math.min(row.top - 6, innerHeight - menu.offsetHeight - 6)) + 'px';
        if (focus) menu.querySelector('button').focus();
    }
    function entry(key, icon, action, options = {}) {
        const button = item(t(key), action, options);
        const glyph = document.createElement('span');
        glyph.className = 'document-glyph';
        glyph.innerHTML = lineIcon('<path d="' + icons[icon] + '"/>', { strokeWidth: 1.65 });
        button.prepend(glyph);
        if (!options.parent) {
            button.addEventListener('pointerenter', event => {
                if (event.pointerType === 'touch') return;
                clearTimeout(timer);
                const branch = branches.get(button);
                // 给指针斜向进入子菜单留出时间。
                timer = setTimeout(() => branch ? show(branch) : hide(), active ? 200 : 110);
            });
        }
        return button;
    }
    function submenu(key, icon, rows) {
        const menu = document.createElement('section');
        menu.hidden = true;
        menu.className = 'document-actions classic-more classic-submenu';
        menu.setAttribute('aria-label', t(key));
        const button = entry(key, icon, () => show(branch, true), { more: true });
        const branch = { menu, button };
        branches.set(button, branch);
        button.setAttribute('aria-expanded', 'false');
        menu.addEventListener('pointerenter', () => clearTimeout(timer));
        for (const [name, glyph, action] of rows) entry(name, glyph, action, { parent: menu });
        panel.append(menu);
    }
    divider();
    entry('document.search', 'search', search, { hint: shortcut });
    divider();
    entry('aiFileTask.workspaceTitle', 'ai', chat);
    entry(rich ? 'classic.source' : 'classic.preview', rich ? 'code' : 'preview', command(CMD.VIEW_TOGGLE_SOURCE_MODE));
    divider();
    entry('settings.kb.copyMarkdown', 'copy', command(CMD.DOCUMENT_COPY_MARKDOWN));
    submenu('classic.export', 'export', [
        ['menu.exportPdf', 'file', command(CMD.EXPORT_PDF)],
        ['menu.exportImage', 'image', command(CMD.EXPORT_IMAGE)],
        ['menu.exportImageMobile', 'mobile', command(CMD.EXPORT_IMAGE_MOBILE)],
    ]);
    submenu('document.share', 'share', [
        ['toolbar.cardExport', 'image', card],
        ['toolbar.shareLink', 'link', command(CMD.DOCUMENT_SHARE_LINK)],
    ]);
    divider();
    if (!untitled) entry(isMac ? 'classic.finder' : 'contextMenu.revealInFileManager', 'folder',
        () => execute(CMD.WORKSPACE_REVEAL_IN_FINDER, { path }));
    entry('document.info', 'info', info);

    const leave = () => {
        clearTimeout(timer);
        timer = setTimeout(hide, 220);
    };
    panel.addEventListener('pointerleave', leave);
    panel.addEventListener('scroll', hide);
    return {
        keydown(key) {
            const focused = document.activeElement;
            if (active && (key === 'Escape' || key === 'ArrowLeft')) {
                const parent = active.button;
                hide();
                parent.focus();
                return true;
            }
            if (key === 'ArrowRight' && branches.has(focused)) {
                show(branches.get(focused), true);
                return true;
            }
            if (key !== 'ArrowUp' && key !== 'ArrowDown') return false;
            const inSubmenu = active?.menu.contains(focused);
            const list = inSubmenu ? active.menu : panel;
            if (!inSubmenu) hide();
            const buttons = [...list.querySelectorAll(':scope > button')];
            const i = buttons.indexOf(focused);
            const next = key === 'ArrowDown' ? i + 1 : (i < 0 ? buttons.length : i) - 1;
            buttons[(next + buttons.length) % buttons.length].focus();
            return true;
        },
        dispose() {
            hide();
            panel.removeEventListener('pointerleave', leave);
            panel.removeEventListener('scroll', hide);
        },
    };
}
