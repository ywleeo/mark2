/** Builds AI-readable HTML context without executing the page or loading its resources. */
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
turndown.use(gfm);

/** Keeps document structure and image descriptions while skipping inactive and navigation content. */
export function extractHtmlTaskContent(source) {
    // Template content is inert, including external resources and custom elements.
    const template = document.createElement('template');
    template.innerHTML = String(source || '');
    const fragment = template.content;
    const title = fragment.querySelector('title')?.textContent.trim() || '';
    fragment.querySelectorAll('script, style, template, title, noscript, nav, footer, iframe, object, embed, [hidden], [aria-hidden="true"]')
        .forEach(node => node.remove());

    const body = fragment.querySelector('main, [role="main"]') || fragment;
    body.querySelectorAll('img').forEach(img => img.replaceWith(fragment.ownerDocument.createTextNode(img.getAttribute('alt') || '')));
    const container = fragment.ownerDocument.createElement('div');
    while (body.firstChild) container.appendChild(body.firstChild);
    const markdown = turndown.turndown(container).trim();
    return [title ? `# ${title}` : '', markdown].filter(Boolean).join('\n\n');
}
