import { getAppServices } from '../../services/appServices.js';
import { normalizeFsPath } from '../../utils/pathUtils.js';
import { isAutoSaveEnabled } from '../../utils/editorSettings.js';
import { isFileAccessPermissionError } from '../../utils/fileAccessErrors.js';
import {
    createExternalModificationConflict,
    isExternalModificationConflict,
    recheckDiskConflict,
} from '../../core/documents/DocumentConflict.js';
import { DEFAULT_AUTO_SAVE_DELAY, MIN_AUTO_SAVE_DELAY } from './constants.js';

/**
 * 管理编辑器的自动保存和手动保存逻辑。
 *
 * 依赖注入（全部通过 getter 函数，避免状态快照）：
 *   getMarkdown()           — 获取当前序列化后的 Markdown 字符串
 *   getCurrentFile()        — 获取当前文件路径
 *   getDocument()           — 获取当前 DocumentModel
 *   getCurrentSessionId()   — 获取当前会话 ID
 *   isSessionActive(id)     — 判断某会话是否仍然有效
 *   isLoadingFile()         — 是否正在加载文件（加载期间推迟自动保存）
 *   isContentChanged()      — 内容是否已变更
 *   setContentChanged(v)    — 更新 contentChanged 标记
 *   getOriginalMarkdown()   — 获取上次保存的原始 Markdown
 *   setOriginalMarkdown(v)  — 更新原始 Markdown
 *   documentSessions        — 文档会话对象（可选）
 *   callbacks               — { onContentChange, onAutoSaveSuccess, onAutoSaveError }
 *   autoSaveDelayMs         — 自动保存延迟（毫秒）
 */
export class SaveManager {
    constructor({
        getMarkdown,
        getCurrentFile,
        getDocument = null,
        getCurrentSessionId,
        isSessionActive,
        isLoadingFile,
        isContentChanged,
        setContentChanged,
        getOriginalMarkdown,
        setOriginalMarkdown,
        documentSessions = null,
        callbacks = {},
        autoSaveDelayMs = DEFAULT_AUTO_SAVE_DELAY,
    }) {
        this.getMarkdown = getMarkdown;
        this.getCurrentFile = getCurrentFile;
        this.getDocument = getDocument;
        this.getCurrentSessionId = getCurrentSessionId;
        this.isSessionActive = isSessionActive;
        this.isLoadingFile = isLoadingFile;
        this.isContentChanged = isContentChanged;
        this.setContentChanged = setContentChanged;
        this.getOriginalMarkdown = getOriginalMarkdown;
        this.setOriginalMarkdown = setOriginalMarkdown;
        this.documentSessions = documentSessions;
        this.callbacks = callbacks;
        this.autoSaveDelayMs = Number.isFinite(autoSaveDelayMs)
            ? Math.max(MIN_AUTO_SAVE_DELAY, autoSaveDelayMs)
            : DEFAULT_AUTO_SAVE_DELAY;

        this.autoSaveTimer = null;
        this.autoSavePlannedSessionId = null;
        this.isSaving = false;
        this.activeSavePromise = null;
        this.lastSaveError = null;
        this.lastPermissionFailurePath = null;
    }

    clearAutoSaveTimer() {
        if (this.autoSaveTimer) {
            clearTimeout(this.autoSaveTimer);
            this.autoSaveTimer = null;
        }
        this.autoSavePlannedSessionId = null;
    }

    scheduleAutoSave() {
        if (!this.autoSaveDelayMs || this.autoSaveDelayMs < 0) return;
        // 设置里关掉了自动保存：取消已排队的，并不再续期
        if (!isAutoSaveEnabled()) {
            this.clearAutoSaveTimer();
            return;
        }
        this.clearAutoSaveTimer();
        const plannedSessionId = this.getCurrentSessionId();
        this.autoSavePlannedSessionId = plannedSessionId;
        this.autoSaveTimer = setTimeout(() => {
            this.autoSaveTimer = null;
            const sessionId = this.autoSavePlannedSessionId ?? plannedSessionId;
            this.autoSavePlannedSessionId = null;
            void this.handleAutoSaveTrigger(sessionId);
        }, this.autoSaveDelayMs);
    }

    /** 授权被取消后等待用户主动保存，避免定时器重复弹出权限面板。 */
    async handleAutoSaveTrigger(targetSessionId = null) {
        // 计时器到点才进来，再确认一次开关状态（用户可能在等待期内关掉了自动保存）
        if (!isAutoSaveEnabled()) return;
        const sessionId = typeof targetSessionId === 'number'
            ? targetSessionId
            : this.getCurrentSessionId();
        if (sessionId && !this.isSessionActive(sessionId)) return;
        if (sessionId && sessionId !== this.getCurrentSessionId()) return;
        if (this.isLoadingFile()) {
            this.scheduleAutoSave();
            return;
        }
        if (!this.isContentChanged() || !this.getCurrentFile()) return;
        if (this.lastPermissionFailurePath === this.getCurrentFile()) return;
        if (this.isSaving) {
            this.scheduleAutoSave();
            return;
        }
        const result = await this.save({ reason: 'auto', sessionId });
        if (!result
            && this.isContentChanged()
            && !isFileAccessPermissionError(this.lastSaveError)
            && !isExternalModificationConflict(this.lastSaveError)) {
            this.scheduleAutoSave();
        }
    }

    async save(options = {}) {
        const { force = false, reason = 'manual', sessionId: explicitSessionId = null } = options;
        const targetSessionId = explicitSessionId ?? this.getCurrentSessionId() ?? null;
        const targetFile = this.getCurrentFile();
        const documentCandidate = this.getDocument?.() || null;
        const targetDocument = documentCandidate?.uri === targetFile ? documentCandidate : null;

        if (!targetFile || this.isLoadingFile() || (documentCandidate && !targetDocument)) return false;

        // untitled 文件不自动保存
        if (targetFile.startsWith('untitled://')) {
            if (reason === 'auto') return true;
            return false;
        }

        if (targetSessionId && !this.isSessionActive(targetSessionId)) return false;

        if (targetDocument && this.documentSessions?.hasExternalConflict?.(targetFile)) {
            const current = () => this.getCurrentFile() === targetFile && this.getDocument() === targetDocument
                && (!targetSessionId || this.isSessionActive(targetSessionId)) && !this.isLoadingFile();
            await recheckDiskConflict(this.documentSessions, getAppServices().file, targetFile, targetDocument, current);
            if (!current()) return false;
        }
        if (this.documentSessions?.hasExternalConflict?.(targetFile)) {
            this.lastSaveError = createExternalModificationConflict(targetFile);
            if (reason === 'auto') {
                Promise.resolve(this.callbacks.onAutoSaveError?.(this.lastSaveError, targetFile)).catch(error => {
                    console.warn('[SaveManager] 自动保存错误回调失败', error);
                });
            }
            return false;
        }

        let pendingMarkdown = null;
        if (this.isContentChanged()) {
            pendingMarkdown = this.getMarkdown();
            if (!force && pendingMarkdown === this.getOriginalMarkdown()) {
                this.setContentChanged(false);
                this.callbacks.onContentChange?.();
                if (reason === 'auto') {
                    Promise.resolve(this.callbacks.onAutoSaveSuccess?.({ skipped: true })).catch(error => {
                        console.warn('[SaveManager] 自动保存回调失败', error);
                    });
                }
                return true;
            }
        }

        if (!force && !this.isContentChanged()) {
            if (reason === 'auto') {
                Promise.resolve(this.callbacks.onAutoSaveSuccess?.({ skipped: true })).catch(error => {
                    console.warn('[SaveManager] 自动保存回调失败', error);
                });
            }
            return true;
        }

        if (this.isSaving) {
            return this.activeSavePromise ?? false;
        }
        if (targetDocument?.getSaveState?.() === 'saving') return false;

        this.clearAutoSaveTimer();
        this.isSaving = true;
        this.lastSaveError = null;
        if (this.lastPermissionFailurePath === targetFile) this.lastPermissionFailurePath = null;

        const localWriteKey = normalizeFsPath(targetFile) || targetFile;
        let saveToken = null;
        const savePromise = (async () => {
            try {
                const markdown = pendingMarkdown ?? this.getMarkdown();
                saveToken = targetDocument?.beginSave?.(markdown) || null;
                const services = getAppServices();
                if (localWriteKey && this.documentSessions?.markLocalWrite) {
                    this.documentSessions.markLocalWrite(localWriteKey);
                }
                await services.file.writeText(targetFile, markdown);
                this.documentSessions?.markLocalWrite?.(localWriteKey);
                if (targetFile === this.getCurrentFile() && documentCandidate === (this.getDocument?.() || null)
                    && (!targetSessionId || targetSessionId === this.getCurrentSessionId())) {
                    const pendingChanges = saveToken
                        ? targetDocument.commitSave(saveToken)
                        : this.getMarkdown() !== markdown;
                    this.setOriginalMarkdown(markdown);
                    this.setContentChanged(pendingChanges);
                    this.callbacks.onContentChange?.();
                    if (pendingChanges && reason === 'auto') {
                        this.scheduleAutoSave();
                    }
                } else if (saveToken) {
                    targetDocument.commitSave(saveToken);
                }
                return true;
            } catch (error) {
                targetDocument?.failSave?.(saveToken, error);
                if (localWriteKey && this.documentSessions?.clearLocalWriteSuppression) {
                    this.documentSessions.clearLocalWriteSuppression(localWriteKey);
                }
                this.lastSaveError = error;
                if (isFileAccessPermissionError(error)) this.lastPermissionFailurePath = targetFile;
                console.error('保存失败:', error);
                return false;
            } finally {
                this.isSaving = false;
                this.activeSavePromise = null;
            }
        })();

        this.activeSavePromise = savePromise;
        const result = await savePromise;

        if (reason === 'auto') {
            if (result) {
                Promise.resolve(
                    this.callbacks.onAutoSaveSuccess?.({
                        skipped: false,
                        filePath: targetFile,
                        pendingChanges: this.isContentChanged(),
                    })
                ).catch(error => {
                    console.warn('[SaveManager] 自动保存回调失败', error);
                });
            } else {
                Promise.resolve(this.callbacks.onAutoSaveError?.(this.lastSaveError, targetFile)).catch(error => {
                    console.warn('[SaveManager] 自动保存错误回调失败', error);
                });
            }
        }

        return result;
    }

    destroy() {
        this.clearAutoSaveTimer();
    }
}
