import { editDocument, editJournal, readWithBackoff } from './image_editing_recovery.mjs?v=20261211-host-receipts';

const uncertain = '未能核对生成任务，请先检查任务队列和历史记录，避免重复付费。';
const pending = new WeakMap();
const warnings = new WeakMap();

// Keep the correlation off the native response and out of saved workflows.
// A transport exception or timeout is not a terminal result.
export function settleBuild(receipt) {
    const acknowledge = pending.get(receipt);
    pending.delete(receipt);
    if (acknowledge) void acknowledge().catch(() => {
        // A fresh page must check the earlier task if this acknowledgement was lost.
    });
}

// Preserve Comfy's native auth, execution and cancellation. Only the receipt
// lookup is retryable. Never retry /prompt, including on an empty HTTP reply.
export async function submitBuild(app, api, kind, prompt, assertCurrent, send) {
    const current = () => app.extensionManager?.workflow?.activeWorkflow;
    const workflow = current();
    const owner = editDocument(workflow);
    if (!owner || !prompt?.workflow) throw new Error('无法确定当前工作流，生成已取消。');
    const check = () => {
        assertCurrent();
        if (current() !== workflow || editDocument(workflow) !== owner) {
            throw new Error('当前工作流已切换，生成已取消。');
        }
    };
    // A lost warning response or a closed window cannot unlock another tab.
    // Only a later explicit action in this workflow can replace the reviewed ID.
    const warned = warnings.get(workflow) ?? new Map();
    warnings.set(workflow, warned);
    const prior = warned.get(kind);
    const reviewedId = prior?.owner === owner ? prior.id : undefined;
    warned.delete(kind);
    const journal = editJournal(api, [owner, 'build', kind]);
    const claimId = crypto.randomUUID();
    let claim;
    try {
        claim = await journal('build_claim', {claimId, reviewedId});
    } catch (error) {
        // The server may have recorded the reservation before losing its reply.
        if (!error.status) await journal('build_resolve', {claimId}).catch(() => {});
        throw error;
    }
    if (claim?.phase === 'sent' && claim.promptId && claim.promptId !== claimId) {
        check();
        warned.set(kind, {owner, id:claim.promptId});
        throw new Error('上次生成已提交，请先核对历史记录、输出和用量。本次未重复提交。');
    }
    if (claim?.phase !== 'claimed' || claim.promptId !== claimId) throw new Error(uncertain);

    let receipt;
    try {
        check();
        receipt = await send({...prompt, workflow:{...prompt.workflow, daelabBuildIntent:claimId}});
        if (receipt?.prompt_id !== claimId) throw new Error(uncertain);
    } catch (error) {
        let original;
        try {
            original = await readWithBackoff(() => journal('build_resolve', {claimId}));
        } catch {
            throw new Error(uncertain);
        }
        if (!original) throw error;
        if (original.promptId !== claimId || !['sent', 'complete'].includes(original.phase)) {
            throw new Error(uncertain);
        }
        receipt = {prompt_id:claimId, node_errors:{}};
    }
    pending.set(receipt, () => journal('build_ack', {claimId}));
    return receipt;
}
