import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueBadge87 } from '../web/badge_execution_87_queue.mjs';
import { markGenerationGraphLoaded } from '../web/generation_ui_model.mjs';

test('87 submits through native auth and restores hooks on success', async () => {
    const graph = {};
    const compiled = { output: {}, workflow: {} };
    const original = async () => 'original';
    const app = { rootGraph: graph, graphToPrompt: original };
    const submit = async function(number, prompt) {
        assert.equal(this.authToken, 'native-token');
        assert.equal(prompt, compiled);
        return { prompt_id: 'test' };
    };
    const api = { queuePrompt: submit };
    const native = async function() {
        api.authToken = 'native-token';
        try { await api.queuePrompt(0, await this.graphToPrompt()); }
        finally { delete api.authToken; }
    };
    assert.equal((await queueBadge87(app, api, native, graph, compiled)).prompt_id, 'test');
    assert.equal(app.graphToPrompt, original);
    assert.equal(api.queuePrompt, submit);
    assert.equal(api.authToken, undefined);
});

test('87 restores hooks after rejected submission or workflow switch', async () => {
    for (const switched of [false, true]) {
        const graph = {};
        const app = { rootGraph: graph, graphToPrompt: async () => null };
        const api = { queuePrompt: async () => { throw new Error('server failure'); } };
        const original = app.graphToPrompt;
        const submit = api.queuePrompt;
        const native = async function() {
            if (switched) this.rootGraph = {};
            try { await api.queuePrompt(0, await this.graphToPrompt()); } catch {}
        };
        await assert.rejects(queueBadge87(app, api, native, graph, {}), error => Boolean(error.beforeSend) === switched);
        assert.equal(app.graphToPrompt, original);
        assert.equal(api.queuePrompt, submit);
    }
});

test('Desktop can copy the envelope and replace the output before the authenticated send', async () => {
    const graph = {}, compiled = { workflow: { id: 'shared' }, output: {} };
    const app = { rootGraph: graph, graphToPrompt: async () => ({ workflow: { id: 'shared' } }) };
    const api = { queuePrompt: async (_, p) => ({prompt_id: p.workflow === compiled.workflow ? 'owned' : 'other'}) };
    const native = async function() {
        const p = await this.graphToPrompt();
        await api.queuePrompt(0, {...p, output: {...p.output}});
        // Native batching can drain another queued submission in this call.
        const other = await this.graphToPrompt();
        assert.notEqual(other, compiled);
        await api.queuePrompt(0, other);
    };
    const result = await queueBadge87(app, api, native, graph, compiled);
    assert.equal(result.prompt_id, 'owned');
});

test('an active native submit or in-place tab switch never sends an extra prompt', async () => {
    const graph = {}, queueSubmission = {processingQueue: true};
    const app = {rootGraph: graph, queueSubmission};
    let sends = 0;
    const api = {queuePrompt: async () => { sends++; return {prompt_id:'wrong'}; }};
    const native = async function() {
        const p = await this.graphToPrompt();
        markGenerationGraphLoaded(graph);
        await api.queuePrompt(0, {...p});
    };
    for (const busy of [true,false]) {
        queueSubmission.processingQueue = busy;
        await assert.rejects(queueBadge87(app, api, native, graph, {workflow:{}}), err => err.beforeSend === true);
    }
    assert.equal(sends, 0);
});
