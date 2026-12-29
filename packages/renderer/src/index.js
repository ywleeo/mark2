import katex from 'katex';
import highlight from 'highlight.js/lib/common';
import { createMarkdownTokenizer, extractFrontmatter, preprocessMarkdown } from './model.js';
import { bindImage, bindLinks, setTheme } from './resources.js';

const md = createMarkdownTokenizer();
const rules = md.renderer.rules;
const escape = md.utils.escapeHtml;

// Keep HTML tokenization for details and width comments. Never forward arbitrary
// HTML (including checkbox-like attributes) into the reader.
rules.html_block = (tokens, i) => '<pre>' + escape(tokens[i].content) + '</pre>';
rules.html_inline = (tokens, i) => {
    const html = tokens[i].content;
    if (/^<br\s*\/?>$/i.test(html)) return '<br>';
    if (html.startsWith('<input class="task-list-item-checkbox"')) {
        return '<input disabled type="checkbox"' + (html.includes('checked=') ? ' checked' : '') + '>';
    }
    return escape(html);
};
rules.details_open = (tokens, i) => tokens[i].meta.attrs.open ? '<details open>' : '<details>';
rules.image = (tokens, i) => {
    const token = tokens[i];
    const src = escape(token.attrGet('src') || '');
    const title = escape(token.attrGet('title') || '');
    const alt = escape(token.content);
    const width = Number(token.attrGet('data-mark2-width'));
    const size = width >= 30 && width <= 100 ? ' style="width:' + width + '%"' : '';
    return '<img data-mark2-src="' + src + '" alt="' + alt + '" title="' + title + '" referrerpolicy="no-referrer"' + size + '>';
};
for (const type of ['math_inline', 'math_inline_double', 'math_block', 'math_block_eqno']) {
    rules[type] = (tokens, i) => {
        const latex = tokens[i].content;
        try {
            return katex.renderToString(latex, { displayMode: type !== 'math_inline', throwOnError: false, trust: false });
        } catch {
            return '<code>' + escape(latex) + '</code>';
        }
    };
}
md.options.highlight = (code, language) => language && highlight.getLanguage(language)
    ? highlight.highlight(code, { language, ignoreIllegals: true }).value : '';

export function parse(markdown) {
    const source = extractFrontmatter(markdown.replace(/\r\n?/g, '\n'));
    return { ...source, tokens: md.parse(preprocessMarkdown(source.body), {}) };
}

export function mountReader(container, { markdown = '', theme, host } = {}) {
    const root = container.ownerDocument.createElement('article');
    root.className = 'mark2-content mark2-reader';
    setTheme(root, theme);
    const unbind = bindLinks(root, host);
    let images = [];
    let destroyed = false;
    function setMarkdown(source) {
        if (destroyed) return;
        const { tokens } = parse(source);
        const template = root.ownerDocument.createElement('template');
        template.innerHTML = md.renderer.render(tokens, md.options, {});
        images.forEach(dispose => dispose());
        root.replaceChildren(template.content);
        for (const p of root.querySelectorAll('p')) {
            if (p.childElementCount && !p.textContent.trim() && !p.querySelector(':scope > :not(img,br)')) {
                const list = p.querySelectorAll('img');
                if (list.length > 1) p.classList.add('image-row');
                if (list.length === 1 && list[0].title) p.dataset.imageCaption = list[0].title;
            }
        }
        images = Array.from(root.querySelectorAll('img[data-mark2-src]'),
            img => bindImage(img, img.dataset.mark2Src, host));
    }
    setMarkdown(markdown);
    container.append(root);
    return {
        setMarkdown,
        setTheme: value => setTheme(root, value),
        destroy() {
            if (destroyed) return;
            destroyed = true;
            unbind();
            images.forEach(dispose => dispose());
            images = [];
            root.remove();
        },
    };
}
