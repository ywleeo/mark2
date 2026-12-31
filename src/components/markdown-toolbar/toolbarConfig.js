/**
 * Markdown 工具栏按钮配置
 * 包含所有按钮的图标与标题；快捷键统一由 Markdown 快捷键贡献模块维护。
 */
import { t } from '../../i18n/index.js';
import { actionIcon } from '../../icons/uiIcons.js';

const toolbarIcon = id => actionIcon(id, { className: 'toolbar-icon' });

export const BUTTON_CONFIG = {
    bold: {
        icon: toolbarIcon('bold'),
        title: t('toolbar.bold')
    },
    italic: {
        icon: toolbarIcon('italic'),
        title: t('toolbar.italic')
    },
    strikethrough: {
        icon: toolbarIcon('strikethrough'),
        title: t('toolbar.strikethrough')
    },
    heading1: {
        icon: toolbarIcon('heading1'),
        title: t('toolbar.heading1')
    },
    heading2: {
        icon: toolbarIcon('heading2'),
        title: t('toolbar.heading2')
    },
    heading3: {
        icon: toolbarIcon('heading3'),
        title: t('toolbar.heading3')
    },
    code: {
        icon: toolbarIcon('code'),
        title: t('toolbar.code')
    },
    quote: {
        icon: toolbarIcon('quote'),
        title: t('toolbar.quote')
    },
    unorderedList: {
        icon: toolbarIcon('unorderedList'),
        title: t('toolbar.unorderedList')
    },
    orderedList: {
        icon: toolbarIcon('orderedList'),
        title: t('toolbar.orderedList')
    },
    taskList: {
        icon: toolbarIcon('taskList'),
        title: t('toolbar.taskList')
    },
    link: {
        icon: toolbarIcon('link'),
        title: t('toolbar.link')
    },
    image: {
        icon: toolbarIcon('image'),
        title: t('toolbar.image')
    },
    table: {
        icon: toolbarIcon('table'),
        title: t('toolbar.table')
    },
    horizontalRule: {
        icon: toolbarIcon('horizontalRule'),
        title: t('toolbar.horizontalRule')
    },
    codeBlock: {
        icon: toolbarIcon('codeBlock'),
        title: t('toolbar.codeBlock')
    },
    clearFormatting: {
        icon: toolbarIcon('clearFormatting'),
        title: t('toolbar.clearFormatting')
    },
    emoji: {
        icon: toolbarIcon('emoji'),
        title: t('toolbar.emoji')
    },
    cardExport: {
        icon: toolbarIcon('cardExport'),
        title: t('toolbar.cardExport')
    },
    copy: {
        icon: toolbarIcon('copy'),
        title: t('toolbar.copy')
    },
    copyMarkdown: {
        icon: toolbarIcon('copyMarkdown'),
        title: t('toolbar.copyMarkdown')
    },
    toggleViewMode: {
        icon: toolbarIcon('toggleViewMode'),
        title: t('toolbar.toggleViewMode')
    },
    toc: {
        icon: toolbarIcon('toc'),
        title: t('toolbar.toc')
    },
    heading: {
        icon: toolbarIcon('heading'),
        title: t('toolbar.heading')
    },
    list: {
        icon: toolbarIcon('list'),
        title: t('toolbar.list')
    },
    insert: {
        icon: toolbarIcon('insert'),
        title: t('toolbar.insert')
    },
    video: {
        icon: toolbarIcon('video'),
        title: t('toolbar.video')
    },
    shareLink: {
        icon: toolbarIcon('shareLink'),
        title: t('toolbar.shareLink')
    },
    aiWriting: {
        icon: toolbarIcon('aiWriting'),
        title: t('toolbar.aiWriting')
    }
};

/**
 * 工具栏布局分组
 * - fixed：左侧固定区，始终可见，不参与溢出收纳
 * - flow：左侧流动区，空间不足时从右往左收进「更多」菜单
 * - right：右侧保留区，仅放必须常驻的极少数动作
 * 每个内层数组是一个按钮组，组与组之间渲染分隔符；'heading' 渲染为标题下拉。
 */
export const TOOLBAR_GROUPS = {
    fixed: [
        ['bold', 'italic', 'strikethrough', 'code'],
        ['heading', 'list', 'insert'],
    ],
    flow: [
        ['quote', 'codeBlock'],
        ['clearFormatting'],
        ['cardExport'],
        ['copy', 'shareLink'],
    ],
    right: ['aiWriting', 'toggleViewMode'],
};

/**
 * 下拉选择器配置：把一组互斥操作收进下拉（标题、列表）。
 * 'heading'/'list' 在 TOOLBAR_GROUPS 中作为特殊项，渲染为下拉而非按钮。
 * onSelect 回调由 MarkdownToolbar 在渲染时注入。
 */
export const SELECT_CONFIGS = {
    heading: {
        dataAction: 'heading',
        icon: BUTTON_CONFIG.heading.icon,
        ariaLabel: t('toolbar.heading'),
        items: [
            { value: 0, label: t('toolbar.paragraph'), itemClass: 'toolbar-select-panel__item--h0' },
            { value: 1, label: t('toolbar.heading1'), itemClass: 'toolbar-select-panel__item--h1' },
            { value: 2, label: t('toolbar.heading2'), itemClass: 'toolbar-select-panel__item--h2' },
            { value: 3, label: t('toolbar.heading3'), itemClass: 'toolbar-select-panel__item--h3' },
        ],
    },
    list: {
        dataAction: 'list',
        icon: BUTTON_CONFIG.list.icon,
        ariaLabel: t('toolbar.list'),
        items: [
            { value: 'unorderedList', label: t('toolbar.unorderedList'), iconHtml: BUTTON_CONFIG.unorderedList.icon },
            { value: 'orderedList', label: t('toolbar.orderedList'), iconHtml: BUTTON_CONFIG.orderedList.icon },
            { value: 'taskList', label: t('toolbar.taskList'), iconHtml: BUTTON_CONFIG.taskList.icon },
        ],
    },
    insert: {
        dataAction: 'insert',
        icon: BUTTON_CONFIG.insert.icon,
        ariaLabel: t('toolbar.insert'),
        items: [
            { value: 'link', label: t('toolbar.link'), iconHtml: BUTTON_CONFIG.link.icon },
            { value: 'image', label: t('toolbar.image'), iconHtml: BUTTON_CONFIG.image.icon },
            { value: 'video', label: t('toolbar.video'), iconHtml: BUTTON_CONFIG.video.icon },
            { value: 'table', label: t('toolbar.table'), iconHtml: BUTTON_CONFIG.table.icon },
            { value: 'horizontalRule', label: t('toolbar.horizontalRule'), iconHtml: BUTTON_CONFIG.horizontalRule.icon },
            { value: 'emoji', label: t('toolbar.emoji'), iconHtml: BUTTON_CONFIG.emoji.icon },
        ],
    },
    copy: {
        dataAction: 'copy',
        icon: BUTTON_CONFIG.copyMarkdown.icon,
        ariaLabel: t('toolbar.copy'),
        items: [
            { value: 'copy', label: t('toolbar.copySelection') },
            { value: 'copyMarkdown', label: t('toolbar.copyMarkdown') },
            { value: 'copyPlainText', label: t('toolbar.copyPlainText') },
        ],
    },
};
