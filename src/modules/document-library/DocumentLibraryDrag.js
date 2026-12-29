/** 处理文档目录的拖拽手势和落点，文档顺序由目录控制器提交。 */
export class DocumentLibraryDrag {
    /** 在列表上委托按下事件，让重绘后的条目自动支持拖拽。 */
    constructor(list, onFinish) {
        this.list = list;
        this.onFinish = onFinish;
        this.state = null;
        this.suppressActivation = false;
        this.onPointerDown = this.begin.bind(this);
        list.addEventListener('pointerdown', this.onPointerDown);
    }

    /** 按下只记录候选条目，超过阈值再进入拖拽，保留普通点击。 */
    begin(event) {
        if (!event.isPrimary || event.button !== 0) return;
        // 上一次手势可能只派发了 click，新的主键按下必须从当前条目重新开始。
        this.finish();
        this.suppressActivation = false;
        const row = event.target.closest('.document-library__entry')?.closest('[data-reorderable]');
        if (!row) return;

        const listeners = new AbortController();
        this.state = {
            row, listeners, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
            active: false, target: null, scrollFrame: null,
        };
        const options = { signal: listeners.signal, capture: true };
        window.addEventListener('pointermove', event => this.move(event), options);
        window.addEventListener('pointerup', event => this.release(event), options);
        window.addEventListener('pointercancel', event => {
            if (event.pointerId === this.state?.pointerId) this.finish();
        }, options);
        window.addEventListener('blur', () => this.finish(), { signal: listeners.signal });
        this.list.addEventListener('lostpointercapture', event => {
            if (this.state?.active && event.pointerId === this.state.pointerId) this.finish();
        }, options);
        window.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !this.state?.active) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            this.finish();
        }, options);
    }

    /** 拖动时捕获指针，根据条目的上下半区显示插入线。 */
    move(event) {
        const state = this.state;
        if (event.pointerId !== state?.pointerId) return;
        // 丢失 pointerup 后的悬停移动不能让旧条目进入拖拽或提交落点。
        if ((event.buttons & 1) === 0) {
            this.finish();
            return;
        }
        if (!state.active) {
            if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 5) return;
            this.list.setPointerCapture(state.pointerId);
            this.suppressActivation = state.active = true;
            this.list.classList.add('is-reordering');
            state.row.classList.add('is-drag-source');
        }
        event.preventDefault();
        state.x = event.clientX;
        state.y = event.clientY;
        this.updateTarget(state);
        this.scheduleScroll(state);
    }

    /** 命中真实可见条目，避免在列表外、临时草稿或其它视图上提交。 */
    updateTarget(state) {
        const hit = document.elementFromPoint(state.x, state.y);
        let row = hit?.closest('[data-reorderable]');
        if (!row && hit === this.list) {
            // 允许松手在最后一项下方的留白，以及行之间的窄间隙。
            const rows = this.list.querySelectorAll('[data-reorderable]');
            row = [...rows].find(item => item.getBoundingClientRect().bottom >= state.y) || rows[rows.length - 1];
        }
        state.target?.row.removeAttribute('data-drop-position');
        state.target = null;
        if (row?.parentElement !== this.list || row === state.row) return;

        const rect = row.getBoundingClientRect();
        const position = state.y < rect.top + rect.height / 2 ? 'before' : 'after';
        const neighbor = position === 'before' ? row.previousElementSibling : row.nextElementSibling;
        if (neighbor === state.row) return;
        row.dataset.dropPosition = position;
        state.target = { row, position };
    }

    /** 指针停在滚动边缘时继续滚动，使长列表也能拖到远处。 */
    scheduleScroll(state) {
        if (state.scrollFrame !== null) return;
        const scroller = this.list.closest?.('.classic-list') || this.list;
        const { left, right, top, bottom } = scroller.getBoundingClientRect();
        if (state.x < left || state.x > right || state.y < top || state.y > bottom) return;
        const edge = Math.min(30, (bottom - top) / 3);
        const direction = state.y < top + edge ? -1 : state.y > bottom - edge ? 1 : 0;
        if (!direction) return;
        state.scrollFrame = requestAnimationFrame(() => {
            state.scrollFrame = null;
            const previous = scroller.scrollTop;
            scroller.scrollTop += direction * 9;
            if (scroller.scrollTop !== previous) {
                this.updateTarget(state);
                this.scheduleScroll(state);
            }
        });
    }

    /** 抬手以最终指针位置重新核对落点，并消费拖拽产生的点击。 */
    release(event) {
        const state = this.state;
        if (event.pointerId !== state?.pointerId) return;
        if (state.active) {
            event.preventDefault();
            event.stopPropagation();
            state.x = event.clientX;
            state.y = event.clientY;
            this.updateTarget(state);
        }
        this.finish(state.target);
    }

    /** 拖拽结束或取消时回收所有临时监听和样式。 */
    finish(target = null) {
        const state = this.state;
        if (!state) return;
        this.state = null;
        state.listeners.abort();
        if (state.scrollFrame !== null) cancelAnimationFrame(state.scrollFrame);
        state.row.classList.remove('is-drag-source');
        state.target?.row.removeAttribute('data-drop-position');
        this.list.classList.remove('is-reordering');
        if (this.list.hasPointerCapture(state.pointerId)) this.list.releasePointerCapture(state.pointerId);
        const drop = target && { source: state.row.dataset.path, target: target.row.dataset.path,
            position: target.position };
        this.onFinish(drop);
    }

    /** 防止同一手势在拖拽结束后又触发打开或移除，键盘激活仍可用。 */
    blocksActivation(event) {
        const isKeyboardClick = event.type === 'click' && event.detail === 0;
        return this.suppressActivation && !isKeyboardClick;
    }

    /** 视图销毁时解除委托监听。 */
    destroy() {
        this.finish();
        this.list.removeEventListener('pointerdown', this.onPointerDown);
    }
}
