import { badgeText } from './badge_ui_text.mjs?v=20260917-simple-1';
import { app } from '/scripts/app.js';
import { syncBadgeMediaScope87 } from './badge_media_scope_87.mjs';
import { isBadge87 } from './badge_execution_87_model.mjs?v=20261119-model-matching';
import { getRootGraphSafely } from './app_mode_bypass_model.mjs?v=20260911-88-1';
import { stageSnapshot, stageNodeIds } from './badge_generation_model.mjs?v=20261119-model-matching';
import { APPLY_ITEM, PROTOTYPE_PROPERTY, createPrototypeQueueHandler,
    isBadgePrototype, isSamePrototype, prototypeSnapshot, simulateRun } from './badge_app_prototype_model.mjs?v=20260916-content-1';

// An opt-in adapter. Existing workflows always delegate to ComfyUI unchanged.
import { captureGenerationHistory, generationLoadIdentity, markGenerationGraphLoaded, migrateInitialCount, workflowRunOwner } from './generation_ui_model.mjs';
import { refinedBadge87 } from './badge_refinement_87.mjs?v=20261119-model-matching';

function migrateBuildCount(graph) {
    const generation = graph?.extra?.daelabBadgePrototypeV1?.generation;
    if (!isBadge87(graph) || refinedBadge87(graph) || !generation?.build) return;
    migrateInitialCount(graph, generation.build.count, value => {
        generation.build.count = value;
    }, (before, after) => app.extensionManager?.toast?.add?.({
        severity: 'info', life: 4500, summary: '徽章初次生成张数已从 ' + before + ' 调整为 ' + after + '，请保存工作流。',
    }), () => captureGenerationHistory(app, graph));
}

const INSTALL_KEY = Symbol.for('DAELAB.BadgeAppPrototype.v1');
const sessions = new WeakMap();
let banner = null;
let bannerGraph = null;
function session(graph) {
    const epoch = generationLoadIdentity(graph);
    const owner = isBadge87(graph) ? workflowRunOwner(app, graph) : graph;
    const existing = sessions.get(owner);
    if (!existing || existing.workflowId !== graph.id || (owner === graph && existing.epoch !== epoch)) sessions.set(owner, {
        epoch,
        workflowId: graph.id,
        phase: 'idle', preview: null, busy: false,
        message: badgeText("app_prototype.text_001"),
    });
    return sessions.get(owner);
}

function receiveResults(graph) {
    if (app.configuringGraph || getRootGraphSafely(app) !== graph) return;
    const stages = session(graph).stages;
    for (const state of Object.values(stages ?? {})) {
        const publish = state.pendingResult;
        if (!publish) continue;
        delete state.pendingResult;
        try {
            publish(graph, getPrototypeSession(graph, 'local'));
        } catch (error) {
            state.phase = 'error';
            state.message = error?.message || String(error);
        }
    }
}
function resetApply(graph) {
    if (!isBadgePrototype(graph)) return;
    graph.getNodeById(graph.extra[PROTOTYPE_PROPERTY].stateNodeId)
        ?.daelabBooleanHierarchyV1?.setItemValue(APPLY_ITEM, false);
}
function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}
export function getPrototypeSession(graph, stage) {
    const state = session(graph);
    if (!stage) return state;
    state.stages ??= {};
    return state.stages[stage] ??= { phase: 'idle', preview: null, busy: false, message: '' };
}
export async function run(graph, stage) {
    if (!isBadgePrototype(graph)) return;
    if (isBadge87(graph)) {
        receiveResults(graph);
        stage ||= document.querySelector(`[role="tablist"][aria-label=${JSON.stringify(badgeText("app_layout.text_005"))}] [role="tab"][aria-selected="true"]`)?.dataset.tabId;
        syncBadgeMediaScope87(graph, stage);
        const ids = ['build', 'local'].includes(stage) ? stageNodeIds(graph, stage) : stage === 'studio' ? [graph.extra.daelabBadgePrototypeV1.studioReferenceNodeId, 87] : [];
        for (const node of ids.map(id => graph.getNodeById(id)).filter(Boolean)) {
            for (const widget of node.widgets || []) widget.beforeQueued?.();
        }
        const epoch = generationLoadIdentity(graph);
        const { execute87 } = await import('./badge_execution_87.mjs?v=20261221-receipts');
        if (getRootGraphSafely(app) !== graph || generationLoadIdentity(graph) !== epoch) return;
        return execute87(graph, stage, getPrototypeSession(graph, stage), app, nativeQueue, getPrototypeSession(graph, 'local'));
    }
    const workflowId = graph.id, epoch = generationLoadIdentity(graph);
    const state = getPrototypeSession(graph, stage);
    if (state.busy) return;
    // Flush deferred color/polygon values just as a real queue submission would.
    const nodes = stage ? stageNodeIds(graph, stage).map(id => graph.getNodeById(id)).filter(Boolean) : graph._nodes || [];
    for (const node of nodes) {
        for (const widget of node.widgets || []) widget.beforeQueued?.();
    }
    const takeSnapshot = () => stage ? stageSnapshot(graph, stage) : prototypeSnapshot(graph);
    const snapshot = takeSnapshot();
    state.busy = true;
    state.message = badgeText("app_prototype.text_004");
    sync();
    await new Promise(resolve => setTimeout(resolve, 400));
    // Never apply completion to a different workflow or a changed draft.
    if (!isSamePrototype(graph, workflowId) || generationLoadIdentity(graph) !== epoch) {
        state.busy = false;
        return;
    }
    if (getRootGraphSafely(app) !== graph || takeSnapshot().fingerprint !== snapshot.fingerprint) {
        state.busy = false;
        state.preview = null;
        state.phase = 'changed';
        state.message = badgeText("app_prototype.text_005");
        if (stage !== 'build') resetApply(graph);
    } else {
        Object.assign(state, simulateRun(state, snapshot), { busy: false });
        if (stage !== 'build' && state.resetApply) resetApply(graph);
    }
    sync();
}
function sync() {
    const graph = getRootGraphSafely(app);
    if (!app.configuringGraph) migrateBuildCount(graph);
    if (isBadgePrototype(graph) && isBadge87(graph)) receiveResults(graph);
    syncBadgeMediaScope87(graph);
    const root = document.querySelector('[data-testid="linear-widgets"]');
    if (!isBadgePrototype(graph) || !root) {
        banner?.remove(); banner = null; bannerGraph = null;
        return;
    }
    const buildTab = graph.extra?.daelabAppLayoutV1?.tabs?.find(t => t.id === 'build');
    if (buildTab && buildTab.title !== badgeText("app_prototype.text_006")) buildTab.title = badgeText("app_prototype.text_007");
    for (const [id, heading] of [[47,badgeText("app_prototype.text_008")],[49,badgeText("app_prototype.text_009")],[3,badgeText("app_prototype.text_010")]]) {
        const node = graph.getNodeById(id);
        if (node) {
            node.properties ??= {}; node.properties.daelab_app_heading = heading;
            const names = {47:'multi_color_mask_v1_panel',49:'badge_material_region_v1_panel',3:'badge_height_layer_v1_panel'};
            const widget = node.widgets?.find(w => w.name === names[id]);
            if (widget) widget.label = heading;
        }
    }
    if (isBadge87(graph)) {
        banner?.remove(); banner = null; bannerGraph = null;
        return;
    }
    const state = session(graph);
    const snapshot = prototypeSnapshot(graph);
    if (state.preview && state.preview !== snapshot.fingerprint) {
        state.preview = null;
        state.phase = 'changed';
        state.message = badgeText("app_prototype.text_011");
        resetApply(graph);
    }
    if (!banner?.isConnected || banner.parentElement !== root || bannerGraph !== graph) {
        banner?.remove();
        bannerGraph = graph;
        banner = document.createElement('section');
        banner.dataset.daelabBadgePrototype = '1';
        banner.style.cssText = 'border:1px solid #547982;border-radius:10px;padding:12px;margin:8px 0;background:#172c32;color:#e4f3f6;flex:none;font-size:13px;line-height:1.6';
        const heading = document.createElement('strong');
        heading.textContent = badgeText("app_prototype.text_012");
        const description = document.createElement('p');
        description.textContent = badgeText("app_prototype.text_013");
        description.style.margin = '4px 0 8px';
        const status = document.createElement('p');
        status.dataset.prototypeStatus = '1';
        status.setAttribute('role', 'status');
        status.style.margin = '4px 0 8px';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = badgeText("app_prototype.text_014");
        button.style.cssText = 'background:#aad9cf;color:#10272a;border:0;border-radius:6px;padding:7px 15px;cursor:pointer';
        button.addEventListener('click', () => void run(graph));
        banner.append(heading, description, status, button);
        root.prepend(banner);
    }
    banner.dataset.phase = state.phase;
    setText(banner.querySelector('[data-prototype-status]'), state.message);
    banner.querySelector('button').disabled = state.busy;
}
let nativeQueue;
export function getBadgeNativeQueue() { return nativeQueue; }
app.registerExtension({
    name: 'DAELAB.BadgeAppPrototype',
    afterConfigureGraph() {
        const graph = app.rootGraph;
        if (!graph) return;
        markGenerationGraphLoaded(graph, Boolean(app.extensionManager?.workflow?.activeWorkflow?.changeTracker?._restoringState));
        syncBadgeMediaScope87(getRootGraphSafely(app), 'build');
    },
    setup() {
        if (app[INSTALL_KEY]) return;
        app[INSTALL_KEY] = true;
        nativeQueue = app.queuePrompt;
        app.queuePrompt = createPrototypeQueueHandler(app.queuePrompt, () => getRootGraphSafely(app), run);
        setInterval(sync, 300);
    },
});
