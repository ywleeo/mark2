/** 外部文件修改冲突的稳定错误码。 */
export const EXTERNAL_MODIFICATION_CONFLICT = 'EXTERNAL_MODIFICATION_CONFLICT';

// 仅核对已知的文件变动通知。恢复草稿、覆盖失败等标记不能靠一次读盘解除。
const diskNotifications = new Set(['file-watcher', 'navigation', 'window-focus', 'queued-refresh', 'secondary-refresh']);

/** 读盘前固定基线，避免将旧读取结果与读取期间刚保存的新版本比较。 */
export async function compareSavedFile(fileService, path, model) {
    const original = model.getOriginalContent();
    const revision = model.getPersistedRevision?.();
    let content;
    try {
        content = await fileService.readText(path, { requestAuthorization: false });
    } catch {
        content = null;
    }
    if (model.uri !== path || model.getSaveState() === 'saving'
        || model.getPersistedRevision?.() !== revision || model.getOriginalContent() !== original) {
        return 'stale';
    }
    if (typeof content !== 'string') return 'unreadable';
    return content === original ? 'same' : 'different';
}

/** 只有同一个文稿、同一条通知、同一份磁盘基线都未变时，才可解除误报。 */
export async function recheckDiskConflict(sessions, fileService, path, model, isCurrent) {
    if (!model || !fileService?.readText) return 'unverified';
    let conflict = sessions.getExternalConflict?.(path);
    while (diskNotifications.has(conflict?.source)) {
        const result = await compareSavedFile(fileService, path, model);
        if (!isCurrent()) return 'stale';
        const latest = sessions.getExternalConflict(path);
        if (latest !== conflict || (result === 'stale' && model.uri === path && model.getSaveState() !== 'saving')) {
            conflict = latest;
            continue;
        }
        if (result === 'same') sessions.clearExternalConflict(path);
        return result;
    }
    return 'unverified';
}

/**
 * 创建可被保存链识别的外部修改冲突错误。
 * @param {string} filePath - 冲突文件路径
 * @returns {Error & {code:string,filePath:string}}
 */
export function createExternalModificationConflict(filePath) {
    const error = new Error('文件已在外部修改，自动保存已暂停');
    error.code = EXTERNAL_MODIFICATION_CONFLICT;
    error.filePath = filePath || '';
    return error;
}

/**
 * 判断错误是否属于外部修改冲突。
 * @param {unknown} error - 待判断错误
 * @returns {boolean}
 */
export function isExternalModificationConflict(error) {
    return Boolean(error && typeof error === 'object' && error.code === EXTERNAL_MODIFICATION_CONFLICT);
}
