/** Resolves editor state independently of whether the document has a pinned tab. */
export function getEditorViewStateKey(filePath, paneTabId = null) {
    if (typeof paneTabId === 'string' && paneTabId.length > 0) return paneTabId;
    return typeof filePath === 'string' && filePath.length > 0 ? filePath : null;
}
