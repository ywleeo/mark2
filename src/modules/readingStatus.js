/** 对可见正文和选区使用同一种计数方式，不序列化或修改 Markdown。 */
export function countReadingWords(text) {
    const words = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}])+/gu;
    let count = 0;
    while (words.test(text)) count++;
    return count;
}

export function readingPosition(pane) {
    const range = pane ? Math.max(0, pane.scrollHeight - pane.clientHeight) : 0;
    const fraction = range ? Math.max(0, Math.min(1, pane.scrollTop / range)) : 0;
    return { range, fraction, percent: Math.round(100 * fraction) };
}

/** 只在展开面板时测量可见章节。折叠内容、插件内的标题不参与定位。 */
export function readingChapters(dom, pane) {
    const { range } = readingPosition(pane);
    if (range <= 3) return [];
    const origin = pane.getBoundingClientRect().top - pane.scrollTop;
    const sections = [];
    for (const node of dom.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6)')) {
        const label = node.textContent.trim();
        if (!label || !node.getClientRects().length) continue;
        const top = node === dom.firstElementChild ? 0
            : Math.min(range, Math.max(0, node.getBoundingClientRect().top - origin - 28));
        sections.push({ label, top, percent: Math.round(100 * Math.min(top / range, 1)) });
    }
    return sections;
}

export function bindReadingStatus(editor, onChange) {
    const dom = editor.view.dom;
    const pane = dom.closest('.view-pane.markdown-pane');
    let writing = false;
    let frame;
    let countedDoc;
    let total;
    function render() {
        frame = null;
        if (editor.isDestroyed) return;
        const { selection, doc } = editor.state;
        const position = readingPosition(pane);
        const kind = !selection.empty ? 'selection' : writing || position.range <= 3 ? 'words' : 'reading';
        // 滚动不遍历全文。面板与写作角标共享同一份文稿快照的计数。
        function getTotal() {
            if (countedDoc !== doc) {
                total = countReadingWords(doc.textBetween(0, doc.content.size, ' '));
                countedDoc = doc;
            }
            return total;
        }
        const value = kind === 'selection'
            ? countReadingWords(doc.textBetween(selection.from, selection.to, ' '))
            : kind === 'words' ? getTotal() : position.percent;
        onChange({ kind, value, getTotal, pane, dom, doc, ...position });
    }
    function schedule() {
        if (frame == null) frame = requestAnimationFrame(render);
    }
    function read() {
        writing = false;
        schedule();
    }
    function update() {
        writing = editor.isFocused;
        schedule();
    }
    editor.on('selectionUpdate', schedule);
    editor.on('update', update);
    editor.on('blur', read);
    pane?.addEventListener('scroll', schedule, { passive: true });
    pane?.addEventListener('wheel', read, { passive: true });
    pane?.addEventListener('touchmove', read, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(dom);
    if (pane) observer.observe(pane);
    schedule();
    return () => {
        if (frame != null) cancelAnimationFrame(frame);
        observer.disconnect();
        pane?.removeEventListener('scroll', schedule);
        pane?.removeEventListener('wheel', read);
        pane?.removeEventListener('touchmove', read);
        editor.off('selectionUpdate', schedule);
        editor.off('update', update);
        editor.off('blur', read);
    };
}
