/**
 * 选区与批量翻译核心，复用同一目标语言和上下文规则。
 * UI 与文档插入策略由 Markdown Toolbar 负责，本模块只返回可插入的译文。
 */
import { aiService } from '../ai-assistant/aiService.js';
import { aiProxyJsonRequest } from '../../api/aiProxy.js';
import { t } from '../../i18n/index.js';
import { parseNonStreamingResponse } from '../ai-assistant/services/nonStreamingResponseParser.js';
import { getLowEffortChatCompatibility } from '../ai-assistant/providerCompatibility.js';
import { TRANSLATION_BATCH_SYSTEM_PROMPT, TRANSLATION_SYSTEM_PROMPT } from './translationPolicy.js';
import { getTranslationLanguage } from './translationLanguages.js';
import { parseTranslationBatch, TranslationBatchSizeError } from './translationBatch.js';

/** 清理模型偶尔附加的代码围栏或“译文”前缀。 */
function sanitizeTranslation(raw) {
    let value = String(raw || '').trim();
    const fence = value.match(/^```(?:markdown|md|text)?\s*([\s\S]*?)\s*```$/i);
    if (fence) value = fence[1].trim();
    return value
        .replace(/^(?:译文|翻译(?:结果)?|translation)\s*[:：]\s*/i, '')
        .trim();
}

/** 复用翻译场景的模型、授权和响应解析，可由批量调用识别容量错误。 */
async function requestTranslation(systemPrompt, input, { batch = false } = {}) {
    const provider = aiService.getProviderForScene('translation');
    const model = aiService.getModelForScene('translation');
    if (!provider?.apiKey || !model) {
        throw new Error(t('translator.error.noConfig'));
    }

    const res = await aiProxyJsonRequest({
        method: 'POST',
        url: `${provider.baseUrl}/chat/completions`,
        apiKey: provider.apiKey,
        body: {
            model,
            temperature: 0.1,
            ...getLowEffortChatCompatibility(provider, model, { json: batch }),
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: input },
            ],
        },
    });

    if (res.status < 200 || res.status >= 300) {
        const errData = (() => { try { return JSON.parse(res.body || '{}'); } catch { return {}; } })();
        const message = errData.error?.message || t('translator.error.apiFailed', { status: res.status });
        const capacityError = res.status === 413 || (res.status === 400
            && /context_length_exceeded|maximum context length|context (?:window|length)|too many (?:input )?tokens/i
                .test(`${errData.error?.code ?? ''} ${message}`));
        if (batch && capacityError) throw new TranslationBatchSizeError(message);
        throw new Error(message);
    }

    const parsed = parseNonStreamingResponse(res.body);
    if (parsed.refusal || parsed.finishReason === 'content_filter') throw new Error(t('translator.error.unknown'));
    if (parsed.finishReason === 'length') {
        const message = t('translator.error.incomplete');
        if (batch) throw new TranslationBatchSizeError(message);
        throw new Error(message);
    }
    return parsed;
}

/** 翻译一段选区或分批后剩下的单段文本。 */
export async function translate(text, context = {}, targetLanguage = null) {
    const input = (text ?? '').trim();
    if (!input) throw new Error(t('translator.error.empty'));
    const language = getTranslationLanguage(targetLanguage);
    const parsed = await requestTranslation(TRANSLATION_SYSTEM_PROMPT, JSON.stringify({
        targetLanguage: language?.promptName, target: input, context,
    }));
    const translation = sanitizeTranslation(parsed.content);
    if (!translation) {
        throw new Error(t('translator.error.noContent'));
    }
    return translation;
}

/** 一次请求多个段落，验证且恢复原文顺序后才交给文档写入。 */
export async function translateBatch(paragraphs, context = {}, targetLanguage = null) {
    if (paragraphs.length === 1) return [await translate(paragraphs[0], context, targetLanguage)];
    const language = getTranslationLanguage(targetLanguage);
    const input = JSON.stringify({
        targetLanguage: language?.promptName, paragraphs: paragraphs.map((text, index) => ({ id: index + 1, text })), context,
    });
    const { content } = await requestTranslation(TRANSLATION_BATCH_SYSTEM_PROMPT, input, { batch: true });
    try {
        return parseTranslationBatch(content, paragraphs.length);
    } catch {
        throw new TranslationBatchSizeError(t('translator.error.incomplete'));
    }
}
