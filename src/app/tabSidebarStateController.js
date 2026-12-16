/**
 * 按文档保存一个侧栏的显隐状态。大纲跟随就绪的编辑器，AI 侧栏跟随活动标签，
 * 两者分别实例化，避免把视图暂时隐藏大纲当成用户手动关闭。
 *
 * @param {object} options - 侧栏状态读写器与初始文档
 * @param {string|null} [options.initialPath] - 已有侧栏状态的初始文档
 * @param {(path:string)=>boolean} [options.getOpen] - 离开时读取侧栏状态，大纲改用 remember 记录手动选择
 * @param {(path:string|null,open:boolean)=>void} options.setOpen - 应用文档状态
 * @param {(path:string)=>boolean} [options.getDefaultOpen] - 未手动选择时跟随的默认值
 */
export function createTabSidebarStateController(options) {
    const states = new Map();
    let activePath = options.initialPath || null;

    /** AI 侧栏还需要读取后台任务的逻辑状态。默认展开的大纲不写入标签状态。 */
    function capture() {
        if (activePath && options.getOpen) states.set(activePath, Boolean(options.getOpen(activePath)));
    }

    /** 只让没有手动选择的文档响应默认值变更。 */
    function refreshDefault() {
        if (activePath && !states.has(activePath)) {
            options.setOpen(activePath, Boolean(options.getDefaultOpen?.(activePath)));
        }
    }

    capture();
    return {
        refreshDefault,

        /** 仅在用户实际切换侧栏后调用，自动显隐不产生覆盖值。 */
        remember(open) {
            if (activePath) states.set(activePath, open);
        },

        /**
         * 优先恢复当前标签的手动选择，其余文档读取最新偏好。
         * @param {string|null} path - 新活动文档路径
         */
        activate(path) {
            const nextPath = path || null;
            if (nextPath === activePath) return;

            capture();
            activePath = nextPath;
            if (!activePath) {
                options.setOpen(null, false);
                return;
            }

            if (states.has(activePath)) options.setOpen(activePath, states.get(activePath));
            else refreshDefault();
        },

        /** 共享预览替换文档时没有 close 事件，清理已离开所有栏的选择。 */
        forgetClosed(isOpen) {
            for (const path of states.keys()) {
                if (!isOpen(path)) states.delete(path);
            }
        },

        /**
         * 文档 tab 关闭后丢弃其 UI 状态，避免日后重新打开时继承旧 tab 的侧栏状态。
         * @param {string} path - 已关闭文档路径
         */
        forget(path) {
            if (!path) return;
            states.delete(path);
            if (activePath === path) {
                activePath = null;
                options.setOpen(null, false);
            }
        },

        /**
         * 重命名不会创建新 tab，因此迁移旧路径状态并在活动文档上立即恢复。
         * @param {string} oldPath - 重命名前的路径
         * @param {string} newPath - 重命名后的路径
         */
        rename(oldPath, newPath) {
            if (!oldPath || !newPath || oldPath === newPath) return;
            if (activePath === oldPath) activePath = newPath;
            if (!states.has(oldPath)) return;
            const previousState = states.get(oldPath);
            states.delete(oldPath);
            states.set(newPath, previousState);
            if (activePath === newPath) options.setOpen(newPath, previousState);
        },
    };
}
