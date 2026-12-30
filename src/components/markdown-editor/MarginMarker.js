import { addClickHandler } from '../../utils/PointerHelper.js';
import { t } from '../../i18n/index.js';
import { lineIcon } from '../../icons/uiIcons.js';
import { marginTarget } from './marginTarget.js';

const symbols = {
    table: 'M3 4h18v16H3zM3 9h18M3 14.5h18M9 9v11M15 9v11',
    image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-5 5 6M15 7a1.5 1.5 0 1 0 .01 0',
    mathBlock: 'M18 7V4H6l7 8-7 8h12v-3',
    blank: 'M4 12h16M12 4v16',
};
const languages = new Map(Object.entries({
    python: 'Py', javascript: 'JS', typescript: 'TS', bash: 'Sh', java: 'Ja',
    json: '{}', rust: 'Rs', swift: 'Sw', html: '<>', cpp: 'C+', plaintext: 'Tx',
}));

function render(button, { kind, node }) {
    const { language, level } = node.attrs;
    const label = kind === 'heading' ? t('settings.kb.mdHeading' + level) + ' · ' + t('document.headingLevel')
        : kind === 'blank' ? t('document.insert') : kind === 'mathBlock' ? t('document.mathBlock')
        : kind === 'codeBlock' ? t('toolbar.codeBlock') + ' · ' + (language || t('object.plain'))
        : t('toolbar.' + kind);
    if (button.dataset.kind === kind && button.getAttribute('aria-label') === label) return;
    button.dataset.kind = kind;
    button.setAttribute('aria-label', label);
    if (kind === 'heading') button.textContent = level;
    else if (kind === 'quote') button.textContent = '“';
    else if (kind === 'codeBlock') button.textContent = languages.get(language || 'plaintext')
        || (/^[a-z0-9]{1,3}$/i.test(language) ? language.toUpperCase() : '</>');
    else button.innerHTML = lineIcon('<path d="' + symbols[kind] + '"/>', { size: 13 });
}

// The marker travels with the paper outside the editable DOM.
export function attachMarginMarker(editor, host) {
    const { view } = editor;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'margin-marker';
    button.hidden = true;
    button.setAttribute('aria-haspopup', 'true');
    host.append(button);

    let frame;
    function current() {
        if (editor.isDestroyed || !editor.isEditable || !view.hasFocus() || !document.hasFocus()) return;
        return marginTarget(view.state);
    }
    function hide() {
        button.hidden = true;
    }
    function position() {
        frame = null;
        const target = current();
        if (!target) return hide();
        const block = view.nodeDOM(target.pos);
        if (!block?.getClientRects().length) return hide();
        const origin = host.getBoundingClientRect();
        const rect = block.getBoundingClientRect();
        let left = rect.left;
        let top = rect.top + Math.min(rect.height / 2, 18);
        if (target.kind === 'table') {
            const cell = view.nodeDOM(target.cell)?.getBoundingClientRect();
            if (!cell) return hide();
            top = cell.top + cell.height / 2;
        } else if (target.kind === 'mathBlock') {
            top = rect.top + rect.height / 2;
        } else if (target.kind === 'image') {
            // Keep clear of resize handles, even for a centered half-width photo.
            left = block.closest('p')?.getBoundingClientRect().left ?? left;
        } else if (target.caret && target.kind !== 'codeBlock') {
            const caret = view.coordsAtPos(target.caret);
            top = (caret.top + caret.bottom) / 2;
        }
        render(button, target);
        button.style.left = (left - origin.left) + 'px';
        button.style.top = (top - origin.top) + 'px';
        button.hidden = false;
    }
    function schedule() {
        if (!current()) return hide();
        if (frame == null) frame = requestAnimationFrame(position);
    }
    function preserve(event) {
        if (event.button === 0) event.preventDefault();
    }
    button.addEventListener('pointerdown', preserve);
    button.addEventListener('mousedown', preserve);
    const dispose = addClickHandler(button, () => {
        if (!current() || view.composing) return;
        button.dispatchEvent(new CustomEvent('mark2-margin-menu', { bubbles: true, detail: { editor } }));
    }, { preventDefault: true });

    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    resize.observe(view.dom);
    editor.on('transaction', schedule);
    editor.on('focus', schedule);
    editor.on('blur', hide);
    window.addEventListener('blur', hide);
    window.addEventListener('focus', schedule);
    schedule();
    return () => {
        cancelAnimationFrame(frame);
        resize.disconnect();
        editor.off('transaction', schedule);
        editor.off('focus', schedule);
        editor.off('blur', hide);
        window.removeEventListener('blur', hide);
        window.removeEventListener('focus', schedule);
        dispose();
        button.remove();
    };
}
