import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { t } from '../../i18n/index.js';
import { isMac } from '../../utils/platform.js';
import { beginBlockEdit, continueAfter, deleteObject } from './blockEditing.js';
import { editTable, highlightCells } from './objectEditing.js';
import { languages, languageLabel } from './CodeBlockView.js';
import { lineIcon } from '../../icons/uiIcons.js';
import { setImageWidth } from './ImageControls.js';

const paths = {
    remove: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    plus: 'M12 5v14M5 12h14', clear: 'M6 6l12 12M6 18 18 6',
    write: 'M20 5v9H5m5-5-5 5 5 5', edit: 'M5 14 16 3l5 5-11 11-6 1zM14 5l5 5',
    zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6',
    select: 'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4',
    caption: 'M4 4h16v11H4zM7 19h10',
    left: 'M4 6h16M4 12h10M4 18h16', right: 'M4 6h16M10 12h10M4 18h16',
    center: 'M4 6h16M7 12h10M4 18h16',
};

function update(editor, pos, attrs, after = false) {
    const { tr } = editor.state;
    beginBlockEdit({ tr });
    tr.setNodeMarkup(pos, null, { ...tr.doc.nodeAt(pos).attrs, ...attrs });
    if (after) continueAfter(tr, pos, true);
    else tr.setSelection(NodeSelection.create(tr.doc, pos));
    editor.view.dispatch(tr);
    editor.view.focus();
}

export async function editFormula(editor, pos, valid) {
    const node = editor.state.doc.nodeAt(pos);
    const { showMathBlockDialog } = await import('../markdown-toolbar/InsertDialogs.js');
    if (!valid()) return;
    const result = await showMathBlockDialog({ latex: node.attrs.latex, anchor: editor.view.nodeDOM(pos) });
    if (!valid()) return;
    if (result?.latex && result.latex !== node.attrs.latex) update(editor, pos, { latex: result.latex }, true);
    else {
        if (result) {
            const tr = editor.state.tr;
            continueAfter(tr, pos, true);
            editor.view.dispatch(tr);
        }
        editor.view.focus();
    }
}

export function renderObjectMenu({ object, editor, item: menuItem, divider, page, panel, valid, cleanups, chooseImage, type }) {
    const { node, pos } = object;
    const id = node.type.name;
    const { view } = editor;
    function item(label, action, { glyph, ...options } = {}) {
        const button = menuItem(label, action, options);
        if (glyph) {
            const icon = document.createElement('span');
            icon.className = 'document-glyph';
            icon.innerHTML = lineIcon('<path d="' + paths[glyph] + '"/>');
            button.prepend(icon);
        }
        return button;
    }
    function dispatch(fn) {
        const tr = editor.state.tr;
        if (fn(tr) !== false) view.dispatch(tr);
        view.focus();
    }
    function group(name, fn, hint, icon) {
        item(name, () => page(fn, name), { more: true, hint, icon });
    }
    const write = () => item(t('object.continue', { type }), () => dispatch(tr => continueAfter(tr, pos)),
        { glyph: 'write', hint: isMac ? '⌘ ↵' : 'Ctrl ↵' });
    const remove = () => item(t('document.deleteObject', { type }), () => dispatch(tr => deleteObject(tr, pos)), { glyph: 'remove' }).classList.add('danger');
    function heading(text) {
        const title = document.createElement('div');
        title.textContent = text;
        panel.append(title);
    }
    if (id === 'table') {
        const operate = action => { editTable(view, object, action); view.focus(); };
        const tableItem = action => item(t('table.' + action), () => operate(action), {
            glyph: action.startsWith('delete') ? 'remove' : action.startsWith('add') ? 'plus' : action,
        });
        function mark(axis) {
            highlightCells(editor, object, axis);
            cleanups.push(() => highlightCells(editor, null));
        }
        mark();
        heading(t('object.cell', { row: object.top + 1, col: object.left + 1 }));
        tableItem('clear');
        tableItem('addRowAfter');
        tableItem('addColumnAfter');
        divider();
        group(t('object.rows'), () => {
            mark('row');
            tableItem('addRowBefore');
            tableItem('addRowAfter');
            divider();
            tableItem('deleteRow').classList.add('danger');
        }, null, 'table');
        group(t('object.columns'), () => {
            mark('column');
            tableItem('addColumnBefore');
            tableItem('addColumnAfter');
            divider();
            heading(t('object.align'));
            const current = editor.state.doc.nodeAt(object.cell).attrs.markdownAlignment || 'left';
            for (const direction of ['left', 'center', 'right']) {
                tableItem(direction).setAttribute('aria-pressed', String(direction === current));
            }
            divider();
            tableItem('deleteColumn').classList.add('danger');
        }, null, 'table');
        divider();
        write();
        tableItem('select');
        tableItem('deleteTable').classList.add('danger');
        return;
    }
    if (id === 'horizontalRule') return remove();
    if (id === 'mathBlock') {
        item(t('document.editObject', { type }) + '…', () => editFormula(editor, pos, valid), { glyph: 'edit', hint: t('object.double') });
        item(t('object.copyLatex'), () => navigator.clipboard.writeText(node.attrs.latex), { icon: 'copy' });
    }
    if (id === 'image') {
        item(t('object.zoom'), () => view.nodeDOM(pos)?.dispatchEvent(
            new CustomEvent('mark2-preview-image', { bubbles: true })), { glyph: 'zoom', hint: t('object.double') });
        item(t('object.replace'), async () => {
            const image = await chooseImage({ url: node.attrs.dataOriginalSrc || node.attrs.src, alt: node.attrs.alt || '' });
            if (!valid()) return;
            if (image) update(editor, pos, { ...image.attrs, title: node.attrs.title });
            else view.focus();
        }, { icon: 'image' });
        item(t('object.caption'), async () => {
            const { showCaptionDialog } = await import('../markdown-toolbar/InsertDialogs.js');
            if (!valid()) return;
            const result = await showCaptionDialog(node.attrs.title, view.nodeDOM(pos));
            if (!valid()) return;
            if (result) update(editor, pos, { title: result.caption || null });
            else view.focus();
        }, { glyph: 'caption' });
        heading(t('object.width'));
        const widths = document.createElement('section');
        widths.className = 'object-widths';
        panel.append(widths);
        for (const width of [50, 75, 100]) {
            item(width + '%', () => setImageWidth(view, pos, width), { parent: widths })
                .setAttribute('aria-pressed', String(width === (node.attrs.displayWidth || 100)));
        }
    }
    if (id === 'codeBlock') {
        const edit = (tr, at = pos + 1) => tr.setSelection(TextSelection.create(tr.doc, at));
        const languageMenu = () => {
            for (const language of [...Object.keys(languages), 'plaintext']) {
                item(languageLabel(language), () => dispatch(tr => {
                    beginBlockEdit({ tr });
                    tr.setNodeAttribute(pos, 'language', language);
                    edit(tr, object.caret);
                })).setAttribute('aria-pressed', String((node.attrs.language || 'plaintext') === language));
            }
        };
        if (object.languages) return languageMenu();
        item(t('object.writeCode'), () => dispatch(tr => edit(tr, object.caret)), { glyph: 'edit' });
        group(t('object.language'), languageMenu, languageLabel(node.attrs.language), 'codeBlock');
        item(t('code.copy'), () => navigator.clipboard.writeText(node.textContent.replace(/\u200B/g, '')), { icon: 'copy' });
    }
    divider();
    write();
    remove();
}
