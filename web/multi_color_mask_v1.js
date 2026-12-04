import { badgeText } from './badge_ui_text.mjs?v=20260917-simple-1';
import { app } from "/scripts/app.js";
import { applyCompactGroupSelection, compactInputStyle } from "./compact_color_group_controls.mjs";
import { createMaskGroupList, createMaskGroupRow, createMaskGroupToolbar, styleMaskGroupPanel } from "./mask_color_group_list.mjs";
import { stopCanvasPropagation } from "./list_editor_controls.mjs?v=20260901-1";
import {
    MAX_MASK_V1_GROUPS,
    MULTI_COLOR_MASK_V1_PANEL_WIDGET_NAME,
    addMaskGroupAfter,
    collapseMultiColorMaskV1Inputs,
    encodeMaskV1Config,
    formatMaskOutputChoice,
    getMultiColorMaskV1PanelHeight,
    maskOutputChoices,
    normalizeMaskV1Config,
    removeSelectedMaskGroup,
    resolveSelectedMaskGroupId,
    setMaskOutput,
    updateMaskGroup,
} from "./multi_color_mask_v1_model.mjs?v=20260901-1";

const NODE_TYPE = "DAELabMultiColorMaskV1";
const CONFIG_PROPERTY = "multi_color_mask_v1_config";
const CONFIG_WIDGET_NAME = "config_json";
const WIDTH_PROPERTY = "multi_color_mask_v1_width";
const DEFAULT_WIDTH = 390;
const MIN_WIDTH = 340;
const UI_VERSION = "20260904-prompt-config-1";
const APP_HEADING_PROPERTY = "daelab_app_heading";
const OWNED_WIDGET_PROPERTY = "__daelabMultiColorMaskV1Panel";

function chainCallback(object, property, callback) {
    const original = object[property];
    object[property] = function () {
        const result = original?.apply(this, arguments);
        callback?.apply(this, arguments);
        return result;
    };
}

function graphTransaction(node, callback) {
    const graph = node.graph;
    graph?.beforeChange?.();
    try {
        callback();
        if (graph && typeof graph._version === "number") graph._version += 1;
    } finally {
        graph?.afterChange?.();
    }
}

function getConfig(node) {
    node.properties ||= {};
    const config = normalizeMaskV1Config(node.properties[CONFIG_PROPERTY]);
    node.properties[CONFIG_PROPERTY] = encodeMaskV1Config(config);
    return config;
}

function syncPromptConfigWidget(node, encoded) {
    const widget = node.widgets?.find((candidate) => candidate.name === CONFIG_WIDGET_NAME);
    if (!widget) return;
    widget.value = encoded;
    widget.options ||= {};
    widget.options.advanced = true;
    widget.options.serialize = true;
    widget.serialize = true;
    widget.hidden = true;
    widget.origType ||= widget.type;
    widget.origComputeSize ||= widget.computeSize;
    widget.type = "converted-widget";
    widget.computeSize = () => [0, -4];
    widget.computeLayoutSize = () => ({ minHeight: 0, maxHeight: 0, minWidth: 0 });
    widget.draw = () => {};
    widget.serializeValue = () => node.properties?.[CONFIG_PROPERTY] || widget.value;
    for (const element of [widget.element, widget.inputEl]) {
        if (!element?.style) continue;
        element.style.display = "none";
        element.style.visibility = "hidden";
    }
}

function storeConfig(node, value, { notify = true } = {}) {
    const config = normalizeMaskV1Config(value);
    const encoded = encodeMaskV1Config(config);
    node.properties ||= {};
    const previous = node.properties[CONFIG_PROPERTY];
    node.properties[CONFIG_PROPERTY] = encoded;
    syncPromptConfigWidget(node, encoded);
    if (notify && previous !== encoded) {
        node.onWidgetChanged?.(
            MULTI_COLOR_MASK_V1_PANEL_WIDGET_NAME,
            encoded,
            previous,
            node._multiColorMaskV1Panel?.widget,
        );
    }
    return config;
}

function normalizeAppModeInputs(node) {
    const graph = app.rootGraph;
    const data = graph?.extra?.linearData;
    if (!Array.isArray(data?.inputs) || graph.getNodeById?.(node.id) !== node) return false;
    const result = collapseMultiColorMaskV1Inputs(data.inputs, node.id);
    if (!result.changed) return false;
    graph.extra.linearData = { ...data, inputs: result.inputs };
    return true;
}

function syncOutputLabel(node, output) {
    const socket = node.outputs?.[0];
    if (!socket) return;
    socket.name = "mask";
    socket.type = "MASK";
    socket.label = output === "combined_mask" ? "combined_mask" : output;
    socket.localized_name = socket.label;
}

function applyNodeSize(node, size) {
    if (typeof node.setSize === "function") node.setSize(size);
    else node.size = size;
}

function fitNodeToMinimum(node) {
    if (!node?._multiColorMaskV1Panel?.widget) return;
    const savedWidth = Number(node.properties?.[WIDTH_PROPERTY]);
    const currentWidth = Number(node.size?.[0]);
    const width = Number.isFinite(savedWidth) && savedWidth >= MIN_WIDTH
        ? savedWidth
        : Math.max(DEFAULT_WIDTH, Number.isFinite(currentWidth) ? currentWidth : 0);
    const fallbackHeight = getMultiColorMaskV1PanelHeight(getConfig(node).groups.length) + 90;

    node._multiColorMaskV1AutoSizing = true;
    try {
        applyNodeSize(node, [width, 1]);
        node.arrange?.();
        const measured = Number(node.computeSize?.()?.[1]);
        applyNodeSize(node, [
            width,
            Number.isFinite(measured) && measured > 1 ? measured : fallbackHeight,
        ]);
    } finally {
        node._multiColorMaskV1AutoSizing = false;
    }
}

function scheduleFit(node) {
    if (node._multiColorMaskV1FitFrame != null) return;
    const schedule = globalThis.requestAnimationFrame ?? ((callback) => setTimeout(callback, 0));
    node._multiColorMaskV1FitFrame = schedule(() => {
        node._multiColorMaskV1FitFrame = null;
        fitNodeToMinimum(node);
        node.setDirtyCanvas?.(true, true);
        node.graph?.setDirtyCanvas?.(true, true);
        app.canvas?.setDirty?.(true, true);
    });
}

function commitConfig(node, config, { selectedId = null, render = false, fit = false } = {}) {
    graphTransaction(node, () => {
        const stored = storeConfig(node, config);
        node._multiColorMaskV1SelectedId = resolveSelectedMaskGroupId(
            stored,
            selectedId ?? node._multiColorMaskV1SelectedId,
        );
        syncOutputLabel(node, stored.output);
        if (render) renderPanel(node);
        if (fit) scheduleFit(node);
    });
    node.setDirtyCanvas?.(true, true);
    node.graph?.setDirtyCanvas?.(true, true);
    app.canvas?.setDirty?.(true, true);
    app.rootGraph?.events?.dispatchEvent?.(new Event("configured"));
}

function setSelectedGroup(node, groupId) {
    const config = getConfig(node);
    node._multiColorMaskV1SelectedId = resolveSelectedMaskGroupId(config, groupId);
    applyCompactGroupSelection(
        node._multiColorMaskV1Panel?.element,
        node._multiColorMaskV1SelectedId,
    );
}

function createToolbar(node, config, selectedId) {
    const controls = createMaskGroupToolbar({
        addLabel: badgeText("multi_color_mask_v1.text_005"),
        removeLabel: badgeText("multi_color_mask_v1.text_006"),
        onAdd() {
            const result = addMaskGroupAfter(getConfig(node), node._multiColorMaskV1SelectedId);
            commitConfig(node, result.config, { selectedId: result.selectedId, render: true, fit: true });
        },
        onRemove() {
            const result = removeSelectedMaskGroup(getConfig(node), node._multiColorMaskV1SelectedId);
            commitConfig(node, result.config, { selectedId: result.selectedId, render: true, fit: true });
        },
    });
    controls.update(config.groups.length >= MAX_MASK_V1_GROUPS, config.groups.length <= 1 || !selectedId);
    const toolbar = controls.element;

    const outputLabel = document.createElement("span");
    outputLabel.textContent = badgeText("multi_color_mask_v1.text_007");
    outputLabel.style.cssText = "font:11px sans-serif;color:#aeb4bc;margin-left:2px;white-space:nowrap";
    const output = document.createElement("select");
    output.setAttribute("aria-label", badgeText("multi_color_mask_v1.text_008"));
    output.style.cssText = compactInputStyle("height:24px;min-width:105px;max-width:150px;flex:1;padding:1px 6px;cursor:pointer");
    for (const choice of maskOutputChoices(config)) {
        const option = document.createElement("option");
        option.value = choice;
        option.textContent = formatMaskOutputChoice(choice);
        output.appendChild(option);
    }
    output.value = config.output;
    output.addEventListener("change", () => {
        commitConfig(node, setMaskOutput(getConfig(node), output.value), { selectedId });
    });
    const outputField = document.createElement("label");
    outputField.className = "dae-mask-group-output";
    outputField.append(outputLabel, output);
    toolbar.append(outputField);

    const count = document.createElement("span");
    count.className = "daelab-multi-color-mask-v1-count";
    count.textContent = `${config.groups.length}/${MAX_MASK_V1_GROUPS}`;
    count.style.cssText = "font:10px sans-serif;color:#8e949c;margin-left:auto;white-space:nowrap";
    toolbar.appendChild(count);
    return toolbar;
}

function renderPanel(node) {
    const panel = node._multiColorMaskV1Panel;
    if (!panel?.element) return;
    const config = getConfig(node);
    const selectedId = resolveSelectedMaskGroupId(config, node._multiColorMaskV1SelectedId);
    node._multiColorMaskV1SelectedId = selectedId;
    const panelHeight = getMultiColorMaskV1PanelHeight(config.groups.length);
    panel.element.style.height = `${panelHeight}px`;
    panel.element.style.minHeight = `${panelHeight}px`;
    panel.element.style.maxHeight = `${panelHeight}px`;

    const fragment = document.createDocumentFragment();
    fragment.appendChild(createToolbar(node, config, selectedId));
    const list = createMaskGroupList(badgeText("multi_color_mask_v1.text_009"));
    config.groups.forEach((group, index) => {
        const update = patch => {
            const next = updateMaskGroup(getConfig(node), group.id, patch);
            commitConfig(node, next, { selectedId: group.id });
            return next.groups.find(item => item.id === group.id);
        };
        list.append(createMaskGroupRow({
            id: group.id, group,
            name: badgeText("multi_color_mask_v1.text_004", {p0: index + 1}),
            invertLabel: badgeText("multi_color_mask_v1.text_003"),
            invertName: badgeText("multi_color_mask_v1.text_002"),
            select: () => setSelectedGroup(node, group.id),
            getCurrentColor: () => getConfig(node).groups.find(item => item.id === group.id)?.color,
            update,
        }).row);
    });
    fragment.appendChild(list);
    panel.element.replaceChildren(fragment);

    panel.widget.computeSize = (width) => [width || DEFAULT_WIDTH, panelHeight];
    panel.widget.computeLayoutSize = () => ({
        minHeight: panelHeight,
        maxHeight: panelHeight,
        minWidth: MIN_WIDTH,
    });
    panel.widget.options ||= {};
    panel.widget.options.getMinHeight = () => panelHeight;
    panel.widget.options.getHeight = () => panelHeight;
    applyCompactGroupSelection(panel.element, selectedId);
    syncOutputLabel(node, config.output);
    normalizeAppModeInputs(node);
}

function createPanelElement() {
    const element = document.createElement("div");
    element.className = "daelab-multi-color-mask-v1-panel";
    styleMaskGroupPanel(element);
    for (const eventName of [
        "pointerdown",
        "pointerup",
        "mousedown",
        "mouseup",
        "click",
        "dblclick",
        "contextmenu",
        "wheel",
        "keydown",
    ]) {
        element.addEventListener(eventName, stopCanvasPropagation);
    }
    return element;
}

function removeOwnedPanel(node) {
    const widgets = Array.isArray(node.widgets) ? [...node.widgets] : [];
    for (const widget of widgets) {
        if (!widget?.[OWNED_WIDGET_PROPERTY]) continue;
        try {
            node.removeWidget?.(widget);
        } catch {
            widget.onRemove?.();
            const index = node.widgets?.indexOf(widget) ?? -1;
            if (index >= 0) node.widgets.splice(index, 1);
        }
    }
    node._multiColorMaskV1Panel?.element?.remove?.();
    node._multiColorMaskV1Panel = null;
}

function installPanel(node) {
    if (node._multiColorMaskV1InstalledVersion === UI_VERSION && node._multiColorMaskV1Panel?.widget) {
        node._multiColorMaskV1Panel.widget.label = String(
            node.properties?.[APP_HEADING_PROPERTY] || badgeText("multi_color_mask_v1.text_010")
        );
        renderPanel(node);
        scheduleFit(node);
        return;
    }
    if (typeof node.addDOMWidget !== "function") return;

    removeOwnedPanel(node);
    const element = createPanelElement();
    const config = getConfig(node);
    syncPromptConfigWidget(node, encodeMaskV1Config(config));
    const panelHeight = getMultiColorMaskV1PanelHeight(config.groups.length);
    const widget = node.addDOMWidget(
        MULTI_COLOR_MASK_V1_PANEL_WIDGET_NAME,
        "custom",
        element,
        {
            serialize: false,
            hideOnZoom: false,
            getMinHeight: () => panelHeight,
            getHeight: () => panelHeight,
            getValue: () => node.properties?.[CONFIG_PROPERTY] || encodeMaskV1Config(getConfig(node)),
            setValue: (value) => {
                storeConfig(node, value);
                renderPanel(node);
                scheduleFit(node);
            },
        },
    );
    widget.serialize = false;
    widget.label = String(
        node.properties?.[APP_HEADING_PROPERTY] || badgeText("multi_color_mask_v1.text_011")
    );
    widget.inputEl = element;
    widget[OWNED_WIDGET_PROPERTY] = true;
    widget.computeSize = (width) => [width || DEFAULT_WIDTH, panelHeight];
    widget.computeLayoutSize = () => ({ minHeight: panelHeight, maxHeight: panelHeight, minWidth: MIN_WIDTH });
    const originalOnRemove = widget.onRemove?.bind(widget);
    widget.onRemove = () => {
        originalOnRemove?.();
        element.remove();
    };

    node._multiColorMaskV1Panel = { element, widget };
    node._multiColorMaskV1InstalledVersion = UI_VERSION;
    renderPanel(node);
    scheduleFit(node);
}

function scheduleInstall(node) {
    if (node._multiColorMaskV1InstallFrame != null) return;
    const schedule = globalThis.requestAnimationFrame ?? ((callback) => setTimeout(callback, 0));
    node._multiColorMaskV1InstallFrame = schedule(() => {
        node._multiColorMaskV1InstallFrame = null;
        installPanel(node);
        app.rootGraph?.events?.dispatchEvent?.(new Event("configured"));
    });
}

if (globalThis.__DAELAB_MULTI_COLOR_MASK_V1_VERSION !== UI_VERSION) {
    globalThis.__DAELAB_MULTI_COLOR_MASK_V1_VERSION = UI_VERSION;
    app.registerExtension({
        name: "DAELab.MultiColorMaskV1",
        beforeRegisterNodeDef(nodeType, nodeData) {
            if (nodeData.name !== NODE_TYPE) return;
            chainCallback(nodeType.prototype, "onNodeCreated", function () {
                this.properties ||= {};
                scheduleInstall(this);
            });
            chainCallback(nodeType.prototype, "onConfigure", function () {
                scheduleInstall(this);
            });
            chainCallback(nodeType.prototype, "onAdded", function () {
                scheduleInstall(this);
            });
            chainCallback(nodeType.prototype, "onSerialize", function (serialized) {
                serialized.properties ||= {};
                const encoded = encodeMaskV1Config(getConfig(this));
                serialized.properties[CONFIG_PROPERTY] = encoded;
                syncPromptConfigWidget(this, encoded);
            });
            chainCallback(nodeType.prototype, "onResize", function (size) {
                const width = Number(size?.[0]);
                if (!this._multiColorMaskV1AutoSizing && Number.isFinite(width) && width >= MIN_WIDTH) {
                    this.properties ||= {};
                    this.properties[WIDTH_PROPERTY] = width;
                }
            });
            chainCallback(nodeType.prototype, "onRemoved", function () {
                const cancel = globalThis.cancelAnimationFrame ?? clearTimeout;
                if (this._multiColorMaskV1InstallFrame != null) cancel(this._multiColorMaskV1InstallFrame);
                if (this._multiColorMaskV1FitFrame != null) cancel(this._multiColorMaskV1FitFrame);
                this._multiColorMaskV1InstallFrame = null;
                this._multiColorMaskV1FitFrame = null;
                removeOwnedPanel(this);
            });
        },
    });
}
