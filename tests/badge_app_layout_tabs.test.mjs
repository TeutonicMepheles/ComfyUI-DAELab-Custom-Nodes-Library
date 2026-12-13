import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { getTabAvailability } from "../web/badge_app_layout_model.mjs";

// Exercise the runtime closure without loading the ComfyUI host modules.
const source = readFileSync(new URL("../web/badge_app_layout.js", import.meta.url), "utf8");
const selection = source.slice(source.indexOf("    let selectingTab ="), source.indexOf("    function handleTabKeydown"));

function setup() {
    const tabs = [{ id: "build" }, { id: "local", enabledItemId: "local.enabled" }];
    const state = [{ id: "local.enabled", value: true }];
    const calls = [];
    const runtime = {
        layout: { tabs, tabById: new Map(tabs.map(tab => [tab.id, tab])) },
        graph: {}, activeTab: "build", focusedInputKey: null, expandedInputKey: null,
        tabButtons: new Map(tabs.map(({ id }) => [id, { focus: () => calls.push("focus:" + id) }])),
        isBadgePrototype: () => true, readHierarchyState: () => state, getTabAvailability,
        badgeText: key => key, announce: () => calls.push("disabled"),
        syncBadgeMediaScope87: (_, id) => calls.push("media:" + id),
        render: () => calls.push("render:" + runtime.activeTab),
        CustomEvent: class {
            constructor(type, options) { this.type = type; this.detail = options.detail; }
        },
        dispatchEvent(event) {
            assert.equal(event.type, "daelab:app-layout-changed");
            assert.equal(event.detail.active, true);
            calls.push("sync:" + runtime.activeTab);
            runtime.selectTab("build"); // A synchronous listener must not re-enter selection.
        },
    };
    runInNewContext(selection, runtime);
    return { runtime, state, calls };
}

test("badge tab sync runs once after selection and before focus in both directions", () => {
    const { runtime, calls } = setup();
    runtime.selectTab("local", true);
    assert.deepEqual(calls, ["media:local", "render:local", "sync:local", "focus:local"]);
    calls.length = 0;
    runtime.selectTab("local", true);
    assert.deepEqual(calls, ["focus:local"]);
    calls.length = 0;
    runtime.selectTab("build", true);
    assert.deepEqual(calls, ["media:build", "render:build", "sync:build", "focus:build"]);
});

test("disabled badge tab and same-tab dock reset do not remount the editor", () => {
    const { runtime, state, calls } = setup();
    state[0].value = false;
    runtime.selectTab("local", true);
    assert.deepEqual(calls, ["disabled", "focus:local"]);
    calls.length = 0;
    runtime.expandedInputKey = "color";
    runtime.selectTab("build");
    assert.equal(runtime.expandedInputKey, null);
    assert.deepEqual(calls, ["media:build", "render:build"]);
});
