import { badgeText } from './badge_ui_text.mjs?v=20261220-cloud';
import { generationLoadIdentity, workflowRunOwner } from './generation_ui_model.mjs';

export function nativeQueueBusy(app) {
    return Boolean(app.processingQueue || app.queueSubmission?.processingQueue);
}

// Desktop can rebuild the envelope and prune the executable output. It passes
// the exact serialized workflow through for the duration of this submission.
export function submissionKey(prompt) {
    return prompt?.workflow && typeof prompt.workflow === 'object' ? prompt.workflow : prompt;
}

// The native queue owns sign-in, token refresh, job tracking and errors. Supply
// only this workflow's compiled prompt during its submission, then restore hooks.
export async function queueBadge87(app, api, nativeQueue, graph, compiled) {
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
            queued = await queuePrompt.call(this, number, prompt, options);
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
