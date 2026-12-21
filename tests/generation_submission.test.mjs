import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submitBuild, settleBuild } from '../web/build_submission.mjs';
import { waitForNativeHistory, queueBadge87 } from '../web/badge_execution_87_queue.mjs';

function setup(onRequest, kind = 'badge') {
    const calls = [];
    const graph = {};
    const app = {rootGraph:graph, extensionManager:{workflow:{
        activeWorkflow:{isPersisted:true, path:'workflows/test.json', instanceId:'draft'},
    }}};
    const prompt = {workflow:{nodes:[], extra:{}}, output:{'113':{class_type:'SaveImage'}}};
    const api = {async fetchApi(path, opts) {
        assert.equal(path, '/daelab/cnl/edit-recovery');
        const body = JSON.parse(opts.body);
        calls.push(body);
        const {action, claimId} = body;
        const result = await onRequest?.(body);
        const value = result !== undefined ? result :
            {promptId:claimId, phase:action === 'build_claim' ? 'claimed' : 'sent'};
        return {ok:true, json:async () => ({task:value})};
    }};
    const submit = send => submitBuild(app, api, kind, prompt, () => {}, send);
    return {app, graph, api, calls, prompt, submit};
}

for (const kind of ['badge', 'exhibition', 'badge-local', 'badge-studio', 'badge-color-map']) {
    test(kind + ' recovers a lost native reply without posting again or serializing the intent', async () => {
        const {submit, calls, prompt} = setup(undefined, kind);
        let sends = 0;
        const receipt = await submit(async value => {
            sends++;
            assert.equal(value.workflow.daelabBuildIntent, calls[0].claimId);
            assert.equal(value.output, prompt.output);
            assert.notEqual(value.workflow, prompt.workflow);
            throw new TypeError('connection reset');
        });
        assert.equal(sends, 1);
        assert.deepEqual(receipt, {prompt_id:calls[0].claimId, node_errors:{}});
        assert.equal('daelabBuildIntent' in prompt.workflow, false);
        assert.deepEqual(calls.map(r => r.action), ['build_claim', 'build_resolve']);
        settleBuild(receipt);
        settleBuild(receipt);
        assert.equal(calls.length, 3);
        assert.equal(calls[2].action, 'build_ack');
        for (const c of calls) {
            assert.deepEqual(c.scope, ['file:workflows/test.json', 'build', kind]);
            assert.equal(c.claimId, receipt.prompt_id);
        }
    });
}

test('a valid native receipt is unchanged and a failed execution remains unacknowledged', async () => {
    const {submit, calls} = setup();
    const result = {number:7, node_errors:{}};
    const receipt = await submit(async value => {
        result.prompt_id = value.workflow.daelabBuildIntent;
        return result;
    });
    assert.equal(receipt, result);
    await waitForNativeHistory({fetchApi:async () => ({
        ok:true, json:async () => ({[result.prompt_id]:{status:{status_str:'error', completed:false}}}),
    })}, result.prompt_id, {receipt});
    assert.deepEqual(calls.map(c => c.action), ['build_claim']);
});

test('a success signal without images and a missing job never acknowledge an unseen result', async () => {
    for (const outcome of ['success', 'removed', 'interrupted']) {
        const {submit, calls} = setup();
        const receipt = await submit(async () => ({}));
        const id = receipt.prompt_id;
        const history = outcome === 'removed' ? {} : {[id]:{status:outcome === 'success' ?
            {status_str:'success', completed:true} : {status_str:'error', messages:[['execution_interrupted']]}}};
        const api = {fetchApi:async path => path.startsWith('/jobs/') ?
            {status:404, json:async () => ({error:'Job not found'})} : {ok:true, json:async () => history}};
        const wait = waitForNativeHistory(api, id, {receipt});
        if (outcome === 'success') await wait;
        else await assert.rejects(wait, /中断|核对结果/);
        assert.deepEqual(calls.map(c => c.action), outcome === 'interrupted' ?
            ['build_claim', 'build_resolve', 'build_ack'] : ['build_claim', 'build_resolve']);
    }
});

test('a real rejection before dispatch is reported and the reservation is revoked', async () => {
    const {submit, calls} = setup(b => b.action === 'build_resolve' ? null : undefined);
    const rejection = Object.assign(Error('invalid inputs'), {status:400});
    await assert.rejects(submit(async () => { throw rejection; }), error => error === rejection);
    assert.deepEqual(calls.map(c => c.action), ['build_claim', 'build_resolve']);
});

test('never replaces a mismatched result or merges an unacknowledged previous job into new inputs', async () => {
    const current = setup(b => b.action === 'build_resolve' ? {phase:'sent', promptId:'different'} : undefined);
    await assert.rejects(current.submit(async () => ({})), /避免重复付费/);
    const previous = setup(b => b.action === 'build_claim' ? {phase:'sent', promptId:'old'} : undefined);
    let sent = 0;
    await assert.rejects(previous.submit(async () => { sent++; }), /本次未重复提交/);
    assert.equal(sent, 0);
    assert.deepEqual(previous.calls.map(c => c.action), ['build_claim']);
    assert.equal(previous.calls[0].reviewedId, undefined);
    await assert.rejects(previous.submit(async () => { sent++; }), /本次未重复提交/);
    assert.equal(previous.calls[1].reviewedId, 'old');
    assert.equal(sent, 0);
});

test('only the same tab, document and stage carry a warning into a second explicit click', async () => {
    const {api, app, calls, prompt, submit} = setup(() => ({phase:'sent', promptId:'original'}));
    const stop = () => assert.fail('unexpected post');
    const other = {extensionManager:{workflow:{activeWorkflow:{...app.extensionManager.workflow.activeWorkflow}}}};
    await assert.rejects(submit(stop), /本次未重复提交/);
    await assert.rejects(submitBuild(other, api, 'badge', prompt, () => {}, stop), /本次未重复提交/);
    await assert.rejects(submitBuild(app, api, 'exhibition', prompt, () => {}, stop), /本次未重复提交/);
    app.extensionManager.workflow.activeWorkflow.path = 'workflows/copy.json';
    await assert.rejects(submit(stop), /本次未重复提交/);
    assert.ok(calls.every(c => c.action === 'build_claim' && !c.reviewedId));
    await assert.rejects(submit(stop), /本次未重复提交/);
    assert.equal(calls.at(-1).reviewedId, 'original');
});

test('a lost claim reply, a changed document and another tab cannot start a second prompt', async () => {
    for (const scenario of ['lost', 'switched', 'busy']) {
        const {app, calls, submit} = setup(b => {
            if (b.action === 'build_resolve') return null;
            if (scenario === 'lost') throw new TypeError('reset during claim');
            if (scenario === 'busy') throw Object.assign(Error('busy'), {status:409});
            app.extensionManager.workflow.activeWorkflow.path = 'workflows/other.json';
        });
        let sent = 0;
        await assert.rejects(submit(async () => { sent++; }), /reset during claim|busy|切换/);
        assert.equal(sent, 0);
        assert.equal(calls.length, scenario === 'busy' ? 1 : 2);
    }
});

test('the badge native wrapper preserves auth and releases its hooks after an ambiguous reply', async () => {
    const {app, api, graph, calls, prompt} = setup();
    const compile = app.graphToPrompt = async () => null;
    api.session = 'native';
    const send = api.queuePrompt = async function(number, value, opts) {
        assert.equal(this.session, 'native');
        assert.equal(opts.example, 42);
        assert.equal(value.workflow.daelabBuildIntent, calls[0].claimId);
        return null;
    };
    const receipt = await queueBadge87(app, api, async () => {
        const compiled = await app.graphToPrompt();
        await api.queuePrompt(0, {...compiled}, {example:42});
    }, graph, prompt, 'badge');
    assert.equal(receipt.prompt_id, calls[0].claimId);
    assert.equal(api.queuePrompt, send);
    assert.equal(app.graphToPrompt, compile);
});
