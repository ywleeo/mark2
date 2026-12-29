import { t } from '../i18n/index.js';

// 沿用对话请求实际选择的模型（包括补全模型回退），不能用其他服务商的密钥代替。
export function isChatConfigured(service) {
    return Boolean(service.getModelForScene('documentTask')?.trim()
        && service.getApiKeyForScene('documentTask')?.trim());
}

/** 各入口共用一个原生配置提示。确认只导航到设置，不自动重试发送或分享。 */
export function createSetupPrompt({ confirm, openSettingsDialog }) {
    let pending;
    return function promptSetup(tab, { invalid = false } = {}) {
        if (pending) return pending;
        const ai = tab === 'ai';
        const title = ai ? 'setup.aiTitle' : invalid ? 'share.apiKeyInvalid' : 'share.apiKeyMissing';
        const hint = ai ? 'setup.aiHint' : invalid ? 'share.apiKeyInvalidHint' : 'setup.gistHint';
        pending = confirm(t(hint), {
            title: t(title),
            kind: 'info',
            okLabel: t(ai ? 'setup.aiAction' : 'setup.gistAction'),
            cancelLabel: t('common.cancel'),
        }).then(accepted => {
            if (accepted) return openSettingsDialog(tab);
        }).finally(() => { pending = null; });
        return pending;
    };
}
