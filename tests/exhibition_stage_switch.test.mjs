import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('exhibition build visibility updates before polling and coalesces rapid switches', () => {
    const graph = { extra: { editing: { version: 1 } } };
    const frames = [], timers = new Map(), events = new EventTarget();
    let tabs, buildScans = 0;
    const root = {
        dataset: {}, id: 'panel', closest() {}, getAttribute() {}, setAttribute() {},
        before(element) { tabs = element.children; },
        hasAttribute(name) { return name === 'data-cnl-image-stage' && !!this.dataset.cnlImageStage; },
        querySelectorAll() { buildScans++; return []; },
    };
    const host = {
        URL, CustomEvent, REGION_KEY: 'editing', BUILD_RESULTS_CHANGED: 'results', BADGE_APP_PALETTE: '',
        addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
        setInterval(fn, ms) { timers.set(ms, fn); },
        requestAnimationFrame(fn) { return frames.push(fn); },
        document: {
            head: { append() {} }, querySelector: () => root,
            createElement: () => ({
                children: [], dataset: {}, setAttribute() {}, append(child) { this.children.push(child); },
            }),
        },
        app: { registerExtension(extension) { extension.setup(); } },
        api: { addEventListener() {} }, loadModelAccess: () => new Promise(() => {}),
        getRootGraphSafely: () => graph, workflowRunOwner: () => graph, generationLoadIdentity: () => 1,
        exhibitionMarker: () => ({ layout: 'four-tabs-v2' }),
    };
    for (const file of ['exhibition_generation_adapter.js', 'image_editing_app.js']) {
        const url = new URL('../web/' + file, import.meta.url);
        const source = readFileSync(url, 'utf8').replace(/^import[\s\S]*?;\r?\n/gm, '')
            .replaceAll('import.meta.url', JSON.stringify(url.href));
        const context = vm.createContext({ ...host });
        vm.runInContext(source, context, { filename: file });
        // Exercise the real tab and scheduling code without instantiating editor widgets.
        if (file === 'image_editing_app.js') context.mount = context.mountCamera = () => null;
    }
    timers.get(150)();
    const [build, local, cutout, camera] = tabs;
    frames.shift()();
    assert.equal(buildScans, 1);
    local.onclick();
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(buildScans, 1);
    cutout.onclick();
    camera.onclick();
    assert.equal(frames.length, 0);
    build.onclick();
    assert.equal(frames.length, 1);
    local.onclick();
    build.onclick();
    events.dispatchEvent(new Event('daelab:app-mode-synced'));
    assert.equal(frames.length, 1);
    frames.shift()();
    assert.equal(buildScans, 2);
    build.onclick();
    assert.equal(frames.length, 0);
    timers.get(250)();
    assert.equal(frames.length, 1);
});
