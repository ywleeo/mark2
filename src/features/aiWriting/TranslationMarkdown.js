/** 以可移植的 Markdown/HTML 保存译文样式，正文仍由 Markdown 管线解析。 */

export const TRANSLATION_BLOCK_CLASS = 'mark2-translation';
export const TRANSLATION_BLOCK_OPEN = `<div class="${TRANSLATION_BLOCK_CLASS}">`;
export const TRANSLATION_BLOCK_CLOSE = '</div><!-- /mark2-translation -->';

/** 识别 Mark2 写入的边界，普通 div 和引用继续走既有规则。 */
export function addTranslationMarkdownRule(md) {
    md.block.ruler.before('html_block', 'mark2_translation', (state, startLine, endLine, silent) => {
        if (state.sCount[startLine] - state.blkIndent >= 4
            || translationLine(state, startLine) !== TRANSLATION_BLOCK_OPEN) return false;
        let closeLine = startLine + 1;
        while (closeLine < endLine && translationLine(state, closeLine) !== TRANSLATION_BLOCK_CLOSE) {
            if (!state.isEmpty(closeLine) && state.sCount[closeLine] < state.blkIndent) return false;
            closeLine += 1;
        }
        if (closeLine >= endLine || state.sCount[closeLine] !== state.sCount[startLine]) return false;
        if (silent) return true;

        const opening = state.push('mark2_translation_open', 'div', 1);
        opening.map = [startLine, closeLine + 1];
        state.md.block.tokenize(state, startLine + 1, closeLine);
        state.push('mark2_translation_close', 'div', -1);
        state.line = closeLine + 1;
        return true;
    }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
}

/** 取得当前块中的 Markdown 行，去掉列表或引用的外层缩进。 */
function translationLine(state, line) {
    return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim();
}
