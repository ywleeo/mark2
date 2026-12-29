import { addClickHandler } from '../../utils/PointerHelper.js';
import { t } from '../../i18n/index.js';
import { copyButtonIcon } from '../../icons/uiIcons.js';

export const languages = {
    python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript', sql: 'SQL', bash: 'Shell',
    json: 'JSON', html: 'HTML', css: 'CSS', java: 'Java', go: 'Go', rust: 'Rust', cpp: 'C++', swift: 'Swift',
};

export function languageLabel(id) {
    return id && id !== 'plaintext' ? (Object.hasOwn(languages, id) ? languages[id] : id) : t('object.plain');
}

export function codeBlockView({ node, getPos, editor }, copy) {
    const dom = document.createElement('pre');
    dom.className = 'code-block hljs object-code';
    const contentDOM = document.createElement('code');
    const bar = document.createElement('div');
    bar.className = 'code-block-actions';
    bar.contentEditable = 'false';
    const lang = document.createElement('button');
    const copyButton = document.createElement('button');
    lang.type = copyButton.type = 'button';
    lang.setAttribute('aria-haspopup', 'menu');
    copyButton.innerHTML = copyButtonIcon();
    copyButton.setAttribute('aria-label', t('code.copy'));
    copyButton.dataset.label = t('menu.copy');
    bar.append(lang, copyButton);
    dom.append(bar, contentDOM);
    bar.onmousedown = e => e.preventDefault();
    const disposeLang = addClickHandler(lang, () => {
        if (!editor.isEditable) return;
        lang.dispatchEvent(new CustomEvent('mark2-code-language', { bubbles: true, detail: { pos: getPos() } }));
    }, { preventDefault: true });
    const disposeCopy = addClickHandler(copyButton, () => copy(copyButton, dom), { preventDefault: true });
    function update(next) {
        if (next.type !== node.type) return false;
        const id = next.attrs.language;
        if (node.attrs.language !== id || !lang.dataset.label) {
            lang.dataset.label = languageLabel(id);
            lang.setAttribute('aria-label', t('object.language') + ' · ' + lang.dataset.label);
            contentDOM.className = id ? 'language-' + id.split(/\s/)[0] : '';
        }
        node = next;
        return true;
    }
    update(node);
    return {
        dom, contentDOM, update,
        stopEvent: e => bar.contains(e.target),
        ignoreMutation: m => m.type !== 'selection' && bar.contains(m.target),
        destroy() {
            disposeLang();
            disposeCopy();
            clearTimeout(copyButton._copyFeedbackTimer);
        },
    };
}
