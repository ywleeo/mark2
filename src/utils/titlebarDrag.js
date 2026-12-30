/**
 * macOS 优先交给 Tauri 的 data-tauri-drag-region 处理按下与双击。
 * 正常的系统拖动由窗口接管。仅当 WebView 仍收到连续的按住移动、
 * 且指针相对窗口偏移而窗口原点未变时，按屏幕坐标补上移动。
 */
export function setupTitlebarDrag(bar, appWindow, move, host = window) {
    let drag = null;

    function end() {
        if (drag?.frame != null) host.cancelAnimationFrame(drag.frame);
        if (drag && bar.hasPointerCapture?.(drag.pointer)) bar.releasePointerCapture(drag.pointer);
        drag = null;
    }

    function down(event) {
        if (event.button !== 0 || !event.isPrimary || event.pointerType !== 'mouse'
            || !event.target.matches('[data-tauri-drag-region]')) return;
        end();
        drag = {
            pointer: event.pointerId,
            x: event.screenX, y: event.screenY,
            clientX: event.clientX, clientY: event.clientY,
            windowX: host.screenX, windowY: host.screenY,
        };
    }

    function fail(state, error) {
        if (state !== drag) return;
        end();
        console.warn('[Titlebar] Window drag failed', error);
    }

    function schedule(state) {
        if (state.frame != null || state.pending) return;
        state.frame = host.requestAnimationFrame(() => {
            state.frame = null;
            if (state !== drag) return;
            const { dx, dy, origin, scale } = state;
            state.pending = true;
            move(origin.x + Math.round(dx * scale), origin.y + Math.round(dy * scale))
                .then(() => {
                    state.pending = false;
                    if (state === drag && (dx !== state.dx || dy !== state.dy)) schedule(state);
                }).catch(error => fail(state, error));
        });
    }

    function track(event) {
        const state = drag;
        if (!state || state.pointer !== event.pointerId) return;
        if (!(event.buttons & 1)) return end();
        state.dx = event.screenX - state.x;
        state.dy = event.screenY - state.y;
        if (state.origin) return schedule(state);

        // 若系统已移动窗口，屏幕位移和窗口内位移会不同，绝不再移动一次。
        const localX = event.clientX - state.clientX;
        const localY = event.clientY - state.clientY;
        if (host.screenX !== state.windowX || host.screenY !== state.windowY
            || Math.abs(localX - state.dx) > 1 || Math.abs(localY - state.dy) > 1) return end();
        if (state.checking || Math.hypot(localX, localY) < 4) return;
        state.checking = true;
        Promise.all([appWindow.outerPosition(), appWindow.scaleFactor(), appWindow.isFullscreen()])
            .then(([origin, scale, fullscreen]) => {
                if (state !== drag) return;
                if (fullscreen || host.screenX !== state.windowX || host.screenY !== state.windowY) return end();
                // 仅在系统没有接手时捕获，避免快速拖动离开顶栏就丢失手势。
                bar.setPointerCapture?.(state.pointer);
                state.origin = origin;
                state.scale = scale;
                schedule(state);
            }).catch(error => fail(state, error));
    }

    const listeners = [
        [bar, 'pointerdown', down], [host, 'pointermove', track],
        [host, 'pointerup', end], [host, 'pointercancel', end], [host, 'blur', end],
    ];
    for (const [target, type, handler] of listeners) target.addEventListener(type, handler, true);
    return () => {
        end();
        for (const [target, type, handler] of listeners) target.removeEventListener(type, handler, true);
    };
}
