import { addClickHandler } from '../../utils/PointerHelper.js';
import { t } from '../../i18n/index.js';

// The marker travels with the paper, outside ProseMirror's editable / exported DOM.
export function attachHeadingMarker(editor, host) {
    const { view } = editor;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'heading-marker';
    button.hidden = true;
    button.setAttribute('aria-haspopup', 'true');
    host.append(button);

    let frame;
    function currentCursor() {
        if (editor.isDestroyed || !editor.isEditable || !view.hasFocus() || !document.hasFocus()) return;
        const { $cursor } = view.state.selection;
        if ($cursor?.parent.type.name === 'heading') return $cursor;
    }

    function hide() {
        button.hidden = true;
    }
    function position() {
        frame = null;
        const cursor = currentCursor();
        if (!cursor) return hide();
        const heading = view.nodeDOM(cursor.before());
        if (!heading?.getClientRects().length) return hide();

        // Use the heading's left margin, but follow the actual caret on wrapped lines.
        const origin = host.getBoundingClientRect();
        const rect = heading.getBoundingClientRect();
        const caret = view.coordsAtPos(cursor.pos);
        const level = cursor.parent.attrs.level;
        button.textContent = String(level);
        button.setAttribute('aria-label', t('settings.kb.mdHeading' + level) + ' · ' + t('document.headingLevel'));
        button.style.left = (rect.left - origin.left) + 'px';
        button.style.top = ((caret.top + caret.bottom) / 2 - origin.top) + 'px';
        button.hidden = false;
    }
    function schedule() {
        if (!currentCursor()) return hide();
        if (frame == null) frame = requestAnimationFrame(position);
    }

    function preserve(event) {
        if (event.button === 0) event.preventDefault();
    }
    button.addEventListener('pointerdown', preserve);
    button.addEventListener('mousedown', preserve);
    const dispose = addClickHandler(button, () => {
        if (!currentCursor() || view.composing) return;
        button.dispatchEvent(new CustomEvent('mark2-heading-level', { bubbles: true, detail: { editor } }));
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
