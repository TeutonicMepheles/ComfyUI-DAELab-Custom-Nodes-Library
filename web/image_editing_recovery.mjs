// This journal stores task facts outside workflow undo and contains no credentials.
export function editJournal(storage, scope, locks = globalThis.navigator?.locks) {
    const key = 'daelab.edit.pending.v1:' + JSON.stringify(scope);
    return {
        read() { return JSON.parse(storage.getItem(key) || 'null'); },
        async claim(record) {
            const reserve = () => {
                if (this.read()) throw new Error('已有修改任务，请先查询原任务。');
                this.write(record);
            };
            if (locks) await locks.request(key, reserve);
            else reserve();
        },
        write(record) { storage.setItem(key, JSON.stringify(record)); },
        clear(id) { if (this.read()?.id === id) storage.removeItem(key); },
    };
}

export async function readWithBackoff(read, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))) {
    for (const ms of [750, 1500, 3000, 6000]) {
        try { return await read(); } catch { await sleep(ms); }
    }
    return read();
}
