import katex from 'katex';
import { blockLatex } from '@mark2/renderer/model';
import { addClickHandler } from '@mark2/renderer/pointer';
import { attachImageControls } from './ImageControls.js';
import { tableTarget } from './objectEditing.js';
import { editFormula, renderObjectMenu } from './objectMenu.js';
import { insertBlock } from './documentEditing.js';
import { translator } from './locale.js';

function element(parent, tag, text) {
    const el = parent.ownerDocument.createElement(tag);
    if (text) el.textContent = text;
    parent.append(el);
    return el;
}

export function createControls(root, host, locale) {
    const t = translator(locale);
    const report = err => host.onError ? host.onError(err) : console.error(err);
    const controller = new AbortController();
    const { signal } = controller;
    const panel = element(root, 'section');
    panel.className = 'mark2-menu';
    panel.setAttribute('role', 'menu');
    panel.hidden = true;
    const cleanups = [];
    let dismiss;
    function closeMenu() {
        panel.hidden = true;
        cleanups.splice(0).forEach(fn => fn());
        panel.replaceChildren();
    }

    function dialog(title, fields, preview) {
        dismiss?.();
        return new Promise(resolve => {
            const box = element(root, 'dialog');
            box.setAttribute('aria-label', title);
            element(box, 'strong', title);
            const inputs = {};
            for (const [key, label, value] of fields) {
                const input = element(element(box, 'label', label), key === 'latex' ? 'textarea' : 'input');
                input.value = value || '';
                inputs[key] = input;
            }
            preview?.(box, inputs);
            const actions = element(box, 'footer');
            const stops = [];
            function finish(value) {
                stops.forEach(fn => fn());
                dismiss = null;
                box.close();
                box.remove();
                resolve(value);
            }
            dismiss = () => finish(null);
            box.oncancel = event => { event.preventDefault(); finish(null); };
            function action(label, fn) {
                const button = element(actions, 'button', t(label));
                button.type = 'button';
                stops.push(addClickHandler(button, fn, { preventDefault: true }));
            }
            if (fields.length) action('common.cancel', dismiss);
            action(fields.length ? 'confirm' : 'common.close', () => {
                finish(Object.fromEntries(Object.entries(inputs).map(([k, el]) =>
                    [k, k === 'latex' ? blockLatex(el.value) : el.value])));
            });
            box.showModal();
        });
    }
    const ui = {
        t,
        isMac: /Mac|iPhone|iPad/.test(navigator.platform),
        lineIcon: path => '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' + path + '</svg>',
        copyButtonIcon: () => '',
        async writeClipboard(text) {
            try {
                if (host.writeClipboard) await host.writeClipboard(text);
                else await navigator.clipboard.writeText(text);
            } catch (err) { report(err); }
        },
        showCaptionDialog: caption => dialog(t('object.captionTitle'), [['caption', t('object.captionLabel'), caption]]),
        showMathBlockDialog: ({ latex }) => dialog(t('document.mathBlock'),
            [['latex', t('toolbar.mathBlockDialogLatex'), latex]], (box, { latex: field }) => {
                const preview = element(box, 'output');
                field.oninput = () => {
                    field.rows = Math.min(8, field.value.split('\n').length);
                    try { katex.render(field.value, preview, { displayMode: true, trust: false }); }
                    catch { preview.textContent = t('object.invalid'); }
                };
                field.oninput();
            }),
    };
    async function chooseImage({ url = '', alt = '' } = {}) {
        const result = host.pickImage ? await host.pickImage({ src: url, alt, signal })
            : await dialog(t('toolbar.image'), [['src', t('toolbar.imageDialogUrl'), url], ['alt', t('toolbar.imageDialogAlt'), alt]]);
        if (result?.src) return { type: 'image', attrs: { src: result.src, dataOriginalSrc: result.src, alt: result.alt || '', title: result.title || null } };
    }
    const label = name => t(name === 'mathBlock' ? 'document.mathBlock' : 'toolbar.' + name);

    function attach(editor) {
        const { view } = editor;
        const current = doc => !signal.aborted && !editor.isDestroyed && editor.state.doc === doc;
        const removeImages = attachImageControls(editor, root, {
            show(src, alt) {
                dialog(alt || t('object.zoom'), [], box => {
                    const img = element(box, 'img');
                    img.src = src;
                    img.alt = alt;
                });
            },
        });
        async function insert(action) {
            const { doc, selection } = editor.state;
            let payload;
            if (action === 'image') {
                payload = await chooseImage();
                if (!payload) return;
            } else if (action === 'mathBlock') {
                const result = await ui.showMathBlockDialog({});
                if (!result?.latex) return;
                payload = { type: action, attrs: result };
            }
            if (current(doc) && editor.state.selection.eq(selection)) insertBlock(editor, action, 'here', payload);
        }
        function open(x, y, object) {
            closeMenu();
            const { doc } = editor.state;
            const valid = () => current(doc);
            function item(text, run, { parent = panel, more, hint } = {}) {
                const button = element(parent, 'button', text);
                button.type = 'button';
                button.setAttribute('role', 'menuitem');
                if (hint || more) element(button, 'small', more ? '›' : hint);
                cleanups.push(addClickHandler(button, async () => {
                    if (!more) closeMenu();
                    if (!valid()) return;
                    try { await run(); } catch (err) { report(err); }
                }, { preventDefault: true }));
                return button;
            }
            function page(build) {
                closeMenu();
                build();
                panel.hidden = false;
                panel.style.left = Math.max(4, Math.min(x, innerWidth - panel.offsetWidth - 6)) + 'px';
                panel.style.top = Math.max(4, Math.min(y, innerHeight - panel.offsetHeight - 6)) + 'px';
                panel.querySelector('button')?.focus({ preventScroll: true });
            }
            page(() => {
                if (object) {
                    renderObjectMenu({
                        object, editor, item, divider: () => element(panel, 'hr'), page, panel, valid,
                        cleanups, chooseImage, type: label(object.node.type.name),
                    }, ui);
                } else {
                    element(panel, 'div', t('document.insert'));
                    for (const id of ['table', 'image', 'mathBlock', 'codeBlock', 'horizontalRule']) {
                        item(label(id), () => insert(id));
                    }
                }
            });
        }

        function targetAt(event) {
            const target = event.target.closest('img:not(.ProseMirror-separator), .math-block, hr, pre');
            if (!target || !view.dom.contains(target)) return;
            const pos = view.posAtDOM(target.parentNode, Array.prototype.indexOf.call(target.parentNode.childNodes, target));
            const node = editor.state.doc.nodeAt(pos);
            if (!node || !['image', 'mathBlock', 'horizontalRule', 'codeBlock'].includes(node.type.name)) return;
            return { node, pos, caret: pos + 1 };
        }
        view.dom.addEventListener('contextmenu', event => {
            const x = event.clientX, y = event.clientY;
            const cell = event.target.closest('th,td');
            let target = targetAt(event);
            if (target) {
                if (target.node.type.name === 'codeBlock') {
                    const hit = view.posAtCoords({ left: x, top: y });
                    if (hit) target.caret = Math.max(target.pos + 1, Math.min(hit.pos, target.pos + target.node.nodeSize - 1));
                }
                editor.commands.setNodeSelection(target.pos);
            } else if (cell && view.dom.contains(cell)) {
                editor.commands.setTextSelection(view.posAtDOM(cell, 0) + 1);
                target = tableTarget(editor.state);
            } else {
                const hit = view.posAtCoords({ left: x, top: y });
                if (!hit || !editor.state.selection.empty) return;
                editor.commands.setTextSelection(hit.pos);
            }
            event.preventDefault();
            open(x, y, target);
        }, { signal });
        view.dom.addEventListener('mark2-code-language', event => {
            const { pos } = event.detail;
            const { left, bottom } = event.target.getBoundingClientRect();
            open(left, bottom, { node: editor.state.doc.nodeAt(pos), pos, languages: true, caret: pos + 1 });
        }, { signal });
        view.dom.addEventListener('dblclick', event => {
            const target = targetAt(event);
            if (target?.node.type.name !== 'mathBlock') return;
            event.preventDefault();
            const { doc } = editor.state;
            editFormula(editor, target.pos, () => current(doc), ui).catch(report);
        }, { signal });
        view.dom.addEventListener('keydown', event => {
            if (panel.hidden) return;
            if (event.key === 'Escape') event.preventDefault();
            closeMenu();
        }, { signal, capture: true });
        panel.onkeydown = e => {
            if (e.key === 'Escape') { closeMenu(); view.focus(); }
            if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const items = [...panel.querySelectorAll('button')];
            items[(items.indexOf(e.target) + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length].focus();
        };
        function outside(e) {
            // A context click on a selected image can restore ProseMirror focus
            // after the menu opens. Only a real outside action should dismiss it.
            if (e.type === 'focusin' && view.dom.contains(e.target)) return;
            if (!panel.hidden && !panel.contains(e.target)) closeMenu();
        }
        root.ownerDocument.addEventListener('pointerdown', outside, { capture: true, signal });
        root.ownerDocument.addEventListener('focusin', outside, { signal });
        return () => {
            controller.abort();
            closeMenu();
            dismiss?.();
            removeImages();
            panel.remove();
        };
    }
    return { ui, attach };
}
