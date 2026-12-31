import { actionIcon } from '../../icons/uiIcons.js';
/** Editorial 的文档列表视图，只呈现文档操作，导航与存储由控制器注入。 */
import { addClickHandler } from '../../utils/PointerHelper.js';
import { t } from '../../i18n/index.js';
import { DocumentLibraryDrag } from './DocumentLibraryDrag.js';

/** 文档目录的 DOM 与交互，列表刷新仅替换文档条目。 */
export class DocumentLibraryView {
    /** @param {HTMLElement} host - 侧栏宿主。 @param {object} actions - 打开、排序和移除回调。 */
    constructor(host, actions) {
        this.host = host;
        this.actions = actions;
        host.innerHTML = `
            <section class="document-library">
                <div class="classic-caption">${t('documentLibrary.title')}</div>
                <div class="document-library__status" role="status" aria-live="polite" hidden></div>
                <nav class="document-library__list" aria-label="${t('documentLibrary.title')}"></nav>
            </section>`;
        this.list = host.querySelector('.document-library__list');
        this.previews = new IntersectionObserver(entries => {
            for (const { target, isIntersecting } of entries) {
                if (!isIntersecting || !this.list.contains(target)) continue;
                this.previews.unobserve(target);
                actions.readPreview(target.dataset.path);
            }
        }, { rootMargin: '160px 0px' });
        this.drag = new DocumentLibraryDrag(this.list, actions.finishDrag);
        this.status = host.querySelector('[role="status"]');
        this.clickCleanup = addClickHandler(host, event => {
            const button = event.target.closest('button[data-action]');
            if (!button || button.disabled) return;
            const action = button.dataset.action;
            const entry = button.closest('[data-path]');
            if (action === 'select') void actions.select(entry.dataset.path);
            if (action === 'remove') void actions.remove(entry.dataset.path);
        }, {
            shouldHandle: event => {
                const button = event.target.closest('button[data-action]');
                return Boolean(button) && !(this.list.contains(button) && this.drag.blocksActivation(event));
            },
            preventDefault: true,
        });
    }

    /** 使用 textContent 渲染正文标题，避免文档内容被当作 HTML。 */
    render(entries) {
        this.previews.disconnect();
        const fragment = document.createDocumentFragment();
        for (const entry of entries) {
            const row = document.createElement('div');
            row.className = 'document-library__row';
            row.dataset.path = entry.path;
            row.toggleAttribute('data-reorderable', true);
            const select = document.createElement('button');
            select.type = 'button';
            select.className = 'document-library__entry';
            select.dataset.action = 'select';
            select.title = entry.label + '\n' + entry.path;
            const name = document.createElement('span');
            name.className = 'document-library__name';
            name.textContent = entry.label;
            select.append(name);
            if (entry.excerpt) {
                const excerpt = document.createElement('span');
                excerpt.className = 'manuscript-excerpt';
                excerpt.textContent = entry.excerpt;
                select.append(excerpt);
            } else this.previews.observe(row);
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'document-library__remove';
            remove.dataset.action = 'remove';
            remove.innerHTML = actionIcon('minus', { size: 14 });
            remove.title = t('documentLibrary.remove');
            remove.setAttribute('aria-label', remove.title);
            row.append(select, remove);
            fragment.append(row);
        }
        this.list.replaceChildren(fragment);
    }

    /** 指针手势期间延迟替换列表，保留正在操作的行。 */
    isDragging() { return this.drag.state !== null; }

    /** 切换工作区时清理正在显示的落点。 */
    cancelDrag() { this.drag.finish(); }

    /** 显示打开失败或存储失败等当前操作反馈。 */
    setStatus(message = '') { this.status.textContent = message; this.status.hidden = !message; }

    /** 文件名重命名使用独立对话框，正文标题仍取自文章，不改变当前活动文档。 */
    requestName(filename) {
        this.cancelRename?.();
        return new Promise(resolve => {
            const dialog = document.createElement('dialog');
            dialog.className = 'document-library__rename-dialog';
            const form = document.createElement('form');
            const label = document.createElement('label');
            label.textContent = t('documentLibrary.renameFile');
            const input = document.createElement('input');
            input.type = 'text';
            input.value = filename;
            input.required = true;
            label.append(input);
            const buttons = document.createElement('div');
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'ui-button';
            cancel.textContent = t('common.cancel');
            const confirm = document.createElement('button');
            confirm.type = 'submit';
            confirm.className = 'ui-button ui-primary';
            confirm.textContent = t('toolbar.dialogOk');
            buttons.append(cancel, confirm);
            form.append(label, buttons);
            dialog.append(form);
            document.body.append(dialog);
            const previousFocus = document.activeElement;
            /** 所有退出路径都卸载监听，并兑现正在等待的重命名动作。 */
            const done = value => {
                cleanupClick?.();
                cleanupConfirm?.();
                dialog.removeEventListener('cancel', onCancel);
                form.removeEventListener('submit', onSubmit);
                input.removeEventListener('input', onInput);
                dialog.close();
                dialog.remove();
                this.cancelRename = null;
                if (previousFocus?.isConnected) previousFocus.focus();
                resolve(value);
            };
            /** 空名称、路径分隔符及特殊目录名不会提交到文件服务。 */
            const onSubmit = event => {
                event.preventDefault();
                const name = input.value.trim();
                if (!name || name === '.' || name === '..' || /[/\\\x00-\x1f]/.test(name)) {
                    input.setCustomValidity(t('documentLibrary.invalidFilename'));
                    input.reportValidity();
                    return;
                }
                done(name);
            };
            const onCancel = event => { event.preventDefault(); done(null); };
            const onInput = () => input.setCustomValidity('');
            const cleanupClick = addClickHandler(cancel, () => done(null));
            const cleanupConfirm = addClickHandler(confirm, onSubmit, { preventDefault: true });
            form.addEventListener('submit', onSubmit);
            dialog.addEventListener('cancel', onCancel);
            input.addEventListener('input', onInput);
            this.cancelRename = () => done(null);
            dialog.showModal();
            input.focus();
            const extension = filename.lastIndexOf('.');
            input.setSelectionRange(0, extension > 0 ? extension : filename.length);
        });
    }

    /** 卸载全部监听与视图。 */
    destroy() {
        this.cancelRename?.();
        this.previews.disconnect();
        this.drag.destroy();
        this.clickCleanup?.();
        this.host.replaceChildren();
    }
}
