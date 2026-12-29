import { addClickHandler } from './PointerHelper.js';

export function setTheme(root, theme) {
    root.dataset.mark2Theme = theme === 'editorial' ? 'editorial' : 'classic';
}

// Only a host can opt in to fetching images. Ownership of borrowed URLs stays
// with the host. A Blob becomes a local URL owned by this particular view.
export function bindImage(img, source, host = {}) {
    const controller = new AbortController();
    const { signal } = controller;
    let temporary;
    async function load() {
        if (!source || !host.resolveImage) return;
        try {
            const value = await host.resolveImage(source, { signal });
            if (!value || signal.aborted) return;
            if (value instanceof Blob) {
                temporary = URL.createObjectURL(value);
                img.src = temporary;
            } else if (typeof value === 'string' && (
                ['http:', 'https:', 'blob:'].includes(new URL(value, img.ownerDocument.baseURI).protocol)
                || /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(value)
            )) {
                img.src = value;
            }
        } catch (error) {
            if (!signal.aborted) host.onError?.(error);
        }
    }
    load();
    return () => {
        controller.abort();
        if (temporary) URL.revokeObjectURL(temporary);
    };
}

export function bindLinks(root, host = {}) {
    const link = e => e.target.closest?.('a[href]');
    return addClickHandler(root, e => {
        const href = link(e).getAttribute('href');
        try {
            if (['http:', 'https:', 'mailto:'].includes(new URL(href, root.ownerDocument.baseURI).protocol)) {
                host.openLink?.(href);
            }
        } catch (error) {
            host.onError?.(error);
        }
    }, { shouldHandle: e => Boolean(link(e)), preventDefault: true });
}
