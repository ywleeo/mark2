import { Node, mergeAttributes } from '@tiptap/core';

// Tiptap 自定义图片节点
export const MarkdownImage = Node.create({
    name: 'image',
    addOptions() {
        return { mapAttributes: attrs => attrs };
    },
    inline: true,
    group: 'inline',
    draggable: true,
    selectable: true,
    addAttributes() {
        return {
            src: {
                default: null,
            },
            alt: {
                default: null,
            },
            title: {
                default: null,
            },
            displayWidth: {
                default: null,
                parseHTML: el => Number(el.getAttribute('data-mark2-width')) || null,
                renderHTML: ({ displayWidth: width }) => Number.isInteger(width) && width >= 30 && width <= 100
                    ? { 'data-mark2-width': width, style: 'width:' + width + '%;height:auto' } : {},
            },
            dataOriginalSrc: {
                default: null,
                parseHTML: element => element.getAttribute('data-original-src'),
                renderHTML: attributes => {
                    if (!attributes.dataOriginalSrc) {
                        return {};
                    }
                    return { 'data-original-src': attributes.dataOriginalSrc };
                },
            },
        };
    },
    parseHTML() {
        return [
            {
                tag: 'img[src]',
            },
        ];
    },
    renderHTML({ HTMLAttributes }) {
        const attrs = this.options.mapAttributes({ ...HTMLAttributes });
        return ['img', mergeAttributes(attrs, { referrerpolicy: 'no-referrer' })];
    },
});
