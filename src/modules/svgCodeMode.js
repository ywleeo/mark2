import { openSourceDocument, saveSourceBeforePreview } from './sourceDocument.js';
import { isSvgFilePath } from '../utils/fileTypeUtils.js';

export function createSvgCodeMode({
    view,
}) {
    if (!view || typeof view.activate !== 'function') {
        throw new Error('createSvgCodeMode needs view protocol');
    }

    async function toggle({
        currentFile,
        activeViewMode,
        imageViewer,
        codeEditor,
        fileService,
        documentRegistry,
        isCurrent = () => true,
        saveCurrentFile,
    }) {
        if (!currentFile || !imageViewer || !codeEditor || !fileService) {
            return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
        }
        if (!isSvgFilePath(currentFile)) {
            return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
        }

        // From image view to code view
        if (activeViewMode === 'image') {
            return openSourceDocument({
                currentFile, codeEditor, documentRegistry, fileService, isCurrent, view,
                language: 'xml',
            });
        }

        if (activeViewMode === 'code') {
            if (!await saveSourceBeforePreview({ currentFile, codeEditor, saveCurrentFile, isCurrent })) {
                return { changed: false, nextViewMode: 'code', hasUnsavedChanges: true };
            }
            view.activate('image');
            
            // Reload the image to show updates
            await imageViewer.loadImage(currentFile);
            
            return {
                changed: true,
                nextViewMode: 'image',
                hasUnsavedChanges: false,
            };
        }

        return { changed: false, nextViewMode: activeViewMode, hasUnsavedChanges: false };
    }

    return { toggle };
}
