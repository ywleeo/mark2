/** Resolves the document displayed in the active pane before preparing visual AI input. */
import { invoke } from '@tauri-apps/api/core';
import { isMac, isWindows } from '../../utils/platform.js';
import { createDocumentTaskInterruption } from './DocumentTaskRecovery.js';
import { readPdfTaskSource } from './PdfTaskSource.js';

export const canCaptureHtmlPreview = isMac || isWindows;

/** Takes a crop in viewport coordinates and discards it if the active preview changed. */
async function captureHtmlPreview(frame, stillActive, signal) {
    const { left, top, right, bottom } = frame.getBoundingClientRect();
    const x = Math.max(0, left);
    const y = Math.max(0, top);
    const width = Math.min(document.documentElement.clientWidth, right) - x;
    const height = Math.min(document.documentElement.clientHeight, bottom) - y;
    if (width < 1 || height < 1) throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
    signal?.throwIfAborted();
    let navigated = false;
    const invalidate = () => { navigated = true; };
    frame.addEventListener('load', invalidate);
    let imageUrl;
    try {
        imageUrl = await invoke('capture_document_preview', { rect: { x, y, width, height } });
    } finally {
        frame.removeEventListener('load', invalidate);
    }
    signal?.throwIfAborted();
    const bounds = frame.getBoundingClientRect();
    const moved = Math.max(Math.abs(bounds.left - left), Math.abs(bounds.top - top),
        Math.abs(bounds.right - right), Math.abs(bounds.bottom - bottom)) > 1;
    if (navigated || moved || !stillActive() || !frame.isConnected
        || !imageUrl?.startsWith('data:image/jpeg;base64,')) {
        throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
    }
    return {
        readOnly: true,
        fileContent: 'Visible region of the current HTML preview. Content outside the viewport is not included.',
        visualInputs: [{ label: 'Visible HTML preview', imageUrl }],
    };
}

/** Connects PDF.js and native HTML snapshots to the AI sidebar with active-pane validation. */
export function createPreviewTaskSource({ getActivePaneContext, getEmbedPane }) {
    return async (filePath, { view, mode, firstPages, visual, signal }) => {
        const pane = getActivePaneContext();
        const stillActive = () => {
            const current = getActivePaneContext();
            return current.documentPath === filePath && current.paneId === pane.paneId && current.viewMode === view;
        };
        if (!stillActive()) throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
        try {
            if (view === 'pdf') {
                const viewer = pane.editorRegistry.getPdfViewer();
                const pdf = viewer?.pdfDocument;
                if (!pdf || viewer.currentFile !== filePath) throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
                const source = await readPdfTaskSource(pdf, {
                    currentPage: firstPages ? null : viewer.getVisiblePageNumber(),
                    firstPages, visual, signal,
                });
                if (viewer.pdfDocument !== pdf) throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
                return source;
            }
            if (view === 'embed' && mode === 'visual' && canCaptureHtmlPreview) {
                const frame = getEmbedPane(pane)?.querySelector('.html-embed__frame');
                if (frame?.dataset.previewPath === filePath && frame.dataset.previewReady === 'true') {
                    return await captureHtmlPreview(frame, stillActive, signal);
                }
            }
        } catch (error) {
            if (error?.code?.startsWith?.('AI_') || signal?.aborted) throw error;
            console.warn('[AI Preview] Could not prepare preview:', error);
        }
        throw createDocumentTaskInterruption('AI_PREVIEW_UNAVAILABLE');
    };
}
