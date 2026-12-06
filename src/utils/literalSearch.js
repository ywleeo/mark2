/** 为文内和跨文档搜索创建字面匹配表达式，保留原文的 UTF-16 偏移。 */
export function createLiteralSearchPattern(term, caseSensitive = false) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(escaped, caseSensitive ? 'g' : 'gi');
}
