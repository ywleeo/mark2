import { handleMenuKey, positionMenu } from '../menuSurface.js';
import { actionIcon } from '../../icons/uiIcons.js';
import { getLocale, t } from '../../i18n/index.js';
import { addClickHandler } from '../../utils/PointerHelper.js';
import { getTranslationLanguageChoices } from '../../modules/translator/translationLanguages.js';
import { resolveAiWritingToolbarActions } from './AiWritingToolbarPolicy.js';

/**
 * Markdown 工具栏 AI 能力菜单。
 * 打开时捕获编辑器选区，后续点击始终使用这份快照，避免 toolbar 抢焦点后上下文丢失。
 */
export class ToolbarAiMenu {
    constructor({ icon = '', getState, onAction, onMissingConfig } = {}) {
        this.getState = typeof getState === 'function' ? getState : () => ({});
        this.onAction = typeof onAction === 'function' ? onAction : () => {};
        this.onMissingConfig = typeof onMissingConfig === 'function' ? onMissingConfig : () => {};
        this.snapshot = null;
        this.isOpen = false;
        this.cleanups = [];
        this.build(icon);
        this.bindGlobalListeners();
    }

    /** 创建触发按钮与挂载到 body 的浮层。 */
    build(icon) {
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'toolbar-button toolbar-select toolbar-ai-trigger';
        trigger.dataset.action = 'aiWriting';
        trigger.setAttribute('aria-label', t('toolbar.aiWriting'));
        trigger.setAttribute('aria-haspopup', 'menu');
        trigger.innerHTML = `
            <span class="toolbar-button__icon">${icon}</span>
            <svg class="toolbar-select__arrow" width="10" height="10" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M6 8L10 12L14 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;
        this.cleanups.push(addClickHandler(trigger, () => this.toggle(), {
            preventDefault: true,
        }));

        const panel = document.createElement('div');
        panel.className = 'toolbar-ai-panel';
        panel.setAttribute('role', 'menu');
        document.body.appendChild(panel);
        this.trigger = trigger;
        this.panel = panel;
    }

    /** 绑定关闭菜单所需的窗口级监听。 */
    bindGlobalListeners() {
        this.onDocumentPointer = (event) => {
            if (!this.isOpen) return;
            if (this.panel.contains(event.target) || this.trigger.contains(event.target)) return;
            this.close();
        };
        this.onKeydown = event => {
            if (!this.isOpen) return;
            const back = this.panel.querySelector('.toolbar-ai-panel__language-title');
            if (back && ['Escape', 'ArrowLeft'].includes(event.key)) {
                event.preventDefault();
                back.click();
                return;
            }
            handleMenuKey(event, this.panel, () => this.close());
        };
        // 鼠标按下菜单按钮时保留编辑器焦点和选区，键盘仍可直接激活按钮。
        const preserveSelection = event => {
            if (event.button === 0 && event.target.closest?.('button')) event.preventDefault();
        };
        [this.trigger, this.panel].forEach(element => {
            element.addEventListener('mousedown', preserveSelection);
            this.cleanups.push(() => element.removeEventListener('mousedown', preserveSelection));
        });
        this.onViewportChange = () => { if (this.isOpen) this.position(); };
        document.addEventListener('mousedown', this.onDocumentPointer, true);
        document.addEventListener('keydown', this.onKeydown, true);
        window.addEventListener('resize', this.onViewportChange);
        window.addEventListener('scroll', this.onViewportChange, true);
    }

    /** 返回可插入工具栏的触发元素。 */
    getElement() {
        return this.trigger;
    }

    /** 根据当前状态切换菜单或显示未配置提示。 */
    toggle(anchor = this.trigger) {
        this.anchor = anchor;
        if (this.isOpen) {
            this.close();
            return;
        }
        const state = this.getState() || {};
        if (!state.hasApiKey) {
            this.onMissingConfig(anchor);
            return;
        }
        this.open(state);
    }

    /** 使用点击时的选区快照渲染并打开菜单。 */
    open(state) {
        this.snapshot = {
            ...state,
            selectionRange: state.selectionRange ? { ...state.selectionRange } : null,
        };
        this.renderItems(resolveAiWritingToolbarActions(this.snapshot));
        this.isOpen = true;
        this.panel.classList.add('is-open');
        this.trigger.classList.add('toolbar-button--active');
        this.position();
    }

    /** 渲染带禁用原因的 AI 动作列表。 */
    renderItems(items) {
        this.itemCleanups?.forEach(cleanup => cleanup?.());
        this.itemCleanups = [];
        this.panel.innerHTML = '';

        for (const item of items) {
            if (item.separatorBefore) {
                const separator = document.createElement('div');
                separator.className = 'toolbar-ai-panel__separator';
                this.panel.appendChild(separator);
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'toolbar-ai-panel__item';
            button.dataset.aiAction = item.action;
            button.disabled = !item.enabled;
            button.setAttribute('role', 'menuitem');
            const descriptionKey = item.reasonKey || item.descriptionKey;
            button.innerHTML = `
                <span class="toolbar-ai-panel__icon" aria-hidden="true">
                    ${actionIcon(item.icon)}
                </span>
                <span class="toolbar-ai-panel__copy">
                    <span class="toolbar-ai-panel__label">${t(item.labelKey)}</span>
                    <span class="toolbar-ai-panel__hint">${t(descriptionKey)}</span>
                </span>
            `;
            this.itemCleanups.push(addClickHandler(button, () => {
                if (item.action === 'translate') {
                    this.renderTranslationLanguages();
                    return;
                }
                this.dispatchAction(item.action);
            }, {
                shouldHandle: () => this.isOpen && !button.disabled,
                preventDefault: true,
            }));
            this.panel.appendChild(button);
        }
    }

    /** Presents the target languages in the same panel while keeping the frozen selection. */
    renderTranslationLanguages() {
        this.itemCleanups.forEach(cleanup => cleanup?.());
        this.itemCleanups = [];
        this.panel.replaceChildren();

        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'toolbar-ai-panel__item toolbar-ai-panel__language-title';
        back.setAttribute('role', 'menuitem');
        back.setAttribute('aria-label', t('aiWriting.translationBack'));
        back.innerHTML = actionIcon('left');
        back.append(t('aiWriting.translationTargetLanguage'));
        this.panel.appendChild(back);
        this.itemCleanups.push(addClickHandler(back, () => {
            this.renderItems(resolveAiWritingToolbarActions(this.snapshot));
            this.panel.querySelector('[data-ai-action="translate"]')?.focus();
            this.position();
        }, { preventDefault: true }));

        for (const { code, label } of getTranslationLanguageChoices(getLocale())) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'toolbar-ai-panel__item toolbar-ai-panel__language';
            button.dataset.translationLanguage = code;
            button.lang = code;
            button.setAttribute('role', 'menuitem');
            button.textContent = label;
            this.itemCleanups.push(addClickHandler(button, () => this.dispatchAction('translate', code), {
                shouldHandle: () => this.isOpen,
                preventDefault: true,
            }));
            this.panel.appendChild(button);
        }
        this.panel.querySelector('[data-translation-language]')?.focus();
        this.position();
    }

    /** Dispatches the action with the selection captured when the menu opened. */
    dispatchAction(action, targetLanguage = null) {
        if (this.snapshot?.sourceDocument && this.getState()?.sourceDocument !== this.snapshot.sourceDocument) {
            this.close();
            return;
        }
        const payload = {
            action,
            range: this.snapshot?.selectionRange ? { ...this.snapshot.selectionRange } : null,
            anchor: this.anchor || this.trigger,
            ...(targetLanguage ? { targetLanguage } : {}),
        };
        this.close();
        this.onAction(payload);
    }

    /** 将菜单右对齐到 AI 按钮，并限制在窗口边界内。 */
    position() {
        const rect = (this.anchor || this.trigger).getBoundingClientRect();
        positionMenu(this.panel, rect.right - this.panel.offsetWidth, rect.bottom + 4);
    }

    /** 关闭菜单并清理本次选区快照。 */
    close() {
        if (!this.isOpen) return;
        this.isOpen = false;
        this.snapshot = null;
        this.panel.classList.remove('is-open');
        this.trigger.classList.remove('toolbar-button--active');
    }

    /** 销毁菜单及全部事件监听。 */
    destroy() {
        this.close();
        this.itemCleanups?.forEach(cleanup => cleanup?.());
        this.cleanups.forEach(cleanup => cleanup?.());
        document.removeEventListener('mousedown', this.onDocumentPointer, true);
        document.removeEventListener('keydown', this.onKeydown, true);
        window.removeEventListener('resize', this.onViewportChange);
        window.removeEventListener('scroll', this.onViewportChange, true);
        this.panel?.remove();
        this.trigger?.remove();
    }
}
