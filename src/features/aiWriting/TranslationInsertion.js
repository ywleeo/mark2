/** 构建和插入译文块，内部沿用正文的 Markdown 规则。 */
import { allowTranslationWrite } from './TranslationEditLock.js';
import { getTranslationLanguage } from '../../modules/translator/translationLanguages.js';

/** 用样式容器包裹模型返回的 Markdown，保持行内格式和多段结构。 */
export function buildTranslationBlock(state, translation, parseMarkdown, targetLanguage) {
    const text = String(translation || '').trim();
    if (!text) return null;
    const content = parseMarkdown(text)?.content;
    if (!content?.size) return null;
    return state.schema.nodes.translationBlock?.create({ targetLanguage: getTranslationLanguage(targetLanguage)?.code ?? null }, content) ?? null;
}

/** 在一个可撤销事务内插入整批译文，任何段落无法写入时丢弃该事务。 */
export function buildDocumentTranslationTransaction(state, entries, parseMarkdown) {
    const transaction = state.tr;
    let last;
    for (const { insertAt, translation, targetLanguage, sourceTable } of entries) {
        const parsed = buildTranslationBlock(state, translation, parseMarkdown, targetLanguage);
        const block = sourceTable ? buildTranslatedTableBlock(parsed, sourceTable) : parsed;
        if (!block) return null;
        last = writeTranslationBlock(transaction, transaction.mapping.map(insertAt), block);
        if (!last) return null;
    }
    if (!last) return null;
    return { transaction: allowTranslationWrite(transaction), ...last, addedSize: transaction.doc.content.size - state.doc.content.size };
}

/** Copies translated cell content into the original table structure and alignment. */
function buildTranslatedTableBlock(block, source) {
    const table = block?.firstChild;
    if (block?.childCount !== 1 || table.type !== source.type || table.childCount !== source.childCount) return null;
    const rows = [];
    for (let rowIndex = 0; rowIndex < source.childCount; rowIndex += 1) {
        const originalRow = source.child(rowIndex);
        const translatedRow = table.child(rowIndex);
        if (translatedRow.childCount !== originalRow.childCount) return null;
        const cells = [];
        for (let index = 0; index < originalRow.childCount; index += 1) {
            const original = originalRow.child(index);
            const translated = translatedRow.child(index);
            cells.push(original.type.create({ ...original.attrs, sourcepos: null }, translated.content));
        }
        rows.push(originalRow.type.create({ ...originalRow.attrs, sourcepos: null }, cells));
    }
    return block.type.create(block.attrs, source.type.create({ ...source.attrs, sourcepos: null }, rows));
}

/** Replaces matching translations attached to the source block, preserving other languages and their order. */
export function writeTranslationBlock(transaction, position, block, { replaceLanguage = true } = {}) {
    const resolved = transaction.doc.resolve(position);
    const index = resolved.index();
    const parent = resolved.parent;
    if (resolved.textOffset || !parent.canReplaceWith(index, index, block.type)) return null;

    let cursor = position;
    const matches = [];
    const language = block.attrs.targetLanguage;
    for (let i = index; i < parent.childCount; i += 1) {
        const sibling = parent.child(i);
        if (sibling.type !== block.type) break;
        if (sibling.attrs.targetLanguage === language
            && ((language && replaceLanguage) || sibling.textContent === block.textContent)) {
            matches.push({ from: cursor, to: cursor + sibling.nodeSize });
        }
        cursor += sibling.nodeSize;
    }

    const first = matches[0];
    if (!first) {
        transaction.insert(position, block);
        return { from: position, to: position + block.nodeSize };
    }
    for (let i = matches.length - 1; i > 0; i -= 1) {
        transaction.delete(matches[i].from, matches[i].to);
    }
    transaction.replaceWith(first.from, first.to, block);
    return { from: first.from, to: first.from + block.nodeSize };
}

/** Determines whether the selection represents a full source paragraph or heading. */
export function isWholeTranslationSourceBlock(doc, from, to) {
    const start = doc.resolve(from);
    const end = doc.resolve(to);
    return start.depth === 1 && start.sameParent(end) && start.parent.isTextblock
        && start.parentOffset === 0 && end.parentOffset === start.parent.content.size;
}

/** 从原文快照收集可安全插入译文的标题和段落，保留块内的原始顺序。 */
export function collectDocumentTranslationTargets(doc, serializeMarkdown) {
    const nodes = doc?.type.schema.nodes;
    if (!nodes?.translationBlock) return [];
    const targets = [];
    doc.descendants((node, position, parent, index) => {
        const type = node.type.name;
        if (type === 'translationBlock') return false;
        if (type === 'table') {
            // A table is one target so the original rows and cells remain intact.
            if (serializeMarkdown && node.textContent.trim() && parent.canReplaceWith(index + 1, index + 1, nodes.translationBlock)) {
                const markdown = serializeMarkdown(doc.type.create(null, node)).trim();
                if (markdown) targets.push({ from: position + 1, to: position + node.nodeSize - 1,
                    insertAt: position + node.nodeSize, heading: false, markdown, sourceTable: node });
            }
            return false;
        }
        if (node.type.spec.code) return false;
        if (type !== 'paragraph' && type !== 'heading') return true;
        if (node.textContent.trim() && parent.canReplaceWith(index + 1, index + 1, nodes.translationBlock)) {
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
