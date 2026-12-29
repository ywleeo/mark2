import { mountEditor } from '@mark2/editor';
import '@mark2/editor/style.css';
import markdown from './sample.md?raw';

const output = document.querySelector('pre');
const editors = ['classic', 'editorial'].map(theme => mountEditor(document.getElementById(theme), {
    markdown, theme, locale: 'zh-CN',
    host: { resolveImage: name => name === 'cover.svg' ? './cover.svg' : null },
    onChange() { if (output.parentElement.open) refresh(); },
}));

function refresh() {
    output.textContent = editors.map(editor => editor.getMarkdown()).join('\n\n---\n\n');
}
output.parentElement.ontoggle = refresh;
export { editors };
