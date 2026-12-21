const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {openAppMode,stage,button,visible}=require('./exhibition_element_ui_lint.cjs');
const host=new URL(process.env.COMFY_URL).origin;
assert.ok(['127.0.0.1','localhost'].includes(new URL(host).hostname) && new URL(host).port!=='8000','Use an isolated local host.');
const badge=JSON.parse(fs.readFileSync(path.join(__dirname,'../tests/fixtures/workflows/CNL-徽章设计-v8.8.json'),'utf8').replace(/^\uFEFF/,''));
const tag='receipt-tabs-'+randomUUID();
const original='workflows/'+tag+'.json', copy='workflows/'+tag+'-copy.json';
const base={filename:tag+'.png',subfolder:'',type:'input'};
const ui=p=>p.locator('.cnl-image-editing[data-stage="local"]');
const tasks=[],claims=[],acks=[],controls=[],reconciles=[],pageErrors=[];
const ackStatus = new Map();
const done=new Set(), nativeIds=new Set();
const running=new Set(), observedRunning=new Set();
let dropNextResponse=false;
let releaseFirst;
const firstAck=new Promise(r=>{releaseFirst=r});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test,message){const start=Date.now();while(Date.now()-start<30000){if(await test())return;await sleep(75)}throw Error(message)}
function init(ctx){
 ctx.on('page',page=>page.on('pageerror',error=>pageErrors.push(error.stack||error.message)));
 ctx.on('response',response=>{
  const req=response.request();
  if(req.method()!=='POST'||!new URL(req.url()).pathname.endsWith('/daelab/cnl/edit-recovery'))return;
  const body=req.postDataJSON();
  if(body.action==='ack')ackStatus.set(body.claimId,response.status());
 });
 return ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=req.frame()?.page();
  if(u.origin!==host)return route.abort();
  const endpoint=u.pathname.replace(/^\/api\//,'/');
  if(req.method()==='POST'&&endpoint==='/prompt'){
   const id=req.postDataJSON().extra_data.extra_pnginfo.workflow.daelabLocalEditIntent;
   assert.match(id,/^[\da-f-]{36}$/);
   const task={id,page:p};tasks.push(task);
   if(dropNextResponse){
    dropNextResponse=false;
    // Submit only these local CPU nodes to the real host. Discard the HTTP
    // response in the browser after its original UUID reaches the native queue.
    const graph={'1':{class_type:'EmptyImage',inputs:{width:32,height:32,batch_size:1,color:123}},
                 '90':{class_type:'SaveImage',inputs:{images:['1',0],filename_prefix:'receipt-qa/'+tag}}};
    nativeIds.add(id);
    const response=await ctx.request.post(host+'/api/prompt',{data:{
     prompt:graph,extra_data:{extra_pnginfo:{workflow:{daelabLocalEditIntent:id}}}
    }});
    assert.equal(response.status(),200,await response.text());
    assert.equal((await response.json()).prompt_id,id);
    return route.abort('failed');
   }
   if(tasks.length===1)await firstAck;
   if(!done.has(id))running.add(id);
   return route.fulfill({json:{prompt_id:id,number:0,node_errors:{}}});
  }
  if(req.method()==='POST'&&['/queue','/interrupt'].includes(endpoint)){
   const payload=req.postDataJSON();
   if(endpoint==='/interrupt')running.delete(payload.prompt_id);
   controls.push([endpoint,payload]);return route.fulfill({json:{}});
  }
  // Intercepted jobs have no native record. Keep /jobs and /queue consistent
  // until interrupt, then let the host report the missing job and history.
  if(endpoint.startsWith('/jobs/')&&req.method()==='GET'){
   const id=endpoint.split('/').at(-1);
   if(running.has(id)){
    observedRunning.add(id);
    return route.fulfill({json:{id,status:'in_progress'}});
   }
  }
  if(endpoint==='/queue'&&req.method()==='GET'){
   return route.fulfill({json:{queue_pending:[],queue_running:[...running].map(id=>[0,id,{},{},[]])}});
  }
  if(endpoint.startsWith('/history/')){
   const id=endpoint.split('/').at(-1);
   if(nativeIds.has(id))return route.continue();
   return route.fulfill({json:done.has(id)?{[id]:{status:{completed:true,status_str:'success'},outputs:{90:{images:[base]}}}}:{}});
  }
  if(endpoint==='/daelab/cnl/edit-recovery'){
   const body=req.postDataJSON();
   if(body.action==='claim')claims.push({id:body.claimId,scope:body.scope,page:p});
   if(body.action==='ack')acks.push(body.claimId);
   if(body.action==='reconcile')reconciles.push({id:body.claimId,page:p});
   assert.notEqual(body.action,'forget','Recovery must not discard a receipt.');
  }
  return route.continue();
 });
}
async function setup(page){
 await page.goto(host);
 await page.waitForFunction(()=>globalThis.comfyAPI?.app?.app?.extensionManager?.workflow?.activeWorkflow,undefined,{timeout:60000});
}
async function createFixtures(page){
 const data=structuredClone(badge);data.id=randomUUID();
 const draft={position:'mask',maskKind:'color',edit:'material',text:'',material:'satin_gold',colors:[{color:'#24ac45',threshold:30}],strokes:{color:[{points:[[.35,.4],[.48,.5]],size:.1}],polygon:[],annotation:[]},sam:{mode:'bbox',boxes:[],points:[]}};
 data.extra.daelabImageEditingV1.workspaces={local:{base,drafts:{[JSON.stringify(base)]:draft},history:[],mode:'rmbg',model:'RMBG-2.0',generation:{model:'gpt-image-2.5-sunburst',quality:'medium',count:1}}};
 await page.evaluate(async({data,base,original,copy})=>{
  const api=comfyAPI.api.api,c=document.createElement('canvas');c.width=c.height=128;
  const cx=c.getContext('2d');cx.fillStyle='#24ac45';cx.fillRect(0,0,128,128);
  const form=new FormData();form.append('image',await new Promise(r=>c.toBlob(r)),base.filename);form.append('type','input');
  if(!(await api.fetchApi('/upload/image',{method:'POST',body:form})).ok)throw Error('fixture upload failed');
  for(const name of [original,copy])if(!(await api.fetchApi('/userdata/'+encodeURIComponent(name)+'?overwrite=false',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)})).ok)throw Error('fixture save failed');
 },{data,base,original,copy});
 return data;
}
async function openDoc(p,data,name){
 await openAppMode(p,data,true,name);
 await stage(p,'局部修改').click();await visible(ui(p));
}
async function checkPending(page,id){
 await until(()=>reconciles.some(row=>row.id===id&&row.page===page),'Missing automatic reconciliation for this tab');
 await visible(button(ui(page),'开始修改'));
 assert.ok(await button(ui(page),'开始修改').isDisabled(),'Pending edit must prevent resubmission.');
 assert.equal(await ui(page).getByRole('button',{name:/查询原任务|结束跟踪/,includeHidden:true}).count(),0);
 assert.equal((await journal(page,original)).id,id);
}
async function waitForResult(page,id){
 await page.waitForFunction(id=>comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local.history.some(r=>r.id===id+':0'),id);
 const ids=await page.evaluate(()=>comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local.history.map(x=>x.id));
 assert.deepEqual(ids,[id+':0']);
 return ids;
}
async function journal(p,name){
 return p.evaluate(async({name,node})=>{const r=await comfyAPI.api.api.fetchApi('/daelab/cnl/edit-recovery',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'read',scope:['file:'+name,'local',node]})});if(!r.ok)throw Error('host journal read '+r.status);return (await r.json()).task},{name,node:String(badge.extra.daelabImageEditingV1.local)});
}
async function main(){
 const browser=await chromium.launch();
 try{
  const options={viewport:{width:1420,height:940},serviceWorkers:'block'};
  const ctx=await browser.newContext(options);await init(ctx);
  const a=await ctx.newPage(),b=await ctx.newPage();await Promise.all([setup(a),setup(b)]);
  const data=await createFixtures(a);await Promise.all([openDoc(a,data,original),openDoc(b,data,original)]);
  // Both tabs must finish their initial receipt read before either can claim the edit.
  await Promise.all([a,b].map(p=>visible(ui(p).getByRole('button',{name:'开始修改',exact:true,disabled:false}))));
  await Promise.all([a,b].map(p=>button(ui(p),'开始修改').click()));
  await until(()=>tasks.length===1&&claims.length===2,'two tabs did not compete for one claim');
  const simultaneousClaims=claims.length;
  const winner=tasks[0].page,loser=winner===a?b:a,idA=tasks[0].id;
  const scope=['file:'+original,'local',String(badge.extra.daelabImageEditingV1.local)];
  assert.deepEqual(claims.map(c=>c.scope),[scope,scope]);assert.equal((await journal(loser,original)).id,idA);
  // Let the other tab recover the result before the original HTTP response arrives.
  // Only a settled receipt permits a successor. No manual recovery controls exist.
  await checkPending(loser,idA);
  done.add(idA);
  await waitForResult(loser,idA);
  assert.equal((await journal(loser,original)).phase,'complete');
  assert.equal(tasks.length,1);
  assert.ok(!acks.includes(idA));
  await button(ui(loser),'开始修改').click();
  await until(()=>tasks.length===2,'new paid request was not intercepted');
  const idB=tasks[1].id;assert.notEqual(idA,idB);
  await until(async()=>(await journal(loser,original))?.phase==='sent','second receipt was not acknowledged');
  releaseFirst();await until(()=>ackStatus.has(idA),'delayed first acknowledgement did not arrive');
  assert.equal(ackStatus.get(idA),409,'The previous receipt cannot acknowledge a new edit.');
  await checkPending(winner,idB);
  assert.equal((await journal(loser,original)).id,idB);
  assert.deepEqual(await winner.evaluate(()=>comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local.history.map(x=>x.id)),[]);
  // A missing native history entry after interruption cannot settle a possibly billed request.
  await until(()=>observedRunning.has(idB),'The simulated job never reached the running state.');
  await button(ui(loser),'停止修改').click();
  await until(()=>controls.some(([k,v])=>k==='/interrupt'&&v.prompt_id===idB),'missing targeted stop');
  assert.ok(controls.some(([path,data])=>path==='/queue'&&data.delete?.includes(idB)));
  await checkPending(loser,idB);
  await ctx.close();
  const clean=await browser.newContext(options);await init(clean);const p=await clean.newPage();await setup(p);
  await p.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
  await openDoc(p,data,copy);
  assert.equal(await journal(p,copy),null);
  await until(()=>button(ui(p),'开始修改').isEnabled(),'saved copy inherited a foreign claim');
  await openDoc(p,data,original);
  await checkPending(p,idB);
  done.add(idB);
  const ids=await waitForResult(p,idB);
  assert.equal(tasks.length,2);assert.equal((await journal(p,original)).phase,'complete');
  // On another saved document, verify crash/reload before the browser receives
  // any acknowledgement. A fresh browser must recover the native CPU output.
  await openDoc(p,data,copy);
  dropNextResponse=true;
  await button(ui(p),'开始修改').click();
  await until(()=>tasks.length===3,'simulated lost-ack request was not intercepted');
  const idC=tasks[2].id;
  await until(async()=>(await journal(p,copy))?.phase==='sent','native enqueue failed to persist the lost acknowledgement');
  assert.ok(!acks.includes(idC));
  await clean.close();
  const fresh=await browser.newContext(options);await init(fresh);
  const afterLoss=await fresh.newPage();await setup(afterLoss);await openDoc(afterLoss,data,copy);
  await waitForResult(afterLoss,idC);
  const receipt=await journal(afterLoss,copy);
  assert.equal(receipt.id,idC);assert.equal(receipt.promptId,idC);assert.equal(receipt.phase,'complete');
  const record=await afterLoss.evaluate(()=>comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local.history[0]);
  assert.equal(record.image.type,'output');
  assert.ok(record.image.filename.startsWith(tag));
  assert.equal(tasks.length,3);
  assert.equal(claims.length,simultaneousClaims+2,'Each successor must issue exactly one claim.');
  assert.equal(nativeIds.size,1);
  assert.equal(running.size,0);
  assert.deepEqual(pageErrors,[]);
  console.log(JSON.stringify({paidRequestsForwarded:0,interceptedSubmissions:tasks.length,nativeSyntheticPrompts:nativeIds.size,
   simultaneousClaims,staleAckStatus:ackStatus.get(idA),staleAckPreservedNewTask:true,missingHistoryAfterStopPreserved:true,copyHadNoClaim:true,
   freshContextRecovered:idB,historyRecords:ids.length,lostAckRecoveredNativeOutput:record.image.filename}));
 }finally{releaseFirst();await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
