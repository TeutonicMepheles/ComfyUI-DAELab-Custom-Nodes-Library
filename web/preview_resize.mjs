import { changeGenerationGraph, generationUiState } from './generation_ui_model.mjs';

export function previewHeightSetting(graph, key, captureHistory) {
    const read = () => graph.extra?.daelabGenerationUiV1?.previewHeights?.[key];
    return {
        read,
        save(height) {
            if ((read() ?? null) === height) return;
            changeGenerationGraph(graph, () => {
                const heights = generationUiState(graph).previewHeights ??= {};
                if (height === null) delete heights[key];
                else heights[key] = height;
            }, captureHistory);
        },
    };
}

export function attachPreviewResize(frame, {
    label, live, setting, parent, observe, limits, minHeight = 96, defaultHeight = () => null, onResize,
}) {
    const bar = document.createElement('div');
    bar.className = 'cnl-preview-resize';
    bar.tabIndex = 0;
    bar.setAttribute('role', 'separator');
    bar.setAttribute('aria-orientation', 'horizontal');
    bar.setAttribute('aria-label', label);
    bar.title = '拖动调整高度 · 方向键微调 · 双击恢复默认';
    if (parent) parent.append(bar);
    else frame.after(bar);

    const events = new AbortController();
    const { signal } = events;
    let drag;
    const zoom = () => frame.currentCSSZoom || 1;
    const measuredHeight = () => frame.getBoundingClientRect().height / zoom();
    const bounds = () => {
        if (limits) return limits(zoom());
        const max = Math.max(80, Math.floor(innerHeight * .8 / zoom()));
        return { min: Math.min(minHeight, max), max };
    };
    const clamp = (value, { min, max }) => Math.round(Math.max(min, Math.min(max, value)));

    function render() {
        if (!live() || !bar.isConnected || !frame.getClientRects().length) return;
        const range = bounds();
        const stored = drag?.height ?? setting.read();
        const desired = Number.isFinite(stored) ? stored : defaultHeight(zoom());
        if (desired === null) {
            frame.removeAttribute('data-cnl-preview-sized');
            frame.style.removeProperty('--cnl-preview-height');
        } else {
            frame.toggleAttribute('data-cnl-preview-sized', true);
            frame.style.setProperty('--cnl-preview-height', clamp(desired, range) + 'px');
        }
        const height = Math.round(measuredHeight());
        bar.setAttribute('aria-valuemin', String(Math.min(range.min, height)));
        bar.setAttribute('aria-valuemax', String(Math.max(range.max, height)));
        bar.setAttribute('aria-valuenow', String(height));
        bar.setAttribute('aria-valuetext', height + ' 像素');
        onResize?.();
    }

    function finish(cancel = false) {
        if (!drag) return;
        const { id, height } = drag;
        drag = undefined;
        delete bar.dataset.dragging;
        if (bar.hasPointerCapture(id)) bar.releasePointerCapture(id);
        if (!cancel && height !== undefined && live()) setting.save(height);
        render();
    }

    bar.addEventListener('pointerdown', event => {
        if (event.button !== 0 || drag || !live()) return;
        event.preventDefault();
        bar.focus({ preventScroll: true });
        drag = { id: event.pointerId, y: event.clientY, initial: measuredHeight(), zoom: zoom() };
        bar.setPointerCapture(event.pointerId);
        bar.dataset.dragging = 'true';
    }, { signal });
    bar.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId) return;
        drag.height = clamp(drag.initial + (event.clientY - drag.y) / drag.zoom, bounds());
        render();
    }, { signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        bar.addEventListener(type, event => {
            if (drag?.id === event.pointerId) finish(type !== 'pointerup');
        }, { signal });
    }
    bar.addEventListener('dblclick', () => {
        if (live()) setting.save(null);
        render();
    }, { signal });
    bar.addEventListener('keydown', event => {
        if (event.key === 'Escape' && drag) {
            event.stopPropagation();
            finish(true);
            return;
        }
        if (!live() || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const range = bounds();
        const step = (event.key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 30 : 10);
        setting.save(clamp(event.key === 'Home' ? range.min :
            event.key === 'End' ? range.max : measuredHeight() + step, range));
        render();
    }, { signal });

    const observer = new ResizeObserver(render);
    observer.observe(frame);
    if (observe) observer.observe(observe);
    globalThis.addEventListener('resize', render, { signal });
    render();
    return {
        bar, update: render,
        dispose() {
            events.abort();
            observer.disconnect();
            finish(true);
            bar.remove();
            frame.removeAttribute('data-cnl-preview-sized');
            frame.style.removeProperty('--cnl-preview-height');
        },
    };
}
