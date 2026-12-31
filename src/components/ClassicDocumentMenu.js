import { t } from '../i18n/index.js';
import { isMac } from '../utils/platform.js';
import { basename } from '../utils/pathUtils.js';
import { countReadingWords } from '../modules/readingStatus.js';
import { COMMAND_IDS as CMD } from '../core/commands/commandIds.js';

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
    item, divider, submenu, details, rich,
    execute, search, shortcut, chat, card, info,
}) {
    const { untitled, path } = details;
    const command = id => () => execute(id);
    function entry(key, icon, action, options = {}) {
        return item(t(key), action, { ...options, icon });
    }
    function branch(key, icon, rows) {
        submenu(t(key), icon, () => {
            for (const [name, glyph, action] of rows) entry(name, glyph, action);
        });
    }
    divider();
    entry('document.search', 'search', search, { hint: shortcut });
    divider();
    entry('aiFileTask.workspaceTitle', 'ai', chat);
    entry(rich ? 'classic.source' : 'classic.preview', rich ? 'code' : 'preview', command(CMD.VIEW_TOGGLE_SOURCE_MODE));
    divider();
    entry('settings.kb.copyMarkdown', 'copy', command(CMD.DOCUMENT_COPY_MARKDOWN));
    branch('classic.export', 'export', [
        ['menu.exportPdf', 'file', command(CMD.EXPORT_PDF)],
        ['menu.exportImage', 'image', command(CMD.EXPORT_IMAGE)],
        ['menu.exportImageMobile', 'mobile', command(CMD.EXPORT_IMAGE_MOBILE)],
    ]);
    branch('document.share', 'share', [
        ['toolbar.cardExport', 'card', card],
        ['toolbar.shareLink', 'link', command(CMD.DOCUMENT_SHARE_LINK)],
    ]);
    divider();
    if (!untitled) entry(isMac ? 'classic.finder' : 'contextMenu.revealInFileManager', 'folder',
        () => execute(CMD.WORKSPACE_REVEAL_IN_FINDER, { path }));
    entry('document.info', 'info', info);
}
