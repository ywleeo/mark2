import { Editor } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { common, createLowlight } from 'lowlight';
import { extractFrontmatter, preprocessMarkdown } from '@mark2/renderer/model';
import { bindImage, bindLinks, setTheme } from '@mark2/renderer/resources';
import { createEditorExtensions } from './editorExtensions.js';
import { createMarkdownParser, createMarkdownSerializer } from './markdownPipeline.js';
import { SourcePreservingMarkdownSerializer } from './SourcePreservingMarkdownSerializer.js';
import { MarkdownImage } from './MarkdownImage.js';
import { handleObjectKey } from './objectEditing.js';
import { createControls } from './controls.js';

const lowlight = createLowlight(common);

function imageExtension(host) {
    return MarkdownImage.extend({
        addNodeView() {
            return ({ node }) => {
                const { src, dataOriginalSrc, alt, title, displayWidth } = node.attrs;
                const dom = document.createElement('img');
                dom.alt = alt || '';
                dom.title = title || '';
                dom.referrerPolicy = 'no-referrer';
                if (Number.isInteger(displayWidth) && displayWidth >= 30 && displayWidth <= 100) {
                    dom.style.width = displayWidth + '%';
                }
                // Never put resolved URLs into ProseMirror transactions or history.
                return { dom, destroy: bindImage(dom, dataOriginalSrc || src, host) };
            };
        },
    });
}

export function mountEditor(container, { markdown = '', theme, locale = 'en', host = {}, onChange } = {}) {
    const root = container.ownerDocument.createElement('div');
    root.className = 'mark2-editor';
    container.append(root);
    const unbind = bindLinks(root, host);
    let revision = 0;
    let active;
    let destroyed = false;

    function setMarkdown(source) {
        if (destroyed) return;
        active?.dispose();
        const { ui, attach } = createControls(root, host, locale);
        const editor = new Editor({
            element: root, injectCSS: false,
            extensions: createEditorExtensions({
                lowlight, image: imageExtension(host), ui,
                copyCode: (_, dom) => ui.writeClipboard(dom.querySelector('code').textContent),
            }),
            editorProps: {
                attributes: { class: 'mark2-content' },
                handleKeyDown: (view, event) => handleObjectKey(view, event, editor),
                // Standalone paste is plain text. Rich desktop paste has its own adapter.
                handleDOMEvents: {
                    paste(view, event) {
                        if (!event.clipboardData?.types.includes('text/html')) return false;
                        const text = event.clipboardData.getData('text/plain');
                        event.preventDefault();
                        if (text) view.pasteText(text, event);
                        return true;
                    },
                },
                transformPastedHTML: () => '',
            },
        });
        const { view, schema } = editor;
        setTheme(view.dom, theme);
        const { raw, body } = extractFrontmatter(source.replace(/\r\n?/g, '\n'));
        const doc = createMarkdownParser(schema).parse(preprocessMarkdown(body));
        const writer = new SourcePreservingMarkdownSerializer({ markdownSerializer: createMarkdownSerializer(schema) });
        writer.reset(body, doc);
        // The loaded document is the start of this history, never an undo step.
        view.updateState(EditorState.create({ doc, plugins: editor.state.plugins }));
        const detach = attach(editor);
        let previous = doc;
        function notify() {
            if (editor.isDestroyed || view.composing || editor.state.doc.eq(previous)) return;
            previous = editor.state.doc;
            onChange?.({ revision: ++revision });
        }
        // A composition can produce multiple temporary transactions. Defer
        // until ProseMirror has processed compositionend, even if it emits no update.
        const finishComposition = () => queueMicrotask(notify);
        view.dom.addEventListener('compositionend', finishComposition);
        editor.on('update', notify);
        active = {
            editor,
            read() {
                if (doc.eq(editor.state.doc)) return source;
                const result = (raw ? raw + '\n' : '') + writer.serialize(editor.state.doc);
                return source.includes('\r\n') ? result.replace(/\n/g, '\r\n') : result;
            },
            dispose() {
                view.dom.removeEventListener('compositionend', finishComposition);
                detach();
                editor.destroy();
            },
        };
    }

    setMarkdown(markdown);
    return {
        setMarkdown,
        setTheme(value) {
            theme = value;
            if (!destroyed) setTheme(active.editor.view.dom, theme);
        },
        focus() { if (!destroyed) active.editor.view.focus(); },
        getMarkdown() { return active?.read() ?? ''; },
        undo() { return !destroyed && active.editor.commands.undo(); },
        redo() { return !destroyed && active.editor.commands.redo(); },
        destroy() {
            if (destroyed) return;
            destroyed = true;
            active.dispose();
            active = null;
            unbind();
            root.remove();
        },
    };
}
