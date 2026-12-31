/** 菜单和工具面板共享同一套视口边距及键盘顺序。 */
export const menuInset = 8;

export function positionMenu(menu, x, y) {
    const clamp = (value, max) => Math.max(menuInset, Math.min(value, max - menuInset));
    menu.style.left = clamp(x, innerWidth - menu.offsetWidth) + 'px';
    menu.style.top = clamp(y, innerHeight - menu.offsetHeight) + 'px';
}

export function nextMenuButton(buttons, current, key) {
    const items = [...buttons].filter(button => !button.disabled && !button.hidden && button.style.display !== 'none');
    if (!items.length) return;
    if (key === 'Home') return items[0];
    if (key === 'End') return items.at(-1);
    const i = items.indexOf(current);
    if (key === 'ArrowDown') return items[(i + 1) % items.length];
    if (key === 'ArrowUp') return items[i <= 0 ? items.length - 1 : i - 1];
}

export function handleMenuKey(event, panel, close) {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape') close();
    else {
        const next = nextMenuButton(panel.querySelectorAll('button'), document.activeElement, event.key);
        if (!next) return;
        next.focus();
    }
    event.preventDefault();
    event.stopPropagation();
}

/** 只对二级菜单做延时悬停，触摸、轻点和键盘直接打开。 */
export function createMenuBranches(panel) {
    const branches = new Map();
    let active, timer;
    function hide(refocus = false) {
        clearTimeout(timer);
        if (!active) return;
        const { button, menu } = active;
        active = null;
        button.setAttribute('aria-expanded', 'false');
        menu.hidden = true;
        panel.classList.toggle('branch-in-place', false);
        if (refocus) button.focus({ preventScroll: true });
    }
    function show(branch, focus = false) {
        hide();
        active = branch;
        const { button, menu, back } = branch;
        button.setAttribute('aria-expanded', 'true');
        menu.hidden = false;
        const root = panel.getBoundingClientRect();
        const row = button.getBoundingClientRect();
        const right = root.right + menu.offsetWidth <= innerWidth - menuInset;
        const left = root.left - menu.offsetWidth;
        const compact = !right && left < menuInset;
        // 窄窗原位展开只响应主动操作，避免悬停时替换指针下的命令。
        if (compact && !focus) {
            hide();
            return;
        }
        panel.classList.toggle('branch-in-place', compact);
        if (back) back.hidden = !compact;
        positionMenu(menu, compact ? root.left : right ? root.right : left, compact ? root.top : row.top - 6);
        menu.scrollTop = 0;
        if (focus) nextMenuButton(menu.querySelectorAll('button'), back, 'ArrowDown')?.focus({ preventScroll: true });
    }
    function hover(button) {
        button.addEventListener('pointerenter', event => {
            if (event.pointerType === 'touch') return;
            clearTimeout(timer);
            const branch = branches.get(button);
            timer = setTimeout(() => branch ? show(branch) : hide(), active ? 200 : 165);
        });
    }
    function bind(button, menu, back) {
        const branch = { button, menu, back };
        branches.set(button, branch);
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        menu.addEventListener('pointerenter', () => clearTimeout(timer));
        return () => show(branch, true);
    }
    const leave = () => {
        clearTimeout(timer);
        if (active && !active.menu.contains(document.activeElement)) timer = setTimeout(hide, 220);
    };
    const scroll = () => hide();
    panel.addEventListener('pointerleave', leave);
    panel.addEventListener('scroll', scroll);
    return {
        bind, hover, hide,
        keydown(key) {
            const focused = document.activeElement;
            if (active && (key === 'Escape' || key === 'ArrowLeft')) {
                hide(true);
                return true;
            }
            if (key === 'ArrowRight' && branches.has(focused)) {
                show(branches.get(focused), true);
                return true;
            }
            const inBranch = active?.menu.contains(focused);
            const items = inBranch ? active.menu.querySelectorAll('button') : panel.querySelectorAll(':scope > button');
            const next = nextMenuButton(items, focused, key);
            if (!next) return false;
            if (!inBranch) hide();
            next.focus();
            return true;
        },
        dispose() {
            hide();
            panel.removeEventListener('pointerleave', leave);
            panel.removeEventListener('scroll', scroll);
        },
    };
}
