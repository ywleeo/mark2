/** 复用编辑器的 HTML 容器保存译文，正文按原有 Markdown 规则解析。 */
import { TRANSLATION_BLOCK_CLASS } from './TranslationMarkdown.js';

/** 用样式容器包裹模型返回的 Markdown，保持行内格式和多段结构。 */
export function buildTranslationBlock(state, translation, parseMarkdown) {
    const text = String(translation || '').trim();
    if (!text) return null;
    const content = parseMarkdown(text)?.content;
    if (!content?.size) return null;
    return state.schema.nodes.htmlDiv.create({ class: TRANSLATION_BLOCK_CLASS }, content);
}

/** 在一个可撤销事务内插入整批译文，任何段落无法写入时丢弃该事务。 */
export function buildDocumentTranslationTransaction(state, entries, parseMarkdown) {
    const transaction = state.tr;
    let last;
    for (const { insertAt, translation } of entries) {
        const block = buildTranslationBlock(state, translation, parseMarkdown);
        if (!block) return null;
        const position = transaction.mapping.map(insertAt);
        const resolved = transaction.doc.resolve(position);
        const index = resolved.index();
        if (resolved.textOffset || !resolved.parent.canReplaceWith(index, index, block.type)) return null;
        transaction.insert(position, block);
        last = { from: position, to: position + block.nodeSize };
    }
    if (!last) return null;
    return { transaction, ...last, addedSize: transaction.doc.content.size - state.doc.content.size };
}

/** 从原文快照收集可安全插入译文的标题和段落，保留块内的原始顺序。 */
export function collectDocumentTranslationTargets(doc, serializeMarkdown) {
    const nodes = doc?.type.schema.nodes;
    if (!nodes?.htmlDiv) return [];
    const targets = [];
    doc.descendants((node, position, parent, index) => {
        const type = node.type.name;
        if (type === 'htmlDiv' && node.attrs.class === TRANSLATION_BLOCK_CLASS) return false;
        // 表格单元格的 Markdown 无法往返保留引用块，代码块也不需要翻译。
        if (type === 'table' || node.type.spec.code) return false;
        if (type !== 'paragraph' && type !== 'heading') return true;
        if (node.textContent.trim() && parent.canReplaceWith(index + 1, index + 1, nodes.htmlDiv)) {
            targets.push({ from: position + 1, to: position + node.nodeSize - 1,
                insertAt: position + node.nodeSize, heading: type === 'heading',
                markdown: serializeTranslationText(doc, node, serializeMarkdown) });
        }
        return false;
    });
    return targets;
}

/** 保留行内格式；单个块无法序列化时使用纯文本。 */
function serializeTranslationText(doc, node, serializeMarkdown) {
    if (serializeMarkdown) {
        try {
            // 标题作为段落序列化，只传行内格式，不要求模型输出相同的标题级别。
            const paragraph = doc.type.schema.nodes.paragraph.create(null, node.content);
            const markdown = serializeMarkdown(doc.type.create(null, paragraph)).trim();
            if (markdown) return markdown;
        } catch {
            // 自定义行内节点可能没有对应的 Markdown 序列化规则。
        }
    }
    return node.textBetween(0, node.content.size, '\n', '\n');
}

/**
 * 找到选区末端所属顶层块之后的位置。
 * 译文应落在完整段落、列表或表格之后，不能从句子中间劈开原文结构。
 * @param {import('@tiptap/pm/model').Node} doc - 当前 ProseMirror 文档。
 * @param {number} position - 选区末端位置。
 * @returns {number} 可插入顶层 block 的安全位置。
 */
export function resolveTranslationInsertionPosition(doc, position) {
    if (!doc?.resolve) return 0;
    const clamped = Math.max(0, Math.min(Number(position) || 0, doc.content.size));
    const resolved = doc.resolve(clamped);
    for (let depth = resolved.depth; depth > 0; depth -= 1) {
        if (resolved.node(depth - 1).type.name === 'doc') {
            return resolved.after(depth);
        }
    }
    return clamped;
}
