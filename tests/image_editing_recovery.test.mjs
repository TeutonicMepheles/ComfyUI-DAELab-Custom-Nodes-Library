import test from 'node:test';
import assert from 'node:assert/strict';
import {editDocument,editJournal,readWithBackoff} from '../web/image_editing_recovery.mjs';

test('document owner follows a persisted path and distinguishes imported copies', () => {
    const original={path:'workflows/A.json',instanceId:'A',isPersisted:true};
    assert.equal(editDocument(original),editDocument({...original,instanceId:'B'}));
    assert.notEqual(editDocument(original),editDocument({...original,path:'workflows/copy/A.json'}));
    assert.notEqual(editDocument({...original,isPersisted:false}),editDocument({...original,isPersisted:false,instanceId:'B'}));
});

test('history retries use the same task and the host arbitrates stale actions', async () => {
    const calls=[];
    const api={fetchApi:async(path,options)=>{
        calls.push(JSON.parse(options.body));
        return {ok:false,status:409,json:async()=>({error:'已更新'})};
    }};
    const journal=editJournal(api,['file:workflows/A.json','local','42']);
    await assert.rejects(journal('ack',{claimId:'original',promptId:'reply'}),/已更新/);
    assert.equal(calls[0].claimId,'original');
    let reads=0;
    assert.equal(await readWithBackoff(async()=>{ if(++reads===1) throw Error(); return 'original'; },async()=>{}),'original');
});
