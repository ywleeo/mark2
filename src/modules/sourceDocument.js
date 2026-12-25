/** 预览转源码时优先复用未保存的文本。表格预览会丢失 CSV 引号，不能反向生成原文。 */
export async function openSourceDocument({
    currentFile, language, view, codeEditor, documentRegistry, fileService, isCurrent,
}) {
    let model = documentRegistry.getDocument(currentFile);
    if (!model?.dirty) {
        const content = await fileService.readText(currentFile);
        if (!isCurrent()) return { changed: false };
        model = documentRegistry.registerInMemoryDocument(currentFile, { viewMode: 'code', content });
        if (!model.dirty && model.getContent() !== content) model.reloadFromDisk(content);
    }
    if (!isCurrent()) return { changed: false };
    view.activate('code');
    const loaded = await codeEditor.attachDocument(model, { tabId: currentFile, language });
    if (!loaded || !isCurrent()) return { changed: false };
    return { changed: true, nextViewMode: 'code', hasUnsavedChanges: model.dirty };
}

/** 只有当前源码已保存且未产生后续编辑时才允许返回磁盘预览。 */
export async function saveSourceBeforePreview({ currentFile, codeEditor, saveCurrentFile, isCurrent }) {
    if (codeEditor.currentFile !== currentFile || codeEditor.isLoading?.()) return false;
    codeEditor.saveViewStateForTab?.(currentFile);
    if (codeEditor.hasUnsavedChanges() && !await saveCurrentFile()) return false;
    return isCurrent() && codeEditor.currentFile === currentFile && !codeEditor.hasUnsavedChanges();
}
