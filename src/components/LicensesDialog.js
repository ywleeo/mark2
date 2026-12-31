import { mountDialog } from './dialogSurface.js';
import { actionIcon } from '../icons/uiIcons.js';
/** 随应用分发的第三方许可与署名面板。 */
import { addClickHandler } from '../utils/PointerHelper.js';
import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n/index.js';

const DATA_URL = `${import.meta.env.BASE_URL}third-party-licenses.json`;

let dataPromise = null;

/** 缓存成功读取的清单，读取失败时允许再次尝试。 */
function loadData() {
    if (!dataPromise) {
        dataPromise = fetch(DATA_URL).then((response) => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return response.json();
        }).catch((error) => {
            dataPromise = null;
            throw error;
        });
    }
    return dataPromise;
}

/** 保持原生链接的键盘行为，并由系统浏览器打开目标页面。 */
function openInBrowser(link) {
    addClickHandler(link, () => {
        void invoke('open_path_in_browser', { path: link.href }).catch(console.warn);
    }, { preventDefault: true });
}

/** 打开可搜索的第三方许可列表。 */
export async function openLicensesDialog() {
    if (document.querySelector('.licenses-overlay')) return;

    const overlay = document.createElement('div');
    overlay.className = 'licenses-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'licenses-dialog';
    dialog.innerHTML = `
        <div class="licenses-header">
            <div class="licenses-title">${t('licenses.title')}</div>
            <button type="button" class="licenses-close ui-button ui-icon-button" aria-label="${t('licenses.close')}">${actionIcon('close')}</button>
        </div>
        <div class="licenses-note">${t('licenses.note')}</div>
        <input class="licenses-search" type="search" autocomplete="off" spellcheck="false"
               placeholder="${t('licenses.searchPlaceholder')}" aria-label="${t('licenses.searchPlaceholder')}">
        <div class="licenses-list"></div>
        <div class="licenses-footer">
            <span class="licenses-credit">Uicons by <a class="licenses-credit-link" href="https://www.flaticon.com/uicons">Flaticon</a></span>
            <span class="licenses-count"></span>
        </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const closeButton = dialog.querySelector('.licenses-close');
    const searchInput = dialog.querySelector('.licenses-search');
    const list = dialog.querySelector('.licenses-list');
    const countLabel = dialog.querySelector('.licenses-count');

    const close = () => {
        releaseDialog();
        overlay.remove();
    };
    const releaseDialog = mountDialog(dialog, {
        label: t('licenses.title'), initialFocus: searchInput, dismiss: close,
    });

    addClickHandler(closeButton, close);
    addClickHandler(overlay, (event) => {
        if (event.target === overlay) close();
    });
    openInBrowser(dialog.querySelector('.licenses-credit-link'));

    let data;
    try {
        data = await loadData();
    } catch (error) {
        console.warn('[licenses] 加载许可清单失败', error);
        const failed = document.createElement('div');
        failed.className = 'licenses-empty';
        failed.textContent = t('licenses.loadFailed');
        list.replaceChildren(failed);
        return;
    }

    const rows = [];
    const fragment = document.createDocumentFragment();
    for (const pkg of data.packages) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'license-row';
        row.setAttribute('aria-expanded', 'false');
        row.dataset.search = `${pkg.name} ${pkg.version} ${pkg.license}`.toLowerCase();

        const name = document.createElement('span');
        name.className = 'license-name';
        name.textContent = pkg.name;

        const version = document.createElement('span');
        version.className = 'license-version';
        version.textContent = pkg.version;

        const license = document.createElement('span');
        license.className = 'license-id';
        license.textContent = pkg.license;

        row.append(name, version, license);

        const text = document.createElement('pre');
        text.className = 'license-text';
        text.hidden = true;

        addClickHandler(row, () => {
            const expanded = row.classList.toggle('is-open');
            row.setAttribute('aria-expanded', String(expanded));
            if (expanded && !text.dataset.loaded) {
                const licenseText = data.texts[pkg.textId];
                text.textContent = licenseText || t('licenses.noText');
                if (!licenseText && /^https?:\/\//i.test(pkg.url)) {
                    const project = document.createElement('a');
                    project.className = 'licenses-credit-link';
                    project.href = pkg.url;
                    project.textContent = t('licenses.projectWebsite');
                    openInBrowser(project);
                    text.append('\n', project);
                }
                text.dataset.loaded = '1';
            }
            text.hidden = !expanded;
        });

        fragment.append(row, text);
        rows.push(row);
    }
    list.append(fragment);

    /** 显示当前筛选结果的组件数量。 */
    const updateCount = () => {
        const visible = rows.filter(row => !row.hidden).length;
        countLabel.textContent = t('licenses.count', { count: visible });
    };
    updateCount();

    searchInput.addEventListener('input', () => {
        const query = searchInput.value.trim().toLowerCase();
        for (const row of rows) {
            row.hidden = query !== '' && !row.dataset.search.includes(query);
            if (row.hidden) {
                row.classList.remove('is-open');
                row.setAttribute('aria-expanded', 'false');
                const text = row.nextElementSibling;
                if (text) text.hidden = true;
            }
        }
        updateCount();
    });

}
