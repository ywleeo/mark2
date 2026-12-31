import { actionIcon } from '../icons/uiIcons.js';
import { t } from '../i18n/index.js';
import { addClickHandler } from '../utils/PointerHelper.js';
import { basename } from '../utils/pathUtils.js';
import { readingChapters } from '../modules/readingStatus.js';
import { positionMenu } from './menuSurface.js';

const label = key => t('corner.' + key);
const format = number => number.toLocaleString();

function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function icon(name) {
    const node = element('span', 'corner-icon');
    node.setAttribute('aria-hidden', 'true');
    if (name === 'busy') node.classList.add('corner-spinner');
    else node.innerHTML = actionIcon(name, { size: 15 });
    return node;
}

export function describeCorner({ feedback, reading, stats, page, zoom }) {
    if (feedback) {
        const { state, message, action } = feedback;
        if (state === 'success') return ['check', '', message];
        if (state === 'busy') return ['busy', label(action), message];
        return ['warning', state === 'unsaved' ? t('classic.unsaved') : label(state), message];
    }
    if (!reading && page) return ['', page, page];
    const metric = reading || stats;
    if (!metric && !zoom) return ['info', '', label('details')];
    if (!metric) return ['', zoom, label('zoom') + ' ' + zoom];
    const { kind, value } = metric;
    if (kind === 'reading') return ['', value + '%', label('progress') + ' ' + value + '%'];
    const count = format(value);
    if (kind === 'lines') return ['list', count, t('corner.lines', { count })];
    const selected = kind === 'selection';
    return [selected ? 'textSelection' : 'edit', count, t(selected ? 'statusBar.selected' : 'statusBar.wordTotal', { count })];
}

/** 面板在编辑器外渲染。只有展开期间才测量章节，不在滚动时重新构建目录。 */
export function createPageCorner({ bar, retrySave, saveCopy, canSaveCopy, resetZoom }) {
    const home = bar.parentNode;
    const trigger = bar.querySelector('#readingStatus');
    const live = bar.querySelector('#cornerAnnouncement');
    const panel = document.getElementById('cornerPanel');
    const details = panel.querySelector('#cornerDetails');
    const tools = panel.querySelector('#cornerTools');
    const file = panel.querySelector('#cornerFile');
    const zoom = panel.querySelector('#statusBarZoomValue');
    panel.querySelector('#statusBarZoom span').textContent = label('zoom');
    zoom.setAttribute('aria-label', label('resetZoom'));
    let model;
    let key;
    let updateReading;
    const panelCleanups = [];
    const events = new AbortController();

    function attach(dom) {
        const parent = dom?.closest('.document-pane') || home;
        if (bar.parentNode !== parent) parent.append(bar);
        bar.classList.toggle('is-reading', Boolean(dom));
    }

    function position() {
        const edge = trigger.getBoundingClientRect();
        positionMenu(panel, edge.right - panel.offsetWidth, edge.top - panel.offsetHeight - 6);
    }

    function close(focus = false) {
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        for (const release of panelCleanups.splice(0)) release();
        details.replaceChildren();
        updateReading = null;
        if (focus) trigger.focus({ preventScroll: true });
    }

    function row(text, run, glyph) {
        const button = element('button', 'corner-row');
        button.type = 'button';
        if (glyph) button.append(icon(glyph));
        button.append(element('span', 'corner-label', text));
        panelCleanups.push(addClickHandler(button, () => {
            close();
            run();
        }, { preventDefault: true }));
        return button;
    }

    function showFeedback({ feedback, path, tasks, dismiss }) {
        if (feedback.state !== 'busy') {
            details.append(element('p', 'corner-message', feedback.message));
            if (feedback.state === 'unsaved') {
                details.prepend(element('strong', 'corner-title', basename(path)));
                if (canSaveCopy(path)) details.append(row(label('copy'), () => saveCopy(path), 'copy'));
                details.append(row(label('retry'), () => retrySave(path), 'refresh'));
            } else {
                details.append(row(t('common.close'), dismiss, 'close'));
            }
        }
        for (const task of tasks.length ? tasks : feedback.state === 'busy' ? [feedback] : []) {
            details.append(element('p', 'corner-message', task.message));
            if (task.cancel) details.append(row(t('common.cancel'), () => task.cancel?.(), 'close'));
        }
    }

    function showReading() {
        const summary = element('p', 'corner-summary');
        const slider = element('input', 'corner-range');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '1000';
        slider.setAttribute('aria-label', label('progress'));
        const chapters = element('div', 'corner-chapters');
        const title = model.reading.dom.querySelector(':scope > h1')?.textContent.trim() || basename(model.path);
        const track = element('div', 'corner-track');
        const preview = element('span', 'corner-preview');
        preview.setAttribute('aria-hidden', 'true');
        preview.hidden = true;
        track.append(slider, preview);
        details.append(element('strong', 'corner-title', title), summary, track, chapters);
        const pane = model.reading.pane;
        if (pane) {
            const dismiss = () => close();
            for (const type of ['wheel', 'touchmove']) {
                pane.addEventListener(type, dismiss, { passive: true });
                panelCleanups.push(() => pane.removeEventListener(type, dismiss));
            }
        }
        slider.oninput = () => {
            const { pane, range } = model.reading;
            if (pane) pane.scrollTop = Number(slider.value) / 1000 * range;
        };
        let sections = [];
        const sectionAt = offset => sections.findLastIndex(section => section.top <= offset + 2);
        slider.onpointermove = event => {
            const rect = slider.getBoundingClientRect();
            const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
            const chapter = sections[sectionAt(fraction * model.reading.range)];
            preview.textContent = (chapter?.label || title) + '　' + Math.round(fraction * 100) + '%';
            preview.hidden = false;
        };
        slider.onpointerleave = slider.onpointercancel = slider.onpointerup = () => { preview.hidden = true; };
        let current;
        let measured;
        const buttons = [];
        function measure() {
            for (const dispose of buttons.splice(0)) dispose();
            chapters.replaceChildren();
            const { dom, pane } = model.reading;
            sections = readingChapters(dom, pane);
            current = null;
            if (sections[0]?.top === 0 && sections[0].label === title) {
                if (sections.length === 1) return;
                sections[0].label = label('opening');
            }
            for (const section of sections) {
                const button = element('button', 'corner-row');
                button.type = 'button';
                button.title = section.label;
                button.append(element('span', 'corner-label', section.label), element('small', '', section.percent + '%'));
                buttons.push(addClickHandler(button, () => {
                    close();
                    pane.scrollTop = section.top;
                }, { preventDefault: true }));
                chapters.append(button);
            }
        }
        panelCleanups.push(() => buttons.forEach(dispose => dispose()));
        updateReading = () => {
            const r = model.reading;
            const total = r.getTotal();
            const count = t('statusBar.wordTotal', { count: format(total) });
            const selected = r.kind === 'selection' ? t('statusBar.selected', { count: format(r.value) }) : '';
            const remaining = r.percent === 100 ? label('finished')
                : t('corner.remaining', { count: Math.max(1, Math.ceil(total * (1 - r.fraction) / 330)) });
            summary.textContent = [selected, count, r.range > 3 && remaining].filter(Boolean).join(' · ');
            track.hidden = r.range <= 3;
            slider.value = String(Math.round(r.fraction * 1000));
            slider.style.setProperty('--position', r.fraction * 100 + '%');
            slider.setAttribute('aria-valuetext', r.percent + '%');
            if (!measured || measured.doc !== r.doc || measured.range !== r.range) {
                measured = r;
                measure();
            }
            const index = sectionAt(r.pane?.scrollTop ?? 0);
            const active = chapters.children[index];
            if (active !== current) {
                current?.removeAttribute('aria-current');
                current = active;
                current?.setAttribute('aria-current', 'true');
                if (current) {
                    const offset = current.offsetTop - chapters.scrollTop;
                    if (offset < 0 || offset + current.offsetHeight > chapters.clientHeight) {
                        chapters.scrollTop = current.offsetTop - chapters.clientHeight / 2;
                    }
                }
            }
        };
        updateReading();
    }

    function toggle(event) {
        if (!panel.hidden) return close();
        tools.hidden = !!model.feedback;
        file.hidden = !!model.reading;
        tools.classList.toggle('reading-tools', !!model.reading);
        panel.setAttribute('aria-label', trigger.getAttribute('aria-label'));
        panel.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        if (model.feedback) showFeedback(model);
        else if (model.reading) showReading();
        position();
        if (event?.type === 'click' && event.detail === 0) {
            panel.querySelector('input:not([hidden]),button:not([hidden]):not(:disabled)')?.focus({ preventScroll: true });
        }
    }

    function render(next) {
        const changed = model?.feedback !== next.feedback || model?.path !== next.path
            || !!model?.reading !== !!next.reading || model?.tasks.length !== next.tasks.length
            || next.tasks.some((task, i) => model?.tasks[i] !== task);
        if (changed && !panel.hidden) close();
        model = next;
        const [glyph, text, description] = describeCorner(next);
        const state = next.feedback?.state || next.reading?.kind || 'file';
        const nextKey = [state, glyph, text, description].join('|');
        if (key !== nextKey) {
            key = nextKey;
            trigger.dataset.state = state;
            trigger.setAttribute('aria-label', description === label('details') ? description : description + ' · ' + label('details'));
            if (!panel.hidden) panel.setAttribute('aria-label', trigger.getAttribute('aria-label'));
            trigger.replaceChildren();
            if (glyph) trigger.append(icon(glyph));
            if (text) trigger.append(element('span', '', text));
            live.textContent = next.feedback ? description : '';
        }
        updateReading?.();
    }

    const release = addClickHandler(trigger, toggle, { preventDefault: true });
    const releaseZoom = addClickHandler(zoom, () => resetZoom(), { preventDefault: true });
    // 保留正文选区。拖动范围控件仍使用原生指针和键盘行为。
    const preventBlur = event => { if (event.target.closest('button')) event.preventDefault(); };
    for (const el of [panel, trigger]) el.addEventListener('pointerdown', preventBlur, { signal: events.signal });
    document.addEventListener('pointerdown', event => {
        if (!panel.hidden && !panel.contains(event.target) && !trigger.contains(event.target)) close();
    }, { capture: true, signal: events.signal });
    document.addEventListener('keydown', event => {
        if (panel.hidden || event.isComposing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(panel.contains(document.activeElement));
        } else if (!panel.contains(event.target) && event.target !== trigger) close();
    }, { capture: true, signal: events.signal });
    document.addEventListener('focusin', event => {
        if (!panel.hidden && !panel.contains(event.target) && event.target !== trigger) close();
    }, { signal: events.signal });
    window.addEventListener('resize', () => close(), { signal: events.signal });
    const observer = new ResizeObserver(() => { if (!panel.hidden) position(); });
    observer.observe(panel);
    return { render, attach, close, destroy() {
        close();
        release();
        releaseZoom();
        observer.disconnect();
        events.abort();
    } };
}
