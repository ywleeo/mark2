/** Collects only the requested PDF pages using the already loaded PDF.js document. */
import { createDocumentTaskInterruption } from './DocumentTaskRecovery.js';

export const MAX_VISUAL_PDF_PAGES = 10;
const IMAGE_LONG_EDGE = 1600;

/** Renders a page offscreen at a bounded resolution without changing the viewer's zoom or scroll. */
async function renderPageImage(page, signal) {
    const original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: IMAGE_LONG_EDGE / Math.max(original.width, original.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const render = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport });
    const cancel = () => render.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
        await render.promise;
        return canvas.toDataURL('image/jpeg', 0.87);
    } finally {
        signal?.removeEventListener('abort', cancel);
        canvas.width = 0;
        canvas.height = 0;
    }
}

/** Preserves page numbers, coverage, and page-to-image associations for the model. */
export async function readPdfTaskSource(pdf, {
    currentPage, firstPages = 0, visual = false, signal, renderImage = renderPageImage,
}) {
    const start = firstPages ? 1 : currentPage;
    const last = firstPages ? Math.min(pdf.numPages, firstPages) : start;
    if (!Number.isInteger(start) || start < 1 || last < start || last > pdf.numPages
        || (visual && last - start + 1 > MAX_VISUAL_PDF_PAGES)) {
        throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
    }

    const pages = [];
    for (let number = start; number <= last; number += 1) {
        signal?.throwIfAborted();
        const page = await pdf.getPage(number);
        const content = await page.getTextContent();
        signal?.throwIfAborted();
        const text = content.items
            .map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '')
            .join('').trim();
        const imageUrl = visual ? await renderImage(page, signal) : null;
        pages.push({ number, text, imageUrl });
    }
    signal?.throwIfAborted();
    if (!visual && !pages.some(page => page.text)) {
        throw createDocumentTaskInterruption('AI_PDF_NO_TEXT');
    }

    const coverage = `PDF page range: ${start}–${last} of ${pdf.numPages}. Only these pages have been read.`;
    return {
        readOnly: true,
        fileContent: [coverage, ...pages.map(({ number, text }) =>
            `## PDF page ${number}\n\n${text || '[No extractable text on this page.]'}`,
        )].join('\n\n'),
        visualInputs: visual ? pages.map(({ number, imageUrl }) => ({ label: `PDF page ${number}`, imageUrl })) : [],
    };
}
