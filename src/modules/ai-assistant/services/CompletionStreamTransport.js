/** 流式完成传输，负责合并响应和释放请求资源。 */
import { startAiProxyStream, cancelAiProxyStream } from '../../../api/aiProxy.js';
import { CompletionStream } from './CompletionStream.js';

/** 为中断提供稳定的错误码，调用方负责显示文案。 */
function interruption(code) {
    return Object.assign(new Error(code), { code });
}

/**
 * 接收整次生成；没有前端总时限，用户取消可在流中或等待首包时中断。
 * 后端请求和监听启动发生竞态时，结束后也确保取消请求并释放所有监听。
 */
export function requestCompletionStream({ url, apiKey, body, idleTimeoutMs, isActive, signal, onActivity }, {
    startStream = startAiProxyStream,
    cancelStream = cancelAiProxyStream,
    checkIntervalMs = 250,
} = {}) {
    const requestId = `completion-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    const parser = new CompletionStream();
    /** 调用者可以追加自己的任务存活检查。 */
    const isInactive = () => Boolean(isActive && !isActive());
    return new Promise((resolve, reject) => {
        let settled = false;
        let cleanup = null;
        let checkTimer = null;
        /** 所有终止路径共享清理，防止晚到的启动结果残留事件监听。 */
        const finish = (error, response) => {
            if (settled) return;
            settled = true;
            clearInterval(checkTimer);
            signal?.removeEventListener('abort', onAbort);
            cleanup?.();
            void Promise.resolve().then(() => cancelStream(requestId)).catch(() => {});
            if (error) reject(error);
            else resolve(response);
        };
        /** Stop 直接中断网络，不等待下一次数据或状态轮询。 */
        const onAbort = () => finish(interruption('AI_TASK_CANCELLED'));
        /** 仅在仍属于本轮任务时回传完整结果，工具参数不以半包形式执行。 */
        const complete = () => {
            if (settled) return;
            if (isInactive()) return onAbort();
            try { finish(null, { status: 200, ...parser.finish() }); } catch (error) { finish(error); }
        };
        if (isActive) checkTimer = setInterval(() => { if (isInactive()) onAbort(); }, checkIntervalMs);
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted || isInactive()) { onAbort(); return; }
        Promise.resolve().then(() => settled ? null : startStream({
            requestId, url, apiKey, body: { ...body, stream: true },
            timeoutMs: idleTimeoutMs, idleTimeoutMs, signal,
            onChunk: chunk => {
                if (settled) return;
                if (isInactive()) return onAbort();
                try {
                    const previousActivity = parser.activityCount;
                    parser.push(chunk);
                    if (parser.activityCount !== previousActivity) onActivity?.();
                    if (parser.done) complete();
                } catch (error) {
                    if (apiKey) error.message = error.message.split(apiKey).join('•••');
                    finish(error);
                }
            },
            onEnd: complete,
            onError: message => {
                if (isInactive()) return onAbort();
                if (String(message).includes('AI_IDLE_TIMEOUT')) finish(interruption('AI_IDLE_TIMEOUT'));
                else if (String(message).includes('AI_RESPONSE_INCOMPLETE')) finish(interruption('AI_RESPONSE_INCOMPLETE'));
                else finish(new Error(apiKey ? String(message).split(apiKey).join('•••') : String(message)));
            },
        })).then(unlisten => {
            cleanup = unlisten;
            if (settled) {
                cleanup?.();
                void Promise.resolve().then(() => cancelStream(requestId)).catch(() => {});
            }
        }).catch(error => finish(error));
    });
}
