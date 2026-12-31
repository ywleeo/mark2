/**
 * 轻量自定义下拉组件。
 * 接管一个原生 <select> 元素：隐藏原生控件，渲染纯 DOM 的 trigger + panel，
 * 保持与 <select> 的值双向同步，form submit 读取 select.value 仍然有效。
 *
 * 目的：规避 WebView2 原生 <select> popup 无法响应 color-scheme 的平台差异。
 */
import { addClickHandler } from '../utils/PointerHelper.js';

let activeDropdown;
let nextDropdownId = 0;

/** 保留原生 select 的值，按需为候选项启用搜索。 */
export class Dropdown {
    static closeActive(owner) {
        if (activeDropdown && (!owner || owner.contains(activeDropdown.trigger))) activeDropdown.close();
    }

    /** 初始化视图和输入事件，search 仅用于提供本地化搜索提示。 */
    constructor(selectEl, { search = null } = {}) {
        this.select = selectEl;
        this.search = search;
        this._listId = `dropdown-list-${++nextDropdownId}`;
        this.isOpen = false;
        this._cleanups = [];
        this._optionCleanups = [];

        this._buildUI();
        this._rebuildPanel();
        this._bindEvents();
    }

    _buildUI() {
        this.select.style.display = 'none';
        this.select.tabIndex = -1;

        this.trigger = document.createElement('button');
        this.trigger.type = 'button';
        this.trigger.className = 'dropdown__trigger';
        for (const c of this.select.classList) {
            this.trigger.classList.add(c);
        }
        this.trigger.innerHTML = `
            <span class="dropdown__trigger-label"></span>
            <svg class="dropdown__arrow" width="12" height="12" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M6 8L10 12L14 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
        `;
        this.select.insertAdjacentElement('afterend', this.trigger);

        this.panel = document.createElement('div');
        this.panel.className = 'dropdown__panel';
        this.optionsList = document.createElement('div');
        this.optionsList.id = this._listId;
        this.optionsList.setAttribute('role', 'listbox');
        if (!this.search) this.trigger.setAttribute('role', 'combobox');
        const label = this.select.getAttribute('aria-label')
            || this.select.closest('label')?.querySelector('.settings-row__label, .settings-label')?.textContent;
        if (label) {
            this.trigger.setAttribute('aria-label', label);
            this.optionsList.setAttribute('aria-label', label);
        }
        this.trigger.setAttribute('aria-controls', this._listId);
        this.trigger.setAttribute('aria-expanded', 'false');
        this.trigger.setAttribute('aria-haspopup', 'listbox');
        if (this.search) this._buildSearch();
        // 选项不抢输入焦点，禁用行或空白处轻点后仍可用键盘浏览。
        this.optionsList.addEventListener('mousedown', event => event.preventDefault());
        this.optionsList.addEventListener('pointermove', event => {
            if (event.pointerType === 'touch') return;
            const option = event.target.closest('[role="option"]');
            if (option && option !== this._highlightedEl) this._setHighlight(option, false);
        });
        this.panel.appendChild(this.optionsList);
        if (this.emptyResult) this.panel.appendChild(this.emptyResult);
        this.shield = document.createElement('div');
        this.shield.className = 'dropdown__shield';
        this._cleanups.push(addClickHandler(this.shield, () => this.close(), { preventDefault: true }));
        document.body.appendChild(this.panel);
    }

    /** 搜索框持有焦点，通过 aria-activedescendant 指向高亮候选。 */
    _buildSearch() {
        this.panel.classList.add('dropdown__panel--searchable');
        this.searchInput = document.createElement('input');
        this.searchInput.type = 'text';
        this.searchInput.className = 'dropdown__search';
        this.searchInput.placeholder = this.search.placeholder;
        this.searchInput.autocomplete = 'off';
        this.searchInput.spellcheck = false;
        this.searchInput.setAttribute('aria-label', this.search.placeholder);
        this.searchInput.setAttribute('role', 'combobox');
        this.searchInput.setAttribute('aria-autocomplete', 'list');
        this.searchInput.setAttribute('aria-controls', this._listId);
        this.searchInput.setAttribute('aria-expanded', 'false');
        this.panel.appendChild(this.searchInput);

        this.emptyResult = document.createElement('div');
        this.emptyResult.className = 'dropdown__empty';
        this.emptyResult.setAttribute('role', 'status');
        this.emptyResult.textContent = this.search.empty;
        this.emptyResult.hidden = true;
    }

    _rebuildPanel() {
        for (const cleanup of this._optionCleanups) cleanup();
        this._optionCleanups = [];
        this._setHighlight(null);
        this.optionsList.replaceChildren();
        this._optionEls = [];
        this.trigger.disabled = this.select.disabled;

        for (const child of Array.from(this.select.children)) {
            if (child.tagName === 'OPTGROUP') {
                const group = document.createElement('div');
                group.className = 'dropdown__group';
                group.setAttribute('role', 'group');
                group.setAttribute('aria-label', child.label);
                const label = document.createElement('div');
                label.className = 'dropdown__group-label';
                label.textContent = child.label || '';
                group.appendChild(label);
                for (const opt of Array.from(child.children)) {
                    group.appendChild(this._makeOption(opt));
                }
                this.optionsList.appendChild(group);
            } else if (child.tagName === 'OPTION') {
                this.optionsList.appendChild(this._makeOption(child));
            }
        }
        this._syncTriggerLabel();
        if (this.searchInput && this.isOpen) this._filterOptions();
    }

    _makeOption(optionEl) {
        const el = document.createElement('div');
        el.className = 'dropdown__option';
        el.id = `${this._listId}-option-${this._optionEls.length}`;
        el.setAttribute('role', 'option');
        el.textContent = optionEl.textContent;
        el.dataset.value = optionEl.value;
        el.dataset.searchText = `${optionEl.textContent} ${optionEl.parentElement?.label || ''}`.toLowerCase();
        el.hidden = optionEl.hidden || optionEl.parentElement.hidden;
        if (el.hidden) el.dataset.excluded = 'true';
        if (optionEl.disabled || optionEl.parentElement.disabled) el.setAttribute('aria-disabled', 'true');
        const cleanup = addClickHandler(el, (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!el.hasAttribute('aria-disabled')) this._commit(el);
        });
        this._optionCleanups.push(cleanup);
        this._optionEls.push(el);
        return el;
    }

    _syncTriggerLabel() {
        const selected = this.select.options[this.select.selectedIndex];
        const labelEl = this.trigger.querySelector('.dropdown__trigger-label');
        labelEl.textContent = selected ? selected.textContent : '';
        for (const el of this._optionEls) {
            const selected = el.dataset.value === this.select.value;
            el.classList.toggle('is-selected', selected);
            el.setAttribute('aria-selected', String(selected));
        }
    }

    _commit(option) {
        this.close();
        const value = option.dataset.value;
        if (this.select.value === value) return;
        this.select.value = value;
        this.select.dispatchEvent(new Event('change', { bubbles: true }));
        this._syncTriggerLabel();
    }

    setValue(value) {
        const v = value == null ? '' : String(value);
        this.select.value = v;
        this._syncTriggerLabel();
    }

    refresh() {
        this._rebuildPanel();
    }

    _bindEvents() {
        const triggerCleanup = addClickHandler(this.trigger, (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.isOpen ? this.close() : this.open();
        });
        this._cleanups.push(triggerCleanup);

        // 点击外层 <label> 的文字区域也能打开下拉（原生 <label> click 无法触达隐藏的 select）
        const parentLabel = this.select.closest('label');
        if (parentLabel) {
            const labelCleanup = addClickHandler(parentLabel, (e) => {
                if (this.trigger.contains(e.target)) return;
                if (this.panel.contains(e.target)) return;
                e.preventDefault();
                this.isOpen ? this.close() : this.open();
            });
            this._cleanups.push(labelCleanup);
        }

        this._onKey = (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp';
            if (!this.isOpen) {
                if (arrow) {
                    e.preventDefault();
                    e.stopPropagation();
                    this.open(e.key === 'ArrowDown' ? 1 : -1);
                }
                return;
            }
            if (e.key === 'Tab') {
                // 从触发器继续原表单的 Tab 顺序，外层对话框仍可处理边界。
                this.close();
                return;
            }
            const confirm = e.key === 'Enter' || (!this.searchInput && e.key === ' ');
            const edge = !this.searchInput && (e.key === 'Home' || e.key === 'End');
            if (!arrow && !edge && !confirm && e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') this.close();
            else if (arrow) this._moveHighlight(e.key === 'ArrowDown' ? 1 : -1);
            else if (edge) this._setHighlight(this._available().at(e.key === 'Home' ? 0 : -1));
            else if (this._highlightedEl) this._commit(this._highlightedEl);
        };
        this._onScroll = (e) => {
            if (!this.isOpen) return;
            if (this.panel.contains(e.target) || !e.target.contains?.(this.trigger)) return;
            // 焦点移入时，父容器滚动通知可能晚于打开事件；只在锚点离开可视区后关闭。
            const anchor = this.trigger.getBoundingClientRect();
            const bounds = e.target.getBoundingClientRect?.() || { top: 0, bottom: innerHeight };
            if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) this.close();
            else this._positionPanel();
        };
        this._onResize = () => this._positionPanel();

        this._keyTargets = this.searchInput ? [this.trigger, this.searchInput] : [this.trigger];
        for (const target of this._keyTargets) target.addEventListener('keydown', this._onKey);
        if (this.searchInput) {
            this._onSearchInput = (event) => {
                if (!event.isComposing) this._filterOptions();
            };
            this.searchInput.addEventListener('input', this._onSearchInput);
            this.searchInput.addEventListener('compositionend', this._onSearchInput);
        }
    }

    /** 按选项和分组名称逐词匹配，隐藏空分组和不再匹配的候选。 */
    _filterOptions() {
        const terms = this.searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        for (const option of this._optionEls) {
            option.hidden = option.dataset.excluded === 'true' || terms.length > 0 && (!option.dataset.value
                || !terms.every(term => option.dataset.searchText.includes(term)));
        }
        for (const group of this.optionsList.querySelectorAll('.dropdown__group')) {
            group.hidden = !group.querySelector('.dropdown__option:not([hidden])');
        }
        const first = this._optionEls.find(option => !option.hidden && !option.hasAttribute('aria-disabled'));
        this.emptyResult.hidden = Boolean(first);
        this._positionPanel();
        this.optionsList.scrollTop = 0;
        this._setHighlight(terms.length ? first : this._optionEls.find(option => option.classList.contains('is-selected')));
    }

    _available() {
        return this._optionEls.filter(option => !option.hidden && !option.hasAttribute('aria-disabled'));
    }

    _moveHighlight(dir) {
        const options = this._available();
        if (!options.length) return;
        const currentIndex = options.indexOf(this._highlightedEl);
        const nextIndex = currentIndex === -1
            ? (dir > 0 ? 0 : options.length - 1)
            : (currentIndex + dir + options.length) % options.length;
        this._setHighlight(options[nextIndex]);
    }

    _setHighlight(el, reveal = true) {
        if (this._highlightedEl) {
            this._highlightedEl.classList.remove('is-highlighted');
        }
        this._highlightedEl = el && !el.hidden && !el.hasAttribute('aria-disabled') ? el : null;
        const owner = this.searchInput || this.trigger;
        owner.removeAttribute('aria-activedescendant');
        if (this._highlightedEl) {
            el.classList.add('is-highlighted');
            owner.setAttribute('aria-activedescendant', el.id);
            if (reveal) this._revealOption(el);
        }
    }

    /** 只滚动候选列表，保持搜索栏及下拉框锚点不动。 */
    _revealOption(option) {
        const list = this.optionsList;
        const viewport = list.getBoundingClientRect();
        const row = option.getBoundingClientRect();
        if (row.top < viewport.top) {
            list.scrollTop += row.top - viewport.top;
        } else if (row.bottom > viewport.bottom) {
            list.scrollTop += row.bottom - viewport.bottom;
        }
    }

    /** 在触发按钮两侧取可用空间，把搜索框和列表都限制在窗口内。 */
    _positionPanel() {
        const rect = this.trigger.getBoundingClientRect();
        const margin = 8;
        const gap = 4;
        const above = rect.top - gap - margin;
        const below = window.innerHeight - rect.bottom - gap - margin;
        this.panel.style.minWidth = `${Math.max(0, Math.min(rect.width, window.innerWidth - 2 * margin))}px`;
        this.panel.style.maxHeight = '';
        const preferredHeight = this.panel.offsetHeight;
        const openUp = below < preferredHeight && above > below;
        this.panel.style.maxHeight = `${Math.max(0, Math.min(preferredHeight, openUp ? above : below))}px`;
        const left = Math.max(margin, Math.min(rect.left, window.innerWidth - this.panel.offsetWidth - margin));
        this.panel.style.left = `${left}px`;
        this.panel.style.top = `${openUp ? rect.top - this.panel.offsetHeight - gap : rect.bottom + gap}px`;
    }

    open(direction = null) {
        if (this.isOpen || this.trigger.disabled || this.select.disabled) return;
        Dropdown.closeActive();
        activeDropdown = this;
        this.isOpen = true;
        window.addEventListener('resize', this._onResize);
        window.addEventListener('scroll', this._onScroll, true);
        this.panel.before(this.shield);
        this.trigger.focus({ preventScroll: true });
        this.panel.classList.add('is-open');
        this.trigger.classList.add('is-open');
        this.trigger.setAttribute('aria-expanded', 'true');
        if (this.searchInput) {
            this.searchInput.value = '';
            this.searchInput.setAttribute('aria-expanded', 'true');
            this._filterOptions();
            this.searchInput.focus({ preventScroll: true });
        } else {
            this._positionPanel();
            this._setHighlight(this._optionEls.find(el => el.classList.contains('is-selected')));
        }
        if (direction !== null) this._moveHighlight(direction);
    }

    close() {
        if (!this.isOpen) return;
        this.isOpen = false;
        activeDropdown = null;
        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('scroll', this._onScroll, true);
        this.shield.remove();
        this.panel.classList.remove('is-open');
        this.trigger.classList.remove('is-open');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.searchInput?.setAttribute('aria-expanded', 'false');
        this._setHighlight(null);
        this.trigger.focus({ preventScroll: true });
    }

    destroy() {
        this.close();
        for (const cleanup of this._cleanups) {
            if (typeof cleanup === 'function') cleanup();
        }
        this._cleanups = [];
        for (const cleanup of this._optionCleanups) cleanup();
        this._optionCleanups = [];
        for (const target of this._keyTargets) target.removeEventListener('keydown', this._onKey);
        this.searchInput?.removeEventListener('input', this._onSearchInput);
        this.searchInput?.removeEventListener('compositionend', this._onSearchInput);
        if (this.trigger && this.trigger.parentElement) {
            this.trigger.remove();
        }
        if (this.panel && this.panel.parentElement) {
            this.panel.remove();
        }
        if (this.select) {
            this.select.style.display = '';
            this.select.tabIndex = 0;
        }
    }
}
