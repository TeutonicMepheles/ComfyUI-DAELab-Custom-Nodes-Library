import test from 'node:test';
import assert from 'node:assert/strict';
import {editJournal, readWithBackoff} from '../web/image_editing_recovery.mjs';
test('reload, stale callbacks and a transient query preserve one original receipt', async () => {
    const map = new Map(), storage = {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
    const task={id:'original',outputIds:['90']};
    const first=editJournal(storage,['workflow','local']);
    await first.claim(task);
    await assert.rejects(first.claim({id:"new"}), /已有修改任务/);
    const next=editJournal(storage,['workflow','local']);
    assert.deepEqual(next.read(),task);
    assert.equal(editJournal(storage,['other','local']).read(),null);
    let reads=0;
    assert.equal(await readWithBackoff(async()=>{ if(++reads===1) throw Error(); return next.read().id; },async()=>{}),'original');
    first.clear('stale'); assert.deepEqual(next.read(),task);
    next.clear(task.id); assert.equal(first.read(),null);
});
