export function editDocument(workflow) {
    if (workflow?.isPersisted && workflow.path) return 'file:' + workflow.path;
    return workflow?.instanceId ? 'draft:' + workflow.instanceId : null;
}

export function editJournal(api, scope) {
    return async (action, data = {}) => {
        const response = await api.fetchApi('/daelab/cnl/edit-recovery', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action,scope,...data}),
        });
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error || '无法核对原任务。'), {status:response.status});
        return result.task;
    };
}

export async function readWithBackoff(read, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
    for (const ms of [750, 1500, 3000, 6000]) {
        try { return await read(); } catch { await sleep(ms); }
    }
    return read();
}
