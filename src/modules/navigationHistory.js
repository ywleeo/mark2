/**
 * 文档导航历史（浏览器式后退 / 前进）。Classic 主栏共用访问栈，
 * Editorial 使用独立的 shared-preview 栈，另保留按路径分组的接口。
 *
 * - toolbarController 在文档切换时调用 setActiveLane + record
 * - file tab 因跟链接跳转 / 重命名导致路径变化时，由 navigationController /
 *   fileMenuActions 调 rekeyLane 把车道随 tab 迁移
 * - 实际跳转交给 navigationController 注入的 navigator 执行，本模块不直接碰 fileTree
 */

// Classic 主栏包括未落盘文稿，独立于 Editorial 预览与旧版按文件分组的历史。
export const CLASSIC_HISTORY = Symbol('classic');
const MAX_ENTRIES = 100;

function createNavigationHistory() {
    // laneId -> { stack: Array<{ path, previewReturnPath }>, index, pendingPath }
    const lanes = new Map();
    let activeLaneId = null;
    let navigator = null;
    const listeners = new Set();

    function notify() {
        for (const fn of listeners) {
            try {
                fn();
            } catch (error) {
                console.error('[navigationHistory] listener 出错:', error);
            }
        }
    }

    function getLane(laneId, { create = false } = {}) {
        if (!laneId) return null;
        let lane = lanes.get(laneId);
        if (!lane && create) {
            lane = { stack: [], index: -1, pendingPath: null };
            lanes.set(laneId, lane);
        }
        return lane || null;
    }

    /** 同一标签内串行跳转，成功后才提交历史位置。 */
    async function navigate(step) {
        const lane = getLane(activeLaneId);
        if (!lane || lane.pendingPath || !navigator) return;
        const stack = lane.stack;
        const index = lane.index + step;
        if (index < 0 || index >= lane.stack.length) return;

        const entry = stack[index];
        lane.pendingPath = entry.path;
        try {
            const loaded = await navigator(entry.path, entry);
            if (loaded !== false && lane.stack === stack) lane.index = index;
        } catch (error) {
            console.error('[navigationHistory] 导航失败:', error);
        } finally {
            lane.pendingPath = null;
            notify();
        }
    }

    return {
        /**
         * 注入实际跳转实现（由 navigationController 提供）。
         * navigator(toPath) 负责在当前 active tab 内把文档切到 toPath。
         */
        setNavigator(fn) {
            navigator = typeof fn === 'function' ? fn : null;
        },

        /**
         * 切换当前 active 车道（tab 切换 / 文档切换时调用）。
         */
        setActiveLane(laneId) {
            const next = laneId || null;
            if (activeLaneId === next) return;
            activeLaneId = next;
            notify();
        },

        /**
         * 记录一次文档访问到当前车道。
         * 与车道指针一致的文档（后退 / 前进回到的、切 tab 切回来的）不重复记录；
         * 从车道中段发起新导航时，会截断 forward 部分。
         */
        record(path, { previewReturnPath = null } = {}) {
            if (!path || (activeLaneId !== CLASSIC_HISTORY && path.startsWith('untitled://'))) return;
            if (!activeLaneId) return;
            const lane = getLane(activeLaneId, { create: true });
            if (lane.pendingPath === path) return;
            const current = lane.stack[lane.index];
            if (current?.path === path) {
                current.previewReturnPath = previewReturnPath;
                return;
            }

            lane.stack = lane.stack.slice(0, lane.index + 1);
            // 切换皮肤后的新历史位置也能从当前预览返回到来源。
            if (!current && previewReturnPath && previewReturnPath !== path) {
                lane.stack.push({ path: previewReturnPath, previewReturnPath: null });
            }
            lane.stack.push({ path, previewReturnPath });
            if (lane.stack.length > MAX_ENTRIES) {
                lane.stack = lane.stack.slice(lane.stack.length - MAX_ENTRIES);
            }
            lane.index = lane.stack.length - 1;
            notify();
        },

        /** 快速切换优先展示最近实际访问过的文稿，不计入前进分支。 */
        classicVisits() {
            const lane = lanes.get(CLASSIC_HISTORY);
            return lane ? [...new Set(lane.stack.slice(0, lane.index + 1).reverse().map(entry => entry.path))] : [];
        },

        /** 真正改名（含另存草稿）时保留访问位置，跟随链接更换预览时保留原路径。 */
        renameClassicPath(oldPath, newPath) {
            const lane = lanes.get(CLASSIC_HISTORY);
            if (!lane) return;
            for (const entry of lane.stack) {
                if (entry.path === oldPath) entry.path = newPath;
                if (entry.previewReturnPath === oldPath) entry.previewReturnPath = newPath;
            }
        },

        /**
         * 把一条车道改键。用于 file tab 路径变化（跟链接跳转 / 重命名），
         * 栈与指针原样保留，使导航历史随 tab 迁移。
         */
        rekeyLane(oldId, newId) {
            if (!oldId || !newId || oldId === newId) return;
            const lane = lanes.get(oldId);
            if (!lane) return;
            lanes.delete(oldId);
            lanes.set(newId, lane);
            if (activeLaneId === oldId) activeLaneId = newId;
        },

        /**
         * 丢弃一条车道（tab 关闭时调用）。
         */
        dropLane(laneId) {
            const classic = lanes.get(CLASSIC_HISTORY);
            if (classic && classic.stack.some(entry => entry.path === laneId)) {
                // 删除已关闭文稿并合并相邻重复项，防止后退重新打开已丢弃的草稿。
                const kept = [];
                let cursor = -1;
                classic.stack.forEach((entry, i) => {
                    if (entry.path !== laneId && kept.at(-1)?.path !== entry.path) kept.push(entry);
                    if (i === classic.index) cursor = kept.length - 1;
                });
                classic.stack = kept;
                classic.index = Math.max(0, cursor);
                if (!kept.length) lanes.delete(CLASSIC_HISTORY);
                notify();
            }
            if (!laneId || !lanes.has(laneId)) return;
            lanes.delete(laneId);
            if (activeLaneId === laneId) activeLaneId = null;
            notify();
        },

        /** 当前标签是否可以后退。 */
        canGoBack() {
            const lane = getLane(activeLaneId);
            return Boolean(lane) && lane.index > 0;
        },

        /** 当前标签是否可以前进。 */
        canGoForward() {
            const lane = getLane(activeLaneId);
            return Boolean(lane) && lane.index < lane.stack.length - 1;
        },

        /** 后退到当前标签访问过的上一个文件。 */
        goBack() {
            return navigate(-1);
        },

        /** 前进到当前标签访问过的下一个文件。 */
        goForward() {
            return navigate(1);
        },

        /**
         * 订阅历史变化，返回取消订阅函数。
         */
        onChange(fn) {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
    };
}

export const navigationHistory = createNavigationHistory();
