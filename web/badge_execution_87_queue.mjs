import { badgeText } from './badge_ui_text.mjs?v=20261221-cloud';
import { generationLoadIdentity, workflowRunOwner } from './generation_ui_model.mjs';
import { readWithBackoff } from './image_editing_recovery.mjs?v=20261211-host-receipts';
import { settleBuild, submitBuild } from './build_submission.mjs';

export function nativeQueueBusy(app) {
    return Boolean(app.processingQueue || app.queueSubmission?.processingQueue);
}

// Dropping a pending item from Comfy's own queue produces neither a history
// entry nor a terminal websocket event. A missing route or transient network
// failure on its own is never proof that a paid request was removed.
export function nativeRemovalCheck(api, promptId) {
    let next = 0;
    return async () => {
        if (Date.now() < next) return false;
        next = Date.now() + 3000;
        try {
            const response = await api.fetchApi('/jobs/' + encodeURIComponent(promptId));
            return response.status === 404 && (await response.json())?.error === 'Job not found';
        } catch { return false; }
    };
}

export async function waitForNativeHistory(api, promptId, {
    active = () => true, interval = 1000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), receipt,
} = {}) {
    const removed = nativeRemovalCheck(api, promptId);
    const deadline = Date.now() + 20 * 60 * 1000;
    while (active() && Date.now() < deadline) {
        const record = await readWithBackoff(async () => {
            if (!active()) return null;
            const response = await api.fetchApi('/history/' + encodeURIComponent(promptId));
            if (!response.ok) throw new Error(badgeText("execution_87.text_006", {p0: response.status}));
            return (await response.json())[promptId];
        }, sleep);
        if (!active()) return null;
        if (record) {
            if (record.status?.messages?.some(([event]) => event === 'execution_interrupted')) {
                settleBuild(receipt);
                throw new Error(badgeText("execution_87_queue.interrupted"));
            }
            if (record.status?.status_str === 'success' && record.status.completed) settleBuild(receipt);
            return record;
        }
        if (await removed()) {
            settleBuild(receipt);
            throw new Error(badgeText("execution_87_queue.removed"));
        }
        await sleep(interval);
    }
    if (active()) throw new Error(badgeText("execution_87.text_007"));
    return null;
}

// Desktop can rebuild the envelope and prune the executable output. It passes
// the exact serialized workflow through for the duration of this submission.
export function submissionKey(prompt) {
    return prompt?.workflow && typeof prompt.workflow === 'object' ? prompt.workflow : prompt;
}

// The native queue owns sign-in, token refresh, job tracking and errors. Supply
// only this workflow's compiled prompt during its submission, then restore hooks.
export async function queueBadge87(app, api, nativeQueue, graph, compiled, generation) {
    if (nativeQueueBusy(app) || typeof nativeQueue !== 'function') throw Object.assign(new Error(badgeText("execution_87_queue.text_001")), {beforeSend:true});
    const graphToPrompt = app.graphToPrompt;
    const queuePrompt = api.queuePrompt;
    const owner = workflowRunOwner(app, graph), epoch = generationLoadIdentity(graph);
    const current = () => app.rootGraph === graph && !app.configuringGraph &&
        owner === workflowRunOwner(app, graph) && epoch === generationLoadIdentity(graph);
    let supplied = false;
    let queued;
    let failure;
    let attempted = false;
    app.graphToPrompt = async function(target = this.rootGraph, ...args) {
        if (supplied) return graphToPrompt.call(this, target, ...args);
        if (!current() || target !== graph) throw new Error(badgeText("execution_87_queue.text_002"));
        supplied = true;
        return compiled;
    };
    api.queuePrompt = async function(number, prompt, options) {
        if (!supplied || submissionKey(prompt) !== submissionKey(compiled)) {
            return queuePrompt.call(this, number, prompt, options);
        }
        if (!current() || attempted) throw new Error(badgeText("execution_87_queue.text_002"));
        try {
            attempted = true;
            const send = value => queuePrompt.call(this, number, value, options);
            queued = generation ? await submitBuild(app, api, generation, prompt, () => {
                if (!current()) throw new Error(badgeText("execution_87_queue.text_002"));
            }, send) : await send(prompt);
            return queued;
        } catch (error) { failure = error; throw error; }
    };
    try {
        await nativeQueue.call(app, 0, 1);
        if (!queued?.prompt_id) throw failure || new Error(badgeText(supplied
            ? "execution_87_queue.receipt_missing" : "execution_87_queue.text_003"));
        return queued;
    } catch (error) {
        if (!attempted && error instanceof Error) error.beforeSend = true;
        throw error;
    } finally {
        app.graphToPrompt = graphToPrompt;
        api.queuePrompt = queuePrompt;
    }
}
