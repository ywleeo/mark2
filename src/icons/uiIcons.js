/**
 * Shared line icons for app UI controls.
 *
 * Icons are intentionally dependency-free SVG strings so existing vanilla
 * components can render them without a component framework.
 */

/** Render trusted SVG shapes with the shared size and rounded strokes. */
export function lineIcon(content, options = {}) {
    const {
        className = 'ui-icon',
        size = 16,
        strokeWidth = 1.65,
        viewBox = '0 0 24 24',
    } = options;

    return `
        <svg class="${className}" xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            ${content}
        </svg>
    `;
}

// 只接受内置路径。各个菜单在这里把命令映射成同一枚图标。
const page = 'M5 2.5h9l5.5 5.5v12q0 1.5-1.5 1.5H5.5Q4 21.5 4 20V4q0-1.5 1-1.5ZM14 2.5V8h5.5';
const paths = {
    menu: 'M3 6h18M3 12h18M3 18h18',
    minus: 'M4 12h16',
    maximize: 'M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2Z',
    restore: 'M8 7V5q0-1 1-1h10q1 0 1 1v10q0 1-1 1h-2M5 8h10q1 0 1 1v10q0 1-1 1H5q-1 0-1-1V9q0-1 1-1Z',
    popOut: 'M14 4h6v6M20 4l-9 9M10 5H5q-1 0-1 1v13q0 1 1 1h13q1 0 1-1v-5',
    folderClosed: 'M3 6q0-1 1-1h6l2 2h8q1 0 1 1v10q0 1-1 1H4q-1 0-1-1Z',
    up: 'M6 15l6-6 6 6',
    swapSide: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM7 12h10M10 9l-3 3 3 3m4-6 3 3-3 3',
    eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
    eyeOff: 'M3 3l18 18M9 5q7-2 13 7l-3 3M6 7l-4 5q6 9 14 7m-7-9a3.5 3.5 0 0 0 5 5',
    warning: 'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18ZM12 7v6m0 3v.25',
    write: 'M20 5v9H4m5-5-5 5 5 5',
    zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15.3 15.3 21 21M7 10h6m-3-3v6',
    caption: 'M4 4h16v11H4ZM7 19h10',
    alignLeft: 'M4 6h16M4 12h10M4 18h16',
    alignRight: 'M4 6h16M10 12h10M4 18h16',
    alignCenter: 'M4 6h16M7 12h10M4 18h16',
    reset: 'M4 9a8 8 0 1 1 0 6M4 4v5h5',
    send: 'M12 20V4m-6 6 6-6 6 6',
    clear: 'M3 13l10-10 8 8-9 9H9ZM8 8l9 9M11 20h10',
    file: page + 'M8 12h8m-8 4h5',
    markdownFile: page + 'M7.5 16v-5l2.5 3 2.5-3v5M16 11v5m-1.6-1.6L16 16l1.6-1.6',
    audioFile: 'M10 16V6l10-2v10M10 9l10-2M10 16a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0ZM20 14a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z',
    codeFile: page + 'M10 11l-3 3 3 3m4-6 3 3-3 3',
    styleFile: page + 'M8 11h8m-7 3h6m-5 3h4',
    terminalFile: page + 'M8 11l3 3-3 3m5 0h3',
    folder: 'M3 7V5h6l3 3h9v3M3 7v12h16l3-9H6l-3 9',
    side: 'M4 4h16a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 4 4ZM9 4v16',
    plus: 'M4 12h16M12 4v16',
    more: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM7.5 12h.15m4.28 0h.15m4.27 0h.15',
    sun: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
    moon: 'M20.5 14.5A9 9 0 0 1 9.5 3.4a9 9 0 1 0 11 11.1Z',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15.3 15.3 21 21',
    copy: 'M9 8h9q3 0 3 3v8q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15.5 5V4q0-1.5-2-1.5h-9q-2 0-2 2v9q0 2 2 2H5',
    edit: 'M4 16 16.6 3.4q1.1-1.1 2.2 0l1.8 1.8q1.1 1.1 0 2.2L8 20l-5 1ZM14.5 5.5l4 4',
    trash: 'M3 6h18M9 6V3h6v3M6 6l1 14q0 1 1 1h8q1 0 1-1l1-14M10 10v7m4-7v7',
    close: 'M6 6l12 12M6 18 18 6',
    check: 'M4 12l5 5L20 6',
    right: 'M9 5l7 7-7 7',
    left: 'M15 5l-7 7 7 7',
    down: 'M6 9l6 6 6-6',
    link: 'M9 15l6-6M10 7l2.5-2.5a5 5 0 0 1 7 7L17 14m-3 3-2.5 2.5a5 5 0 0 1-7-7L7 10',
    export: 'M12 3v12M7.5 10.5 12 15l4.5-4.5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
    share: 'M12 15V2M7.5 6.5 12 2l4.5 4.5M7 10H4v10q0 1 1 1h14q1 0 1-1V10h-3',
    code: 'M7 6l-5 6 5 6M17 6l5 6-5 6M14 4l-4 16',
    ai: 'M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9ZM18 2v6m-3-3h6',
    info: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM11 11h1.5v6M11 17h3m-2-10v.5',
    image: 'M4 3.5h16q1.5 0 1.5 2v13q0 2-2 2h-15q-2 0-2-2v-13q0-2 1.5-2ZM3 17l5-5 4 4 3-3 6 6M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
    text: 'M4 7V4h16v3M12 4v16M8 20h8',
    bold: 'M6 4h8a4 4 0 0 1 0 8H6Zm0 8h9a4 4 0 0 1 0 8H6Z',
    italic: 'M10 4h9M5 20h9M14.5 4l-5 16',
    quote: 'M4 12h6v7H3v-6q0-6 6-8m6 7h6v7h-7v-6q0-6 6-8',
    tune: 'M3 6h3m4 0h11M3 12h11m4 0h3M3 18h5m4 0h9M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    table: 'M3 4h18v16H3ZM3 9h18M3 14.5h18M10 9v11',
    rule: 'M3 12h18',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
    undo: 'M9 5l-6 6 6 6M4 11h9q7 0 8 8',
    preview: 'M12 6v15M2 4q5-2 10 2 5-4 10-2v15q-5-2-10 2-5-4-10-2Z',
    mobile: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2M11 18h2',
    save: 'M4 3h13l4 4v14H3V3ZM8 3v6h8V3M7 21v-8h10v8',
    move: 'M3 10V5h7l2 2h9v12H3v-3M2 13h12m-3-3 3 3-3 3',
    split: 'M3 4h18v16H3ZM12 4v16',
    newFolder: 'M3 19V5h7l2 2h9v6M3 19h9m6-5v8m-4-4h8',
    others: 'M3 5h9v14H3ZM16 10l5 5m0-5-5 5',
    saved: 'M4 4h11l4 4v12H4ZM8 12l3 3 5-5',
    all: 'M8 3h13v13M3 8h13v13H3Zm4 4 5 5m0-5-5 5',
    remove: 'M4 6h16M4 12h16M4 18h6m4 0h7',
    refresh: 'M20 9a8 8 0 1 0 0 6M20 4v5h-5',
    redo: 'M15 5l6 6-6 6m5-6h-9q-7 0-8 8',
    cut: 'M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM8 9l13 11M8 15 21 4',
    paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9ZM9 12h6m-6 4h4',
    textSelection: 'M6 4H3v16h3M18 4h3v16h-3M9 7h6M12 7v10M9 17h6',
    select: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
    orderedList: 'M9 6h12M9 12h12M9 18h12M3 5l1-1v5M2 15q1-3 3-1t-3 5h4',
    taskList: 'M3 6l2 2 3-4m3 2h10M3 16l2 2 3-4m3 2h10',
    strikethrough: 'M17 7c0-5-11-5-11 0q0 3 6 5t6 5c0 5-12 5-12 0M3 12h18',
    codeBlock: 'M9 4Q6 4 6 7v2q0 3-3 3 3 0 3 3v2q0 3 3 3m6-16q3 0 3 3v2q0 3 3 3-3 0-3 3v2q0 3-3 3',
    paragraph: 'M13 20V4h-3a5 5 0 1 0 0 10h3M12 4h8m-3 0v16',
    mathBlock: 'M19 7V4H5l8 8-8 8h14v-3',
    video: 'M3 6h12v12H3ZM15 10l6-3v10l-6-3Z',
    emoji: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9v1m6-1v1m-7 4q4 5 8 0',
    history: 'M3 9a9 9 0 1 1 1 8M3 4v5h5m4-2v6l4 2',
    vault: 'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
    help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM9 9a3 3 0 1 1 5 2l-2 2v1m0 3v.2',
    status: 'M3 5h18v14H3ZM3 15h18',
    tools: 'M3 5h18v14H3ZM3 10h18',
    compress: 'M3 9h6V3M9 9 3 3m12 18v-6h6m-6 0 6 6',
    expand: 'M3 9V3h6M3 3l6 6m12 6v6h-6m6 0-6-6',
    language: 'M2 6h12M8 3v3m3 0Q10 14 3 17M5 9q2 4 6 6m1 6 5-12 5 12m-8-4h6',
    tip: 'M9 17q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4ZM10 21h4',
    align: 'M4 5h16M4 10h16M4 15h16M4 20h9',
    card: 'M3 4h18v16H3ZM7 8h5v4H7ZM7 16h10m-2-8h2m-2 4h2',
    heading1: 'M3 5v14M11 5v14M3 12h8M16 13l2-2v9',
    heading2: 'M3 5v14M11 5v14M3 12h8M15 13q1-3 4-2t1 4l-5 5h6',
    heading3: 'M3 5v14M11 5v14M3 12h8M15 12q1-2 4-1t0 4h-2q5 0 4 3t-6 1',
    heading4: 'M3 5v14M11 5v14M3 12h8M19 20v-9l-5 6h8',
    heading5: 'M3 5v14M11 5v14M3 12h8M21 11h-5l-1 4q6-2 6 2t-6 2',
    heading6: 'M3 5v14M11 5v14M3 12h8M20 11q-5-1-5 6a3 3 0 1 0 0-.2',
};

const aliases = {
    download: 'export', blank: 'plus',
    'open-secondary': 'split', 'create-file': 'plus', 'create-folder': 'newFolder', 'copy-path': 'link',
    current: 'close', reveal: 'folder', rename: 'edit', delete: 'trash', new: 'plus',
    aiWriting: 'ai', aiChat: 'ai', clearFormatting: 'clear', horizontalRule: 'rule', insert: 'plus',
    toggleViewMode: 'code', heading: 'text', copyMarkdown: 'copy', copyPlainText: 'copy',
    shareLink: 'link', cardExport: 'card', unorderedList: 'list', toc: 'list',
    'open-file': 'file', 'open-folder': 'folder', 'save-as': 'save', 'version-history': 'history',
    'export-image': 'image', 'export-image-mobile': 'mobile', 'export-pdf': 'file',
    'select-all': 'select', 'workspace-search': 'search', 'toggle-sidebar': 'side',
    'toggle-status-bar': 'status', 'toggle-toolbar': 'tools', 'toggle-theme': 'moon',
    'toggle-focus-mode': 'select', 'toggle-typewriter-mode': 'text', view: 'preview',
    settings: 'tune', about: 'info', 'check-update': 'history',
    'pen-nib': 'edit', 'magic-wand': 'ai', 'compress-alt': 'compress', 'expand-arrows': 'expand',
    'lightbulb-on': 'tip', 'align-justify': 'align',
};

export function actionIcon(id, options) {
    const key = Object.hasOwn(aliases, id) ? aliases[id] : id;
    return Object.hasOwn(paths, key) ? lineIcon(`<path d="${paths[key]}"/>`, options) : '';
}

// 文件分类由宿主判断；这里仅负责图形，不读取文件路径或文稿。
const fileGlyphs = {
    markdown: 'markdownFile', plaintext: 'file', image: 'image', video: 'video', audio: 'audioFile',
    spreadsheet: 'table', csv: 'table', code: 'codeFile', html: 'codeFile', xml: 'codeFile',
    json: 'codeFile', yaml: 'codeFile', ini: 'codeFile', env: 'codeFile',
    css: 'styleFile', less: 'styleFile', scss: 'styleFile',
    shell: 'terminalFile', powershell: 'terminalFile', dockerfile: 'terminalFile', diff: 'terminalFile',
};

export function fileTypeIcon(kind, badge, { className = 'file-icon', size = 16 } = {}) {
    const options = { className: `${className} file-icon--${kind}`, size };
    if (Object.hasOwn(fileGlyphs, kind)) return actionIcon(fileGlyphs[kind], options);
    if (!/^[A-Z0-9+#]{1,3}$/.test(badge)) return actionIcon('file', options);
    return lineIcon(`<path d="${page}"/><text class="file-icon__badge" x="12" y="16.6" text-anchor="middle"
        font-size="${badge.length === 3 ? 5.2 : 6.4}" font-weight="650" fill="currentColor" stroke="none">${badge}</text>`, options);
}

export function checkIcon(options) {
    return actionIcon('check', options);
}

/** 渲染用于提交消息的上箭头。 */
export function sendIcon() {
    return actionIcon('send');
}

/** 渲染用于停止当前任务的方形图标。 */
export function stopIcon() {
    return lineIcon('<rect x="7" y="7" width="10" height="10" rx="1.4" fill="currentColor" stroke="none"/>');
}

/**
 * 渲染卡片导出流程图标。
 *
 * 这一组图标统一使用 24px 视图、圆角端点与相同线宽，避免业务组件
 * 各自维护 SVG 后出现线宽、尺寸和视觉语言不一致的问题。
 * @param {string} content - SVG 图形内容
 * @returns {string} 图标 HTML
 */
function cardExportIcon(content) {
    return lineIcon(content, {
        className: 'card-export-flow__icon',
    });
}

/**
 * 卡片导出流程使用的圆角线性图标集合。
 * @type {Readonly<Record<string, () => string>>}
 */
export const cardExportIcons = Object.freeze({
    back: () => actionIcon('left', { className: 'card-export-flow__icon' }),
    multiCard: () => cardExportIcon(`
        <rect x="4" y="7" width="12" height="14" rx="2.5"/>
        <path d="M8 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-2"/>
    `),
    download: () => actionIcon('download', { className: 'card-export-flow__icon' }),
    fontDecrease: () => cardExportIcon(`
        <path d="m4 18 4.5-12L13 18M5.7 13.5h5.6"/>
        <path d="M16.5 11h4"/>
    `),
    fontIncrease: () => cardExportIcon(`
        <path d="m4 18 4.5-12L13 18M5.7 13.5h5.6"/>
        <path d="M16.5 11h4M18.5 9v4"/>
    `),
    downloadAll: () => cardExportIcon(`
        <path d="M12 3v10"/>
        <path d="m8.5 9.5 3.5 3.5 3.5-3.5"/>
        <path d="M5 17.5h14M7 21h10"/>
    `),
    close: () => actionIcon('close', { className: 'card-export-flow__icon' }),
});

/**
 * 渲染全局复制按钮图标，保证代码块、AI 结果等入口使用同一视觉资源。
 * @param {{success?:boolean}} [options] - 是否显示复制成功状态
 * @returns {string} 图标 HTML
 */
export function copyButtonIcon(options = {}) {
    if (options.success) {
        return checkIcon({ className: 'code-copy-button__icon', size: 16 });
    }
    return actionIcon('copy', {
        className: 'code-copy-button__icon toolbar-icon',
    });
}


// 页宽握柄有专属的纵向画布，保留羽毛笔原有的笔尖和中轴。
export function quillIcon() {
    return `<svg viewBox="0 0 20 52" aria-hidden="true" focusable="false">
        <path d="M10 1.5C5.8 6 3 12.4 3 20.5L7 25L3.1 23.5C3.3 30.8 5.1 36.6 10 40.5C14.6 37.3 17 31 17 21.2L13.2 23L16.9 18.4C16.6 11.4 13.9 5.6 10 1.5Z"/>
        <path d="M10 15V50.5"/>
    </svg>`;
}
