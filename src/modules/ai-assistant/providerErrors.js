/** 对话和模型列表共用。仅返回本地定义的分类，不传递服务商的错误正文。 */
export function classifyProviderAccess(status, details = '') {
    if (status === 401 || /invalid[_ ]api[_ ]key|incorrect api key|authentication_error|unauthorized/i.test(details)) {
        return 'AI_PROVIDER_CREDENTIALS';
    }
    if (status === 402 || /creditserror|insufficient[_ ](?:balance|funds|credits|quota)/i.test(details)) {
        return 'AI_PROVIDER_BALANCE';
    }
    if (status === 429 || /rate[_ ]limit/i.test(details)) return 'AI_PROVIDER_LIMIT';
    if (/model_not_found|model.{0,40}not found|unknown model|model.{0,30}does not exist/i.test(details)) {
        return 'AI_MODEL_UNAVAILABLE';
    }
    if (status === 403 || /permission_denied|access_denied/i.test(details)) return 'AI_PROVIDER_FORBIDDEN';
    return null;
}

export const providerErrorKeys = {
    AI_PROVIDER_CREDENTIALS: 'aiFileTask.error.providerCredentials',
    AI_PROVIDER_FORBIDDEN: 'aiFileTask.error.providerForbidden',
    AI_PROVIDER_BALANCE: 'ai.error.insufficientBalance',
    AI_PROVIDER_LIMIT: 'aiFileTask.error.providerLimit',
    AI_MODEL_UNAVAILABLE: 'ai.error.modelUnavailable',
};

/** 只允许 HTTP 错误状态码进入 UI 和诊断日志。 */
export function isHttpErrorStatus(status) {
    return Number.isInteger(status) && status >= 400 && status <= 599;
}

export function withHttpStatus(message, status) {
    return isHttpErrorStatus(status) ? message + ' (HTTP ' + status + ')' : message;
}
