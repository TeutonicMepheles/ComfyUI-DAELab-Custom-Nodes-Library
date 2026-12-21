import { settleBuild } from '../web/build_submission.mjs';
import { captureGenerationHistory, changeGenerationGraph, generationLoadIdentity, workflowRunOwner } from '../web/generation_ui_model.mjs';
import { mergeResultImages, REGION_KEY, BUILD_RESULTS_CHANGED } from '../web/image_editing_model.mjs';
import { badgeText } from '../web/badge_ui_text.mjs';
import { waitForNativeHistory } from '../web/badge_execution_87_queue.mjs';
import { accessModelReason, loadModelAccess } from '../web/model_access.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web/badge_execution_87.mjs',import.meta.url),'utf8')
    .replace(/^import .*;\r?\n/gm,'').replace('export async function','async function')
    .replace("    const { api } = await import('/scripts/api.js');",'');
const factory=new Function('api','request87','prompt87','getRootGraphSafely','queueBadge87','updateLocalTarget87','badgeText','generationLoadIdentity','accessModelReason','loadModelAccess',
    'captureGenerationHistory','changeGenerationGraph','mergeResultImages','REGION_KEY','workflowRunOwner','BUILD_RESULTS_CHANGED','waitForNativeHistory','settleBuild',
    'const isBadge88 = graph => graph.extra?.daelabBadgeLocalMaterialsV1?.version === 1; const request88 = request87, prompt88 = prompt87;\n'+source+'\nreturn execute87;');
async function run(fail=false,change=false) {
    const graph={id:'test',extra:{daelabBadgeExecutionV1:{executorNodeId:200},[REGION_KEY]:{version:1,kind:'badge'}},serialize:()=>({nodes:[]}),getNodeById:()=>({})};
    const app={rootGraph:graph}, state={}, submitted=[];
    const history={task:{
        status:fail?{status_str:'error',messages:[['execution_error',{exception_message:'Selected region is empty'}]]}:{status_str:'success'},
        outputs:{200:{badge87_report:[{preview_token:'token'}]},113:{images:[{filename:'result.png',type:'output'}]}}
    }};
    const api={fetchApi:async path=>({ok:true,json:async()=>path.startsWith('/daelab/cnl/model-access')
        ? {version:1,consumer:'badge',stage:'local',models:[{id:'fixture'}]} : history})};
    let reads=0;
    const execute=factory(api,()=>({request:{stage:'local',model:'fixture',apply:false},fingerprint:change&&++reads>2?'changed':'current'}),request=>request,
        ()=>graph,async(a,b,c,d,compiled)=>{submitted.push(compiled.output.apply);return {prompt_id:'task'}},()=>false,
        badgeText,generationLoadIdentity,accessModelReason,loadModelAccess,captureGenerationHistory,changeGenerationGraph,mergeResultImages,REGION_KEY,workflowRunOwner,BUILD_RESULTS_CHANGED,waitForNativeHistory,settleBuild);
    await execute(graph,'local',state,app,()=>{},state);
    return {submitted,state,results:graph.extra[REGION_KEY].badgeLocalResults};
}
test('one generation action validates then applies without a preview click',async()=>{
    const {submitted,state,results}=await run();
    assert.deepEqual(submitted,[false,true]);assert.equal(state.phase,'applied');
    assert.deepEqual(results,[{filename:'result.png',subfolder:'',type:'output'}]);
});
test('an empty region stops before a billable apply task',async()=>{
    const {submitted,state}=await run(true);
    assert.deepEqual(submitted,[false]);assert.match(state.message,/empty/);
});
test('selection changes between validation and apply block stale execution',async()=>{
    const {submitted,state}=await run(false,true);
    assert.deepEqual(submitted,[false]);assert.equal(state.phase,'error');
});

test('two tabs using the same graph ID keep paid results separate and never resume a preview', async () => {
    for (const stage of ['build','local']) {
        const marker = () => ({version:1,kind:'badge'});
        const graph = {id:'same',extra:{daelabBadgeExecutionV1:{executorNodeId:200},[REGION_KEY]:marker()},
            serialize:()=>({nodes:[]}),getNodeById:()=>({})};
        const first = {changeTracker:{}}, second = {changeTracker:{}};
        const app = {rootGraph:graph,extensionManager:{workflow:{activeWorkflow:first}}};
        const state = {}, submissions = [];
        const api = {fetchApi:async path=>({ok:true,json:async()=>{
            if (path.startsWith('/daelab/cnl/model-access')) return {version:1,consumer:'badge',stage,models:[{id:'fixture'}]};
            app.extensionManager.workflow.activeWorkflow = second;
            graph.extra[REGION_KEY] = marker();
            return {task:{status:{status_str:'success'},outputs:{
                200:{badge87_report:[{preview_token:'token'}]},113:{images:[{filename:'first.png',type:'output'}]}}}};
        }})};
        const execute = factory(api,()=>({request:{stage,model:'fixture'},fingerprint:'saved'}),request=>request,
            ()=>graph,async(_app,_api,_queue,_graph,prompt)=>{submissions.push(prompt.output.apply);return {prompt_id:'task'};},
            ()=>false,badgeText,generationLoadIdentity,accessModelReason,loadModelAccess,captureGenerationHistory,
            changeGenerationGraph,mergeResultImages,REGION_KEY,workflowRunOwner,BUILD_RESULTS_CHANGED,waitForNativeHistory,settleBuild);
        await execute(graph,stage,state,app,()=>{},state);
        assert.equal(submissions.length,1);
        assert.deepEqual(graph.extra[REGION_KEY],marker());
        assert.equal(app.nodeOutputs,undefined);
        if (stage==='local') {
            assert.deepEqual(submissions,[false]);
            assert.equal(state.pendingResult,undefined);
            assert.equal(state.phase,'changed');
        } else {
            app.extensionManager.workflow.activeWorkflow = first;
            state.pendingResult(graph,{});
            assert.equal(graph.extra[REGION_KEY].buildResults[0].filename,'first.png');
            assert.equal(state.phase,'complete');
        }
    }
});
