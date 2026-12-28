import { t } from '../i18n/index.js';

/** 对可见正文和选区使用同一种计数方式，不序列化或修改 Markdown。 */
export function countReadingWords(text) {
    const words = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{N}\p{M}])+/gu;
    let count = 0;
    while (words.test(text)) count++;
    return count;
}

export function bindReadingStatus(element, editor, { pinned = false } = {}) {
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
        let text = '';
        if (!selection.empty) {
            const count = countReadingWords(doc.textBetween(selection.from, selection.to, ' '));
            text = t('statusBar.selected', { count });
        } else if (writing || (pinned && (!pane || pane.scrollHeight - pane.clientHeight <= 1))) {
            if (countedDoc !== doc) {
                total = countReadingWords(doc.textBetween(0, doc.content.size, ' '));
                countedDoc = doc;
            }
            text = t('statusBar.wordTotal', { count: total });
        } else if (pane && pane.clientHeight) {
            const range = pane.scrollHeight - pane.clientHeight;
            if (range > 1) text = Math.round(100 * Math.max(0, Math.min(1, pane.scrollTop / range))) + '%';
        }
        if (element.textContent !== text) element.textContent = text;
        element.hidden = !text;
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
    const observer = new ResizeObserver(schedule);
    observer.observe(dom);
    if (pane) observer.observe(pane);
    schedule();
    return () => {
        if (frame != null) cancelAnimationFrame(frame);
        observer.disconnect();
        pane?.removeEventListener('scroll', schedule);
        pane?.removeEventListener('wheel', read);
        editor.off('selectionUpdate', schedule);
        editor.off('update', update);
        editor.off('blur', read);
        element.hidden = true;
        element.textContent = '';
    };
}
