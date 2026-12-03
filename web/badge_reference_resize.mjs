import { badgeText } from './badge_ui_text.mjs?v=20260917-simple-1';
import { attachPreviewResize } from './preview_resize.mjs';
// Resize only the reference image; toolbars and configuration retain their own layout.
export function attachReferenceResize(root, workspace, frame, graph, live, reserveBelow = () => 120) {
    function limits(zoom) {
        const tabs = root.querySelector('[data-daelab-app-layout-owned="tabs"]');
        const chrome = (workspace.getBoundingClientRect().height - frame.getBoundingClientRect().height) / zoom;
        const available = root.clientHeight - (tabs?.getBoundingClientRect().height / zoom || 48) - chrome - reserveBelow() / zoom;
        const max = Math.max(80, Math.min(600, available));
        return { min: Math.min(120, max), max };
    }
    const state = graph.extra.daelabBadgePrototypeV1;
    function save(height) {
        if ((state.referenceImageHeight ?? null) === height) return;
        graph.beforeChange?.();
        if (height === null) delete state.referenceImageHeight;
        else state.referenceImageHeight = height;
        graph.afterChange?.();
    }
    const preview = attachPreviewResize(frame, {
        label: badgeText("reference_resize.text_001"), live, limits,
        setting: { read: () => Number(state.referenceImageHeight) || undefined, save },
        parent: workspace, observe: root,
        defaultHeight: zoom => innerHeight * .27 / zoom,
        onResize() {
            if (root.dataset.badgeRefinedUi) root.style.setProperty('--badge-reference-height', `${workspace.offsetHeight}px`);
        },
    });
    preview.bar.classList.add('badge-reference-resize');
    return {
        update: preview.update,
        dispose() {
            preview.dispose();
            root.style.removeProperty('--badge-reference-height');
        },
    };
}
