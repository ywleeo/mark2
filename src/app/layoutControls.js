import { createStore } from '../services/storage.js';
import { isSingleArticle } from './readingLayout.js';

export function createLayoutControls({ getStatusBarController, getCodeEditor }) {
    let isSidebarHidden = false;
    const store = createStore('layout');
    let single = null;
    let classic = false;
    const preferenceKey = () => classic ? 'classicSidebarHidden'
        : single ? 'singleSidebarHidden' : 'workspaceSidebarHidden';
    let empty = false;
    let searching = false;

    function syncSidebarLayout(context) {
        const next = isSingleArticle(context);
        const welcome = Boolean(context.emptyClassic && !context.tabs && !context.folders
            && !context.secondary && !context.searching);
        if (classic === Boolean(context.classic) && next === single && searching === context.searching && empty === welcome) return;
        classic = Boolean(context.classic);
        empty = welcome;
        searching = context.searching;
        single = next;
        document.body.classList.toggle('is-paper-empty', empty);
        document.body.classList.toggle('is-single-article', single);
        const hidden = classic ? store.get(preferenceKey(), false) : empty || store.get(preferenceKey(), single);
        setSidebarVisibility(!searching && hidden);
    }

    function setSidebarVisibility(hidden) {
        const body = document.body;
        const sidebar = document.getElementById('sidebar');
        const resizer = document.getElementById('sidebarResizer');
        if (!body || !sidebar || !resizer) {
            return;
        }

        if (hidden && !isSidebarHidden) {
            const currentWidth = sidebar.style.width;
            sidebar.dataset.previousWidth = currentWidth ?? '';
        }

        if (hidden) {
            body.classList.add('is-sidebar-hidden');
            sidebar.setAttribute('aria-hidden', 'true');
            resizer.setAttribute('aria-hidden', 'true');
        } else {
            body.classList.remove('is-sidebar-hidden');
            sidebar.removeAttribute('aria-hidden');
            resizer.removeAttribute('aria-hidden');
            const previousWidth = sidebar.dataset.previousWidth;
            if (typeof previousWidth === 'string') {
                if (previousWidth.length > 0) {
                    sidebar.style.width = previousWidth;
                } else {
                    sidebar.style.removeProperty('width');
                }
            }
            delete sidebar.dataset.previousWidth;
        }

        isSidebarHidden = hidden;
        document.getElementById('sidebarToggle')?.setAttribute('aria-expanded', String(!hidden));

        // 触发代码编辑器重新布局
        getCodeEditor?.()?.requestLayout?.();
    }

    function toggleSidebarVisibility() {
        setSidebarVisibility(!isSidebarHidden);
        if (!searching && (classic || !empty)) store.set(preferenceKey(), isSidebarHidden);
    }

    function toggleStatusBarVisibility() {
        getStatusBarController?.()?.toggleStatusBarVisibility?.();
    }

    return {
        syncSidebarLayout,
        setSidebarVisibility,
        toggleSidebarVisibility,
        toggleStatusBarVisibility,
    };
}
