const { chromium }=require('playwright');
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
// Use a disposable ComfyUI. All prompt POSTs are intercepted before forwarding.
const host = new URL(process.env.COMFY_URL).origin;
assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(host).hostname));
const {openAppMode,stage,button,visible,resizeSidebar} = require('./exhibition_element_ui_lint.cjs');
const badge=JSON.parse(fs.readFileSync(path.join(__dirname,'../tests/fixtures/workflows/CNL-徽章设计-v8.8.json'),'utf8').replace(/^\uFEFF/,''));
const checks=[];
async function instance(browser,id,material,materialId,width,height,sidebar){
 const p=await browser.newPage({viewport:{width,height},serviceWorkers:'block'});
 p.setDefaultTimeout(16000);
 const completes = materialId === 'satin_silver';
 let taskId, reload=false, reads=0, reconciles=0;
 const journal=[]; const body=[]; const pageErrors=[];p.on('pageerror',e=>pageErrors.push(String(e.stack)));
 await p.route('**/*', async route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.origin!==host)return route.abort();
  if(r.method()==='POST' && u.pathname.endsWith('/prompt')){
    const payload=r.postDataJSON();body.push(payload.prompt);taskId=payload.extra_data.extra_pnginfo.workflow.daelabLocalEditIntent;assert.match(taskId,/^[0-9a-f-]{36}$/);
    return route.fulfill({status:200,json:{prompt_id:taskId,number:0,node_errors:{}}});
  }
  if (u.pathname.endsWith('/daelab/cnl/edit-recovery') && r.method()==='POST') {
    const data=r.postDataJSON();
    journal.push(data.action);
    if (data.action==='reconcile') {
      assert.equal(data.claimId,taskId);
      assert.equal(data.scope[0],'file:'+workflowPath);
      reconciles++;
      // Mock expiry only. The fresh receipt must survive the real host's grace period.
      if (!completes) return route.fulfill({json:{task:null}});
      const response=await route.fetch();
      assert.ok(response.ok());
      const receipt=await response.json();
      assert.equal(receipt.task.id,taskId);
      return route.fulfill({response});
    }
  }
  if(taskId && u.pathname.endsWith('/history/'+taskId)){
    reads++;
    if (!reload) return route.fulfill({status:503,json:{}});
    if (!completes || !reconciles) return route.fulfill({json:{}});
    const request=JSON.parse(body[0]['6'].inputs.request_json);
    return route.fulfill({json:{[taskId]:{status:{status_str:'success',completed:true},
      outputs:{90:{images:[request.image]}}}}});
  }
  return route.continue();
 });
 const data=structuredClone(badge);data.id=require('node:crypto').randomUUID();
 const workflowPath='workflows/cnl-qa/'+data.id+'.json';
 const storeWorkflow = async data => {
   const response = await p.request.post(host+'/api/userdata/'+encodeURIComponent(workflowPath)+'?overwrite=true', {data});
   assert.ok(response.ok(),await response.text());
 };
 await storeWorkflow(data);
 await p.goto(host);await p.waitForFunction(()=>globalThis.comfyAPI?.app?.app?.rootGraph?.getNodeById,undefined,{timeout:60000});
 await openAppMode(p,data,true,workflowPath);await stage(p,'局部修改').click();await resizeSidebar(p,sidebar);
 const editor=p.locator('.cnl-image-editing[data-stage="local"]'),canvas=editor.locator('.cnl-edit-base-frame > canvas');
 await editor.locator('.cnl-edit-base-preview:not(.cnl-edit-replacement) input[type=file]').setInputFiles({name:id+'-base.png',mimeType:'image/png',buffer:Buffer.from(await p.evaluate(()=>{const c=document.createElement('canvas');c.width=3840;c.height=2160;const ctx=c.getContext('2d');ctx.fillStyle='#678ec1';ctx.fillRect(0,0,c.width,c.height);return c.toDataURL('image/png').split(',')[1]}),'base64')});
 await visible(canvas);
 await button(editor,'遮罩').click();await button(editor,'颜色').click();
 const brush=editor.getByRole('switch',{name:'补绘画笔'});if(await brush.getAttribute('aria-checked')!=='true')await brush.click();
 await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();
 await p.evaluate(()=>{window.rasterReads=[];const orig=CanvasRenderingContext2D.prototype.getImageData;CanvasRenderingContext2D.prototype.getImageData=function(x,y,w,h,...rest){window.rasterReads.push(w*h);return orig.call(this,x,y,w,h,...rest)}});await p.mouse.move(box.x+.38*box.width,box.y+.42*box.height);await p.mouse.down();
 await p.mouse.move(box.x+.60*box.width,box.y+.45*box.height,{steps:8});await p.mouse.up();const readsWhileDrawing=await p.evaluate(()=>window.rasterReads.filter(n=>n>=3840*2160).length);assert.equal(readsWhileDrawing,0);
 await button(editor,'材质替换').click();
 const option=editor.getByRole('option',{name:material,exact:true});await option.click();
 const settings=editor.getByRole('button',{name:/^生成配置(?:，|$)/});await settings.click();
 await editor.locator('select[aria-label="模型"]').selectOption('gpt-image-2.5-sunburst');
 await editor.getByRole('radio',{name:'中',exact:true}).click();
 const saved=await p.evaluate(()=>globalThis.comfyAPI.app.app.rootGraph.serialize());
 await p.reload();await p.waitForFunction(()=>globalThis.comfyAPI?.app?.app?.rootGraph?.getNodeById,undefined,{timeout:60000});
 await openAppMode(p,saved,true,workflowPath);await stage(p,'局部修改').click();await visible(option);
 assert.equal(await option.getAttribute('aria-selected'),'true');await visible(canvas);
 const restored=await p.evaluate(()=>{const w=globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local;return {base:w.base,draft:w.drafts[JSON.stringify(w.base)]}});
 assert.equal(restored.draft.material,materialId);assert.ok(restored.draft.strokes.color.length);
 await option.scrollIntoViewIfNeeded();
 await button(editor,'开始修改').click();
 for(let i=0;i<120&&!body.length;i++)await p.waitForTimeout(250);
 if(!body.length)throw Error(id+' no prompt; UI: '+(await editor.innerText()).slice(-1800));
 const g=body[0];assert.equal(body.length,1);
 assert.equal(g['6'].class_type,'DAELAB.BadgeApp87V1');
 const request=JSON.parse(g['6'].inputs.request_json);
 assert.equal(request.model,'gpt-image-2.5-sunburst');
 assert.equal(request.quality,'medium');
 assert.equal(request.material_id,materialId);
 assert.deepEqual(request.image,restored.base);
 assert.ok(request.panel_mask_v1.filename);
 const checkAutomaticUI=async()=>{
   assert.equal(await editor.getByRole('button',{name:/查询原任务|结束跟踪/,includeHidden:true}).count(),0);
   assert.ok(!(await editor.innerText()).includes(taskId));
 };
 for(let i=0;i<50&&!reads;i++)await p.waitForTimeout(100);
 assert.ok(reads);
 await checkAutomaticUI();
 reload=true;
 const before=await p.evaluate(()=>globalThis.comfyAPI.app.app.rootGraph.serialize());
 await storeWorkflow(before);
 await p.reload();await p.waitForFunction(()=>globalThis.comfyAPI?.app?.app?.rootGraph?.getNodeById);
 await openAppMode(p,before,true,workflowPath);await stage(p,'局部修改').click();
 await visible(editor);
 for(let i=0;i<150&&!reconciles;i++)await p.waitForTimeout(100);
 assert.ok(reconciles,'expected automatic reconciliation of missing history');
 await checkAutomaticUI();
 if (completes) {
   assert.ok(await button(editor,'开始修改').isDisabled(),'pending receipt must block a second submission');
   await p.waitForFunction(taskId=>globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1?.workspaces?.local?.history?.some(x=>x.id===taskId+':0'), taskId,{timeout:23000});
 }
 await editor.locator('button.cnl-generation-submit:enabled:visible').filter({hasText:'开始修改'}).waitFor();
 await checkAutomaticUI();
 const matches=await p.evaluate(taskId=>globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local.history.filter(x=>x.id===taskId+':0').length,taskId);
 assert.equal(matches,completes ? 1 : 0);
 assert.equal(journal.filter(action=>action==='claim').length,1);
 assert.equal(journal.filter(action=>action==='complete').length,completes ? 1 : 0);
 assert.ok(!journal.includes('forget'));
 assert.deepEqual(pageErrors.filter(message=>!message.includes("getCanvas: canvas is null") || !message.includes("subgraphNavigationStore")),[]);
 const record={id,width,height,taskId,totalSubmits:body.length,reconciles,matches,reads,readsWhileDrawing,hostGraphLoadWarnings:pageErrors.length};assert.equal(body.length,1);checks.push(record);console.log(record);return p;
}
(async()=>{const browser=await chromium.launch({headless:true});try{
 await Promise.all([instance(browser,'silver','亚银','satin_silver',1440,940,650),instance(browser,'gold','亚金','satin_gold',960,720,340)]);
 assert.notEqual(checks[0].taskId,checks[1].taskId);
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
