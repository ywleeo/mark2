/** 全文翻译协议与分批预算。预算使用 UTF-8 字节，兼顾各语言和未知模型的上下文容量。 */

const MAX_BATCH_PARAGRAPHS = 24;
const MAX_BATCH_BYTES = 12 * 1024;
const encoder = new TextEncoder();

/** 从当前位置取连续段落。单段超过预算时独立请求，保留完整段落。 */
export function takeTranslationBatch(targets, start, paragraphLimit = MAX_BATCH_PARAGRAPHS) {
    const batch = [];
    let bytes = 0;
    const end = Math.min(targets.length, start + paragraphLimit);
    for (let index = start; index < end; index += 1) {
        const target = targets[index];
        const size = encoder.encode(JSON.stringify(target.markdown)).length + 24;
        if (batch.length && bytes + size > MAX_BATCH_BYTES) break;
        batch.push(target);
        bytes += size;
    }
    return batch;
}

/** 只有容量或模型输出格式错误适合拆小重试。 */
export class TranslationBatchSizeError extends Error {}

/** 要求编号一一对应，按原文顺序返回译文。任何缺漏都让整批重试。 */
export function parseTranslationBatch(content, count) {
    const source = content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
    const { translations } = JSON.parse(source) ?? {};
    if (!Array.isArray(translations) || translations.length !== count) throw new TypeError('Invalid translation count');
    const ordered = new Array(count);
    for (const item of translations) {
        const id = item?.id;
        const text = typeof item?.text === 'string' ? item.text.trim() : '';
        if (!Number.isInteger(id) || id < 1 || id > count || ordered[id - 1] || !text) {
            throw new TypeError('Invalid or duplicate translation entry');
        }
        ordered[id - 1] = text;
    }
    return ordered;
}
