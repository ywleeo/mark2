import { NodeSelection } from '@tiptap/pm/state';
import { addClickHandler } from '@mark2/renderer/pointer';
import { beginBlockEdit } from './blockEditing.js';

export function setImageWidth(view, pos, width) {
    const tr = view.state.tr;
    if (tr.doc.nodeAt(pos)?.type.name !== 'image') return;
    beginBlockEdit({ tr });
    tr.setNodeAttribute(pos, 'displayWidth', width);
    view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)));
    view.focus();
}

// 缩放点挂在编辑器之外。拖动只更新预览变量，松开时生成一笔可撤销的编辑。
export function attachImageControls(editor, container, modal) {
    const { view } = editor;
    const frame = document.createElement('div');
    frame.className = 'image-resize-frame mark2-image-frame';
    frame.hidden = true;
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
        const handle = document.createElement('span');
        handle.dataset.corner = corner;
        frame.append(handle);
    }
    document.body.append(frame);
    let image, drag, raf;
    const observe = new ResizeObserver(schedule);
    function schedule() {
        if (image && !raf) raf = requestAnimationFrame(position);
    }
    function position() {
        raf = null;
        if (!image?.isConnected || !image.clientWidth || !editor.isEditable) {
            frame.hidden = true;
            return;
        }
        const rect = image.getBoundingClientRect();
        const pane = (container.closest('.view-pane') || container).getBoundingClientRect();
        frame.hidden = false;
        Object.assign(frame.style, {
            left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px',
            clipPath: 'inset(' + [pane.top - rect.top, rect.right - pane.right, rect.bottom - pane.bottom, pane.left - rect.left]
                .map(n => Math.max(-12, n) + 'px').join(' ') + ')',
        });
    }
    function cancel() {
        drag = null;
        container.style.removeProperty('--preview-image-width');
        container.classList.remove('resizing-image');
    }
    function sync() {
        const { selection } = editor.state;
        const next = selection.node?.type.name === 'image' ? view.nodeDOM(selection.from) : null;
        if (next === image) {
            if (image) schedule();
            return;
        }
        cancel();
        observe.disconnect();
        image = next;
        if (image) {
            observe.observe(image);
            schedule();
        } else frame.hidden = true;
    }
    function zoom(img) {
        const src = img?.getAttribute('src');
        if (!src) return;
        modal.show(src, img.alt || '', img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : {});
    }
    const cleanup = addClickHandler(container, e => {
        const img = e.target;
        if (!editor.isEditable) return zoom(img);
        const pos = view.posAtDOM(img.parentNode, Array.prototype.indexOf.call(img.parentNode.childNodes, img));
        if (editor.state.doc.nodeAt(pos)?.type.name !== 'image') return;
        if (editor.state.selection.from !== pos || !editor.state.selection.node) editor.commands.setNodeSelection(pos);
        view.focus();
    }, { shouldHandle: e => e.target.matches('img:not(.ProseMirror-separator)') && !e.target.closest('a') && view.dom.contains(e.target) });
    function enlarge(e) {
        if (!editor.isEditable || !e.target.matches('img:not(.ProseMirror-separator)') || e.target.closest('a')) return;
        e.preventDefault();
        zoom(e.target);
    }
    function preview(e) { zoom(e.target); }
    frame.onpointerdown = e => {
        const corner = e.target.dataset.corner;
        if (!image || !corner || e.button !== 0) return;
        e.preventDefault();
        const host = image.parentElement;
        const centered = host.matches('.image-paragraph:not(.image-row)');
        drag = { id: e.pointerId, x: e.clientX, width: image.getBoundingClientRect().width, parent: host.clientWidth,
            factor: (centered ? 2 : 1) * (corner.endsWith('w') ? -1 : 1), doc: editor.state.doc, pos: editor.state.selection.from };
        e.target.setPointerCapture(e.pointerId);
    };
    frame.onpointermove = e => {
        if (e.pointerId !== drag?.id || !drag.parent) return;
        const size = drag.width + drag.factor * (e.clientX - drag.x);
        drag.value = Math.max(30, Math.min(100, Math.round(size * 100 / drag.parent)));
        container.style.setProperty('--preview-image-width', drag.value + '%');
        container.classList.add('resizing-image');
        schedule();
    };
    frame.onpointerup = e => {
        if (e.pointerId !== drag?.id) return;
        const { doc, pos, value } = drag;
        cancel();
        if (value && doc === editor.state.doc && editor.isEditable && editor.state.selection.from === pos) {
            setImageWidth(view, pos, value);
        }
    };
    frame.onpointercancel = frame.onlostpointercapture = cancel;
    editor.on('transaction', sync);
    container.addEventListener('dblclick', enlarge);
    container.addEventListener('mark2-preview-image', preview);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
        editor.off('transaction', sync);
        cleanup();
        cancel();
        cancelAnimationFrame(raf);
        observe.disconnect();
        frame.remove();
        container.removeEventListener('dblclick', enlarge);
        container.removeEventListener('mark2-preview-image', preview);
        window.removeEventListener('scroll', schedule, true);
        window.removeEventListener('resize', schedule);
    };
}
