/** 本地正文标题提取，不调用 AI；忽略元数据、注释、代码和 Markdown 排版标记。 */

/** 把行内 Markdown 转为适合侧栏显示的普通文本。 */
function plainText(value) {
    return value.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]*>/g, '')
        .replace(/\\([\\`*_{}\[\]()#+.!~>-])/g, '$1')
        .replace(/[*_`~]/g, '')
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
        .replace(/\s+/g, ' ').trim();
}

function manuscriptLines(content) {
    if (typeof content !== 'string') return [];
    const lines = content.slice(0, 24000).replace(/^\uFEFF/, '')
        .replace(/^---\s*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/, '')
        .replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/);
    let fence = null;
    const body = [];
    for (const line of lines) {
        const match = line.match(/^\s{0,3}(`{3,}|~{3,})/);
        if (match) {
            if (!fence) fence = match[1][0];
            else if (fence === match[1][0]) fence = null;
            continue;
        }
        if (!fence) body.push(line.trim());
    }
    return body;
}

export function extractDocumentTitle(content) {
    return titleFromLines(manuscriptLines(content)).title;
}

function titleFromLines(body) {
    // 一级标题可出现在引言之后；Setext 一级标题也视为文章标题。
    for (let index = 0; index < body.length; index += 1) {
        const heading = body[index].match(/^#\s+(.+?)(?:\s+#+)?$/);
        if (heading) return { title: plainText(heading[1]).slice(0, 160) };
        if (index > 0 && /^={3,}$/.test(body[index]) && body[index - 1]) {
            return { title: plainText(body[index - 1]).slice(0, 160) };
        }
    }
    const first = body.findIndex(line => line && !/^(?:[-*_]\s*){3,}$/.test(line) && !/^\[[^\]]+\]:/.test(line));
    if (first < 0) return { title: '' };
    const heading = body[first].match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/);
    if (heading) return { title: plainText(heading[1]).slice(0, 160) };
    const paragraph = [];
    for (let index = first; index < body.length && body[index]; index += 1) {
        if (index > first && /^[-=]{3,}$/.test(body[index])) break;
        paragraph.push(body[index].replace(/^(?:>\s*|[-+*]\s+|\d+[.)]\s+)(?:\[[ xX]\]\s*)?/, ''));
    }
    const text = plainText(paragraph.join(' '));
    const sentence = text.match(/^.*?[。！？!?](?:[”’」』"])?(?:\s|$)?|^.*?\.(?=\s|$)/);
    // 标题可能跨行，记录已消费的完整段落，不依赖原文从第零行开始。
    const title = (sentence?.[0]?.trim() || text).slice(0, 160);
    return { title, remainder: text.slice(title.length).trim(), next: first + paragraph.length };
}

/** 只取一行正文。无标题时，首句可能已被用作标题，避免重复。 */
export function manuscriptPreview(content) {
    const lines = manuscriptLines(content);
    const { title, remainder, next = 0 } = titleFromLines(lines);
    if (remainder) return { title, excerpt: remainder.slice(0, 160) };
    for (let i = next; i < lines.length; i++) {
        const line = lines[i];
        if (!line || /^#{1,6}(?:\s|$)|^([-*_=]\s*){3,}$|^\[[^\]]+\]:|^\|/.test(line)
            || /^(?:={3,}|-{3,})$/.test(lines[i + 1] || '')) continue;
        const text = plainText(line.replace(/^(?:>\s*|[-+*]\s+|\d+[.)]\s+)+(?:\[[ xX]\]\s*)?/, ''));
        if (text && text !== title) return { title, excerpt: text.slice(0, 160) };
    }
    return { title, excerpt: '' };
}

/** 受限并发的本地标题读取器，避免一次打开侧栏就并行读取全部历史正文。 */
export class DocumentTitleReader {
    /** @param {{readContent:Function,onTitle:Function}} options - 本地内容读取与标题更新回调。 */
    constructor({ readContent, onTitle }) {
        this.readContent = readContent;
        this.onTitle = onTitle;
        this.titles = new Map();
        this.excerpts = new Map();
        this.pending = new Set();
        this.queue = [];
        this.active = 0;
        this.destroyed = false;
    }

    /** 缓存正文提取结果；内存中的最新编辑优先于尚未完成的磁盘读取。 */
    update(path, content) {
        const { title, excerpt } = manuscriptPreview(content);
        const changed = title !== this.titles.get(path) || excerpt !== this.excerpts.get(path);
        this.titles.set(path, title);
        this.excerpts.set(path, excerpt);
        if (changed && !this.destroyed) this.onTitle(path, title);
    }

    /** 仅为没有缓存的文档排队读取，失败后保留文件名回退。 */
    ensure(path) {
        if (this.destroyed || this.excerpts.has(path) || this.pending.has(path)) return;
        this.pending.add(path);
        this.queue.push(path);
        this.drain();
    }

    /** 最多三个本地读取任务并发；关栏或卸载后旧任务不能回写 UI。 */
    drain() {
        while (!this.destroyed && this.active < 3 && this.queue.length) {
            const path = this.queue.shift();
            this.active += 1;
            void Promise.resolve().then(() => this.readContent(path)).catch(() => null)
                .then(content => {
                    if (this.destroyed || this.titles.has(path)) return;
                    if (typeof content === 'string') this.update(path, content);
                    else this.excerpts.set(path, '');
                }).finally(() => {
                    this.pending.delete(path);
                    this.active -= 1;
                    this.drain();
                });
        }
    }

    /** 释放标题任务，未完成读取结果不再通知视图。 */
    destroy() { this.destroyed = true; this.queue = []; }
}
