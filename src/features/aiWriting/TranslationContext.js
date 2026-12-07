/** 为全文翻译提供有限的原文语境和跨批次术语参考。 */

/** 从未插入译文的原文快照提取本批前后文、标题和最近的译法。 */
export function buildDocumentTranslationContext(targets, start, count, recentTranslations) {
    const title = targets.find(target => target.heading)?.markdown;
    let section;
    for (let index = start - 1; index >= 0; index -= 1) {
        if (targets[index].heading) {
            section = targets[index].markdown;
            break;
        }
    }
    const outline = [...new Set([title, section].filter(Boolean))].join('\n');
    const before = targets.slice(Math.max(0, start - 3), start).map(target => target.markdown).join('\n\n');
    const end = start + count;
    const after = targets.slice(end, end + 2).map(target => target.markdown).join('\n\n');

    return {
        outline: outline.slice(0, 800),
        before: before.slice(-1800),
        after: after.slice(0, 1200),
        referenceTranslations: recentTranslations.map((translation, index) => ({
            source: targets[start - recentTranslations.length + index].markdown.slice(0, 360),
            translation,
        })),
    };
}

/** 为下批保留最近两段译文的开头，限制重复请求的上下文体积。 */
export function rememberRecentTranslations(previous, batch) {
    return [...previous, ...batch.slice(-2)].slice(-2).map(text => text.slice(0, 460));
}
