import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {submitBuild, settleBuild} from '../web/build_submission.mjs';
import {submissionKey, waitForNativeHistory} from '../web/badge_execution_87_queue.mjs';
import {mergeResultImages, sourceRef, REGION_KEY, BUILD_RESULTS_CHANGED} from '../web/image_editing_model.mjs';

// As in exhibition_stage_switch, run the real adapter without a ComfyUI window.
// Supply only the compiled job and the native events. Keep its queue callback,
// completion logic, history reads and receipt handling intact.
async function scenario(timing, images) {
    const graph = {extra:{[REGION_KEY]:{buildResults:[]}}};
    const prompt = {workflow:{nodes:[]}, output:{}};
    const job = {graph, epoch:1, inputs:{}, completed:new Map(), outputs:new Map()};
    const app = {
        extensionManager:{workflow:{activeWorkflow:{instanceId:'test'}}},
        registerExtension(extension) { extension.setup(); },
    };
    const events = new EventTarget(), calls = [];
    const waiting = Promise.withResolvers();
    let id, reads = 0;
    function success() {
        events.dispatchEvent(new CustomEvent('execution_success', {detail:{prompt_id:id}}));
    }
    const api = {
        addEventListener:events.addEventListener.bind(events),
        async queuePrompt(number, value) {
            id = value.workflow.daelabBuildIntent;
            if (timing === 'early') success();
            throw Error('lost HTTP reply');
        },
        async fetchApi(path, opts) {
            if (path.startsWith('/history/')) {
                assert.equal(path, '/history/' + id);
                reads++;
                return waiting.promise;
            }
            const {action, claimId} = JSON.parse(opts.body);
            calls.push(action);
            const task = {promptId:claimId, phase:action === 'build_claim' ? 'claimed' : 'sent'};
            return {ok:true, json:async () => ({task})};
        },
    };
    const url = new URL('../web/exhibition_generation_adapter.js', import.meta.url);
    const source = readFileSync(url, 'utf8').replace(/^import[\s\S]*?;\r?\n/gm, '')
        .replaceAll('import.meta.url', JSON.stringify(url.href))
        .replace('const sendPrompt = api.queuePrompt;',
            'submitting = job; job.state = session(graph, 1); compiledPrompts.set(prompt.workflow, {graph, epoch:1, job}); const sendPrompt = api.queuePrompt;');
    vm.runInNewContext(source, {
        app, api, URL, CustomEvent, prompt, job, graph, submissionKey, waitForNativeHistory, submitBuild, settleBuild,
        mergeResultImages, sourceRef, REGION_KEY, BUILD_RESULTS_CHANGED,
        loadModelAccess:() => new Promise(() => {}), getRootGraphSafely:() => graph,
        generationLoadIdentity:() => 1, workflowRunOwner:() => graph,
        exhibitionMarker:() => ({layout:'four-tabs-v2'}), changeGenerationGraph:(_, fn) => fn(),
        document:{head:{append() {}}, createElement:() => ({})},
        addEventListener() {}, dispatchEvent() {}, requestAnimationFrame:() => 1, setInterval() {},
    });
    await api.queuePrompt(0, prompt);
    assert.equal(reads, 1);
    if (timing === 'mid-read') success();
    assert.equal(job.state.promptId, id);
    assert.deepEqual(calls, ['build_claim', 'build_resolve']);
    const record = {status:{status_str:'success', completed:true}, outputs:{1067:{images}}};
    waiting.resolve({ok:true, json:async () => ({[id]:record})});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(job.state.promptId, undefined);
    return {state:job.state, images:graph.extra[REGION_KEY].buildResults, calls};
}

for (const timing of ['early', 'mid-read']) {
    test('exhibition keeps tracking success without the image event ' + timing, async () => {
        const image = {type:'output', subfolder:'room', filename:'test.png'};
        const result = await scenario(timing, [image]);
        assert.deepEqual(result.images, [image]);
        assert.equal(result.state.error, '');
        assert.deepEqual(result.calls, ['build_claim', 'build_resolve', 'build_ack']);
    });
    test('exhibition preserves an unconfirmed receipt on missing output ' + timing, async () => {
        const result = await scenario(timing, []);
        assert.deepEqual(result.images, []);
        assert.match(result.state.error, /核对历史记录/);
        assert.deepEqual(result.calls, ['build_claim', 'build_resolve']);
    });
}
