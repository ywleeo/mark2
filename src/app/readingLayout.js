import { createStore } from '../services/storage.js';

const toolbar = createStore('toolbar');

/** 必须先于启动时回写编辑器设置、工作区和文稿库。旧版默认显示，但未必写过 visible。 */
export function initializeReadingDefaults() {
    if (toolbar.has('visible')) return;
    const upgrading = createStore('editor').has('settings')
        || createStore('workspace').has('state')
        || createStore('document-library').has('catalog');
    toolbar.set('visible', upgrading);
}

/** 单篇收栏只是一项默认值。进入文件夹、搜索或双栏后归还导航空间。 */
export function isSingleArticle({ markdown, tabs, folders, secondary, searching }) {
    return markdown && tabs === 1 && !folders && !secondary && !searching;
}

// 导入文稿也使用 untitled://，仅替换由 Mark2 自动生成的临时编号。
export function paperTitleLabel(tab, untitled) {
    if (!tab) return '';
    const generated = /^untitled-\d+\.\w+$/i.test(tab.label) && tab.path === 'untitled://' + tab.label;
    return generated ? untitled : tab.label;
}
