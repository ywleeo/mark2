import { createStore } from '../../services/storage.js';

const store = createStore('toolbar');
export const CENTERED_WIDTH_KEY = 'contentCenteredWidth';
const single = 'editorialSingleCenteredWidth';
const dual = 'editorialDualCenteredWidth';
const properties = [
    [CENTERED_WIDTH_KEY, '--markdown-centered-width'],
    [single, '--markdown-editorial-single-width'],
    [dual, '--markdown-editorial-dual-width'],
];

export function pageWidthKey(skin, dualPane) {
    return skin === 'editorial' ? (dualPane ? dual : single) : CENTERED_WIDTH_KEY;
}

export function readPageWidth(key) {
    const width = Number(store.get(key));
    return Number.isFinite(width) && width > 0 ? width : null;
}

/** 拖动手柄和设置表单共用存储与样式投影，空值恢复 CSS 自适应宽度。 */
export function savePageWidth(key, width) {
    if (width) store.set(key, width);
    else store.remove(key);
    applyPageWidths();
}

export function applyPageWidths() {
    const panes = document.querySelectorAll('.view-pane.markdown-pane');
    for (const [key, property] of properties) {
        const width = readPageWidth(key);
        for (const pane of panes) {
            if (width) pane.style.setProperty(property, width + 'px');
            else pane.style.removeProperty(property);
        }
    }
}
