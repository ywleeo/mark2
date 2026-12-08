/** Parses fenced translation blocks and recognizes the exact HTML syntax written by older Mark2 builds. */
import { getTranslationLanguage } from '../../modules/translator/translationLanguages.js';

export const TRANSLATION_BLOCK_CLASS = 'mark2-translation';
const LEGACY_OPEN = `<div class="${TRANSLATION_BLOCK_CLASS}">`;
const LEGACY_CLOSE = '</div><!-- /mark2-translation -->';
const OPEN_PATTERN = /^(:{3,})[ \t]+translation(?:[ \t]+([A-Za-z0-9-]+))?$/;

/** Returns the text of a line inside the current list or quote. */
function translationLine(state, line) {
    return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim();
}

/** Matches a closing fence at the same indentation, ignoring nested containers and code fences. */
function findCloseLine(state, startLine, endLine, openingFence, legacy) {
    const fences = [legacy ? LEGACY_CLOSE : openingFence];
    let codeFence = null;
    for (let line = startLine + 1; line < endLine; line += 1) {
        if (!state.isEmpty(line) && state.sCount[line] < state.blkIndent) return -1;
        const text = translationLine(state, line);
        const indentation = state.sCount[line] - state.sCount[startLine];
        const code = indentation >= 0 && indentation < 4 ? text.match(/^(`{3,}|~{3,})(.*)$/) : null;
        if (codeFence) {
            if (code && code[1][0] === codeFence[0] && code[1].length >= codeFence.length && !code[2].trim()) {
                codeFence = null;
            }
            continue;
        }
        if (code && (code[1][0] === '~' || !code[2].includes('`'))) {
            codeFence = code[1];
            continue;
        }
        if (indentation !== 0) continue;
        if (text === fences.at(-1)) {
            fences.pop();
            if (!fences.length) return line;
        } else if (text === LEGACY_OPEN) {
            fences.push(LEGACY_CLOSE);
        } else {
            const nested = text.match(OPEN_PATTERN);
            if (nested) fences.push(nested[1]);
        }
    }
    return -1;
}

/** Adds the block rule for rich editing, export, and Markdown rendering. */
export function addTranslationMarkdownRule(md) {
    md.block.ruler.before('html_block', 'mark2_translation', (state, startLine, endLine, silent) => {
        if (state.sCount[startLine] - state.blkIndent >= 4) return false;
        const text = translationLine(state, startLine);
        const legacy = text === LEGACY_OPEN;
        const opening = text.match(OPEN_PATTERN);
        if (!legacy && !opening) return false;
        const language = getTranslationLanguage(opening?.[2]);
        if (opening?.[2] && !language) return false;

        const closeLine = findCloseLine(state, startLine, endLine, opening?.[1], legacy);
        if (closeLine < 0) return false;
        if (silent) return true;

        const token = state.push('mark2_translation_open', 'div', 1);
        token.map = [startLine, closeLine + 1];
        token.meta = { targetLanguage: language?.code ?? null, legacy };
        token.attrSet('class', TRANSLATION_BLOCK_CLASS);
        if (language) token.attrSet('lang', language.code);
        state.md.block.tokenize(state, startLine + 1, closeLine);
        state.push('mark2_translation_close', 'div', -1);
        state.line = closeLine + 1;
        return true;
    }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
}

/** Chooses a fence that cannot collide with a bare colon line inside the translation. */
export function getTranslationBlockFence(node) {
    const lines = node.textBetween(0, node.content.size, '\n', '\n').split('\n');
    let length = 3;
    for (const line of lines) {
        const marker = line.trim().match(/^:{3,}$/);
        if (marker) length = Math.max(length, marker[0].length + 1);
    }
    return ':'.repeat(length);
}

/** Normalizes recognized legacy delimiters without reformatting body text, lists, or quotes. */
export function upgradeTranslationMarkdownSource(source, doc) {
    let lines;
    doc?.descendants(node => {
        if (node.type.name !== 'translationBlock' || !node.attrs.legacy) return;
        const [start, end] = String(node.attrs.sourcepos || '').split(':').map(Number);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end <= start) return;
        lines ??= source.split('\n');
        const opening = lines[start - 1];
        const closing = lines[end - 1];
        if (!opening?.trimEnd().endsWith(LEGACY_OPEN) || !closing?.trimEnd().endsWith(LEGACY_CLOSE)) return;
        const fence = getTranslationBlockFence(node);
        lines[start - 1] = opening.replace(LEGACY_OPEN, `${fence} translation`);
        lines[end - 1] = closing.replace(LEGACY_CLOSE, fence);
    });
    return lines?.join('\n') ?? source;
}
