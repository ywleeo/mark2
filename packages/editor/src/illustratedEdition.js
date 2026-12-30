import { illustratedLayout } from '@mark2/renderer/folio/illustrated';

// Put only a CSS resource on the host. No contenteditable widgets, synthetic
// paragraphs or extra DOM positions for copy, hit-testing or Markdown export.
function mountPlate(view, key) {
    const host = view.dom.parentElement;
    const root = view.dom.ownerDocument.documentElement;
    let scene, dark, generation = 0, url, timer, pendingTitle;
    function clear() {
        host.style.removeProperty('--m2-plate');
        if (url) URL.revokeObjectURL(url);
        url = null;
    }
    function update() {
        const current = key.getState(view.state);
        const title = current.illustratedTitle !== current.plan?.name ? current.plan?.name : null;
        if (title !== pendingTitle) {
            clearTimeout(timer);
            pendingTitle = title;
            if (title) timer = setTimeout(() => {
                view.dispatch(view.state.tr.setMeta(key, 'refresh').setMeta('addToHistory', false));
            }, 500);
        }
        const next = current.plan?.scene;
        const night = root.dataset.themeAppearance === 'dark';
        if (scene === next && dark === night) return;
        if (next !== scene) clear();
        dark = night;
        scene = next;
        const token = ++generation;
        if (!next) return;
        import('@mark2/renderer/folio/plate')
            .then(({ drawPlate }) => token === generation && drawPlate(next, night))
            .then(blob => {
                if (token !== generation || !blob) return;
                clear();
                url = URL.createObjectURL(blob);
                host.style.setProperty('--m2-plate', 'url("' + url + '")');
            })
            .catch(error => {
                if (token !== generation) return;
                host.classList.add('m2-plain');
                console.warn('[Mark2] Illustration unavailable', error);
            });
        host.classList.remove('m2-plain');
    }
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme-appearance'] });
    update();
    return {
        update,
        destroy() {
            generation++;
            clearTimeout(timer);
            observer.disconnect();
            clear();
            host.classList.remove('m2-plain');
        },
    };
}

// Opt in with Folio.configure({ edition: illustratedEdition }) and styles/folio/illustrated.css.
export const illustratedEdition = { layout: illustratedLayout, mount: mountPlate };
