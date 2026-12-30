import MarkdownIt from 'markdown-it';
import markdownItTaskLists from 'markdown-it-task-lists';
import markdownItMultimdTable from 'markdown-it-multimd-table';
import texmath from 'markdown-it-texmath';
import katex from 'katex';
import { markdownItCjkEmphasis } from './markdownItCjkEmphasis.js';
import { addDetailsBlockMarkdownRule } from './detailsBlockMarkdown.js';

export { markdownItCjkEmphasis, addDetailsBlockMarkdownRule };
export * from './MarkdownPreprocessor.js';
export * from './markdownFormatting.js';

export function listIsTight(tokens, i) {
    while (++i < tokens.length) {
        if (tokens[i].type !== 'list_item_open') {
            return Boolean(tokens[i].hidden);
        }
    }
    return false;
}

export function withoutTrailingNewline(text) {
    if (!text) return '';
    return text.endsWith('\n') ? text.slice(0, -1) : text;
}

export function getSourcepos(token) {
    if (!token || !Array.isArray(token.map)) {
        return null;
    }
    const [start, end] = token.map;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
        return null;
    }
    return `${start + 1}:${end}`;
}

/**
 * 从 markdown-it 表格单元格 token 中读取对齐语义。
 * @param {object|null} token - th/td token。
 * @returns {'left'|'center'|'right'|null} Markdown 列对齐方式。
 */
function getTableAlignment(token) {
    const style = token?.attrGet?.('style') || '';
    const match = style.match(/text-align\s*:\s*(left|center|right)/i);
    return match ? match[1].toLowerCase() : null;
}

// 顶层 block 之间额外空行（用户在源码里特意留的视觉间距）按 markdown 语义会
// 被合并成默认的一个空行。这里靠 markdown-it 给每个 block 留的 map 行号差，把多
// 出来的空行还原成空的 paragraph token 注入到 token 流里，让 ProseMirror doc
// 持有这些"空段落"节点；序列化时再把它们写回额外的 \n，做到 round-trip 幂等。
//
// 仅在顶层（level === 0）做。list / blockquote 内部的空行有自己的语义（loose
// list / blockquote 续行），不能碰。
export function injectBlankLinePlaceholders(tokens) {
    if (!Array.isArray(tokens) || tokens.length === 0) return tokens;
    const TokenCtor = tokens[0].constructor;
    if (!TokenCtor) return tokens;

    const out = [];
    let prevEndLine = -1;

    for (const tok of tokens) {
        // 顶层 block 起点：level=0，nesting >= 0（opener 或自闭合 token），带 map
        const isTopBlockStart = tok.level === 0 && tok.nesting >= 0 && Array.isArray(tok.map);

        if (isTopBlockStart) {
            const startLine = tok.map[0];
            // gap = startLine - prevEndLine（map[1] 是结束行的下一行，所以 gap == 中间空行数）
            // 默认 markdown 段落分隔已经隐含一个空行，多出来 (gap - 1) 个才需要补
            if (prevEndLine >= 0 && startLine > prevEndLine) {
                const extra = startLine - prevEndLine - 1;
                for (let j = 0; j < extra; j += 1) {
                    const open = new TokenCtor('paragraph_open', 'p', 1);
                    open.block = true;
                    const inline = new TokenCtor('inline', '', 0);
                    inline.content = '';
                    inline.children = [];
                    inline.block = true;
                    inline.level = 1;
                    const close = new TokenCtor('paragraph_close', 'p', -1);
                    close.block = true;
                    out.push(open, inline, close);
                }
            }
            prevEndLine = tok.map[1];
        }

        out.push(tok);
    }

    return out;
}

/** 创建与当前 ProseMirror 架构匹配的 Markdown 分词器。 */
export function createMarkdownTokenizer({ translationRule } = {}) {
    const md = new MarkdownIt({
        html: true,
        breaks: true,
        linkify: false,
    });

    md.use(markdownItMultimdTable, {
        multiline: true,
        rowspan: true,
        headerless: true,
        multibody: true,
        autolabel: true,
    });

    // label/labelAfter 会把整段内容再塞一份到 <label> html_inline 里——我们用 TipTap 渲染、
    // html_inline fallback 会 extractInlineText 把这段文字加回 doc 导致内容写两份，
    // 进而被序列化器逐字转义，每存一次反斜杠翻倍。这两个选项一定不能开。
    md.use(markdownItTaskLists, {
        enabled: true,
    });

    md.use(markdownItCjkEmphasis);

    // 只消费紧贴图片的宽度注释，保留标准 Markdown 路径、alt 和 title。
    md.core.ruler.after('inline', 'mark2ImageWidth', state => {
        for (const { children } of state.tokens) {
            if (!children) continue;
            for (let i = children.length - 1; i > 0; i--) {
                if (children[i - 1].type !== 'image' || children[i].type !== 'html_inline') continue;
                const match = children[i].content.match(/^<!--mark2-width:([3-9]\d|100)%-->$/);
                if (!match) continue;
                children[i - 1].attrSet('data-mark2-width', match[1]);
                children.splice(i, 1);
            }
        }
    });

    // details 必须在通用 html_block 之前识别，否则开始/正文/结束会被拆成互不关联的块。
    addDetailsBlockMarkdownRule(md);
    if (translationRule) translationRule(md);

    md.use(texmath, {
        engine: katex,
        delimiters: 'dollars',
        katexOptions: { throwOnError: false },
    });

    return md;
}

// Standalone $$ delimiters contribute line breaks that aren't part of the formula.
// Preserve indentation and blank lines inside multiline LaTeX.
export function blockLatex(value = '') {
    const lines = value.split(/\r\n?|\n/);
    let start = 0, end = lines.length;
    while (start < end && !lines[start].trim()) start++;
    while (end > start && !lines[end - 1].trim()) end--;
    return lines.slice(start, end).join('\n');
}

function mathBlockAttrs(tok) {
    return { latex: blockLatex(tok.content), sourcepos: getSourcepos(tok) };
}

export function createTokenMap(schema) {
    const hasMark = (name) => Boolean(schema.marks && schema.marks[name]);
    const tokens = {
        blockquote: { block: 'blockquote', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        paragraph: { block: 'paragraph', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        list_item: { block: 'listItem', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        bullet_list: {
            block: 'bulletList',
            getAttrs: (tok, allTokens, index) => ({
                tight: listIsTight(allTokens, index),
                sourcepos: getSourcepos(tok),
            }),
        },
        ordered_list: {
            block: 'orderedList',
            getAttrs: (tok, allTokens, index) => ({
                order: Number(tok.attrGet('start')) || 1,
                tight: listIsTight(allTokens, index),
                sourcepos: getSourcepos(tok),
            }),
        },
        heading: {
            block: 'heading',
            getAttrs: tok => ({
                level: Number(tok.tag.slice(1)) || 1,
                sourcepos: getSourcepos(tok),
            }),
        },
        code_block: { block: 'codeBlock', noCloseToken: true, getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        fence: {
            block: 'codeBlock',
            getAttrs: tok => ({ language: (tok.info || '').trim() || null, sourcepos: getSourcepos(tok) }),
            noCloseToken: true,
        },
        hr: { node: 'horizontalRule', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        image: {
            node: 'image',
            getAttrs: tok => {
                const src = tok.attrGet('src') || '';
                return {
                    src,
                    alt: tok.children?.[0]?.content || null,
                    displayWidth: Number(tok.attrGet('data-mark2-width')) || null,
                    title: tok.attrGet('title') || null,
                    dataOriginalSrc: src || null,
                    sourcepos: getSourcepos(tok),
                };
            },
        },
        hardbreak: { node: 'hardBreak' },
        softbreak: { node: 'hardBreak' },

        em: hasMark('italic') ? { mark: 'italic' } : { ignore: true },
        strong: hasMark('bold') ? { mark: 'bold' } : { ignore: true },
        s: hasMark('strike') ? { mark: 'strike' } : { ignore: true },
        link: hasMark('link')
            ? {
                mark: 'link',
                getAttrs: tok => ({
                    href: tok.attrGet('href'),
                    title: tok.attrGet('title') || null,
                }),
            }
            : { ignore: true },
        code_inline: hasMark('code') ? { mark: 'code', noCloseToken: true } : { ignore: true, noCloseToken: true },

        table: { block: 'table', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        thead: { ignore: true },
        tbody: { ignore: true },
        tr: { block: 'tableRow', getAttrs: tok => ({ sourcepos: getSourcepos(tok) }) },
        th: {
            block: 'tableHeader',
            getAttrs: tok => ({
                sourcepos: getSourcepos(tok),
                markdownAlignment: getTableAlignment(tok),
            }),
        },
        td: {
            block: 'tableCell',
            getAttrs: tok => ({
                sourcepos: getSourcepos(tok),
                markdownAlignment: getTableAlignment(tok),
            }),
        },

        html_inline: { ignore: true, noCloseToken: true },
        html_block: { ignore: true, noCloseToken: true },

        math_inline: { node: 'mathInline', noCloseToken: true, getAttrs: tok => ({ latex: tok.content || '' }) },
        math_inline_double: { node: 'mathBlock', noCloseToken: true, getAttrs: mathBlockAttrs },
        math_block: { node: 'mathBlock', noCloseToken: true, getAttrs: mathBlockAttrs },
        math_block_eqno: { node: 'mathBlock', noCloseToken: true, getAttrs: mathBlockAttrs },
        details: {
            block: 'detailsBlock',
            getAttrs: tok => ({
                ...(tok.meta?.attrs || {}),
                sourcepos: getSourcepos(tok),
            }),
        },
        details_summary: { block: 'detailsSummary' },
    };

    if (schema.nodes.translationBlock) {
        tokens.mark2_translation = { block: 'translationBlock',
            getAttrs: tok => ({ ...tok.meta, sourcepos: getSourcepos(tok) }) };
    }

    return tokens;
}
