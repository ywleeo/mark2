/** 写作灵感的活动状态只由实际模型输出驱动。 */

/** 跟踪输出间隔，停顿后若继续收到输出则恢复活动。 */
export function trackWritingIdeasActivity(onChange, idleMs = 12_000) {
    let state = 'waiting';
    let timer;
    let stopped = false;

    /** 仅在状态变化时更新面板，避免重复播报和重新启动动画。 */
    const update = next => {
        if (next === state) return;
        state = next;
        onChange(next);
    };

    /** 每次有真实输出，从最后一个片段重新计算静默间隔。 */
    const scheduleQuiet = () => {
        clearTimeout(timer);
        timer = setTimeout(() => update('quiet'), idleMs);
    };

    scheduleQuiet();
    return {
        /** 从等待或停顿进入输出状态。 */
        receive() {
            if (stopped) return;
            update('streaming');
            scheduleQuiet();
        },
        /** 结束或关闭面板后不再接收后续活动。 */
        stop() {
            stopped = true;
            clearTimeout(timer);
        },
    };
}
