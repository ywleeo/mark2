const measure = (str) => Array.from(str).reduce((s, c) => s + (c.charCodeAt(0) > 255 ? 1 : 0.54), 0);

// A block is a plain summary, not HTML. Reading order and the original document
// stay untouched. Do not infer a cover from an arbitrary heading in the body.
export function planArticle(blocks, { illustrated = false, demotedIndex } = {}) {
    if (blocks.length < 2) return null;
    const first = blocks[0];
    const index =
        first.kind === 'paragraph' && first.links && first.text.length <= 80 &&
        (blocks[1].level || demotedIndex === 1) ? 1 : 0;
    const title = blocks[index];
    const name = title.text;
    const demoted = demotedIndex === index && title.kind === 'paragraph';
    const implicit =
        !demoted && title.kind === 'paragraph' && name.length <= 24 && !/[。；，、,;！!：:]/.test(name) && !title.rich;
    if ((!title.level && !implicit && !demoted) || !name || name.length > 180 || title.images) return null;
    if (illustrated && demoted) return null;
    const r = {
        name,
        items: 0,
        tables: 0,
        fences: 0,
        equations: 0,
        heads: 0,
        paragraphs: 0,
    };
    let chars = 0, amount = 0;
    for (const block of blocks) {
        if (block === title) continue;
        amount += block.amount;
        if (block.level) r.heads++;
        // Text density must not change when a paragraph is styled as a heading.
        if ((block.kind === 'paragraph' || (!illustrated && block.level)) && !block.images && block.text) {
            r.paragraphs++;
            chars += block.text.length;
        }
        r.fences += block.fences;
        r.tables += block.tables;
        r.equations += block.equations;
        r.items += block.items;
    }
    // Keep utility files, unfinished headings and short notes compact.
    if (amount < 65 || !r.paragraphs || (chars < 30 && r.items > 0)) return null;
    const weight = 2 * (r.fences + r.tables + r.equations) + (illustrated ? r.heads * 0.76 : 0) + r.items * 0.42;
    const density = weight / (3 + r.paragraphs + weight);
    const next = blocks[index + 1];
    const quote = next?.kind === 'blockquote' && next.simple;
    const lead = Boolean(
        next &&
        (quote || next.kind === 'paragraph') &&
        next.text &&
        !next.rich &&
        measure(next.text) <= (quote ? 72 : 61),
    );
    const intro = index + 1 + Number(lead);
    const opening = blocks[intro];
    const drop =
        chars / Math.max(1, r.paragraphs) > 65 &&
        density < 0.26 &&
        opening?.kind === 'paragraph' &&
        !opening.rich &&
        /^\p{L}/u.test(opening.text);
    return {
        name, implicit, demoted, index, lead, quote, drop, intro,
        count: amount + title.amount,
        metrics: r,
        density,
        size: +(18.8 - 1.7 * density).toFixed(1),
        leading: +(1.99 - density * 0.21).toFixed(2),
        measure: Math.round(34 + 6 * density),
        titleSize: +Math.min(6.24, Math.max(2.96, 43 / Math.max(1, measure(name)))).toFixed(2),
    };
}
