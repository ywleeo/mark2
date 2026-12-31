// The paper is a live reading surface. Export clones retain the original
// document blocks without the CSS cover slot, local blob URL or reading labels.
export function stripFolio(clone) {
    clone.querySelectorAll?.('button.margin-marker, button.section-reveal').forEach(button => button.remove());
    clone.querySelectorAll?.('.section-hidden').forEach(node => node.classList.remove('section-hidden'));
    clone.querySelectorAll?.('tr[data-m2-row-fit]').forEach(row => row.removeAttribute('data-m2-row-fit'));
    const paper = clone.matches?.('.tiptap-editor.m2-folio') ? clone
        : clone.querySelector?.('.tiptap-editor.m2-folio');
    if (!paper) return clone;
    paper.parentElement?.style.removeProperty('--m2-plate');
    paper.classList.remove('m2-folio', 'm2-with-lead', 'm2-illustrated');
    for (const name of Array.from(paper.style)) {
        if (name.startsWith('--m2-')) paper.style.removeProperty(name);
    }
    for (const block of paper.children) {
        block.classList.remove('m2-title', 'm2-lead', 'm2-meta', 'm2-intro', 'm2-drop', 'm2-section', 'm2-first');
        block.removeAttribute('data-m2-ordinal');
        block.removeAttribute('data-m2-reading');
    }
    return clone;
}
