import { settleBuild } from '../web/build_submission.mjs';
import test from 'node:test';
import {badgeText} from '../web/badge_ui_text.mjs';
import {waitForNativeHistory} from '../web/badge_execution_87_queue.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeImageSelection,buildImageViewPath} from '../web/app_mode_load_image_preview_model.mjs';
import {selectedBadgeModel} from '../web/badge_refinement_87.mjs';
import {findAccessModel} from '../web/model_access.mjs';

// Execute the production runner with browser/queue boundaries replaced, so an
// accidental submission from the read-only restoration path fails this test.
const source=readFileSync(new URL('../web/badge_color_map_87.mjs',import.meta.url),'utf8');
const body=source.slice(source.indexOf('    const {app}'),source.lastIndexOf('}'))
    .replace(/^    const \{(?:app|api|getBadgeNativeQueue)\} = await import\([^\n]+\);\r?\n/gm,'');
const run=new (Object.getPrototypeOf(async function(){}).constructor)(
    'graph','pixels','cancelled','regenerate','allowGenerate','app','api','getBadgeNativeQueue',
    'queueBadge87','promptForRequest','normalizeImageSelection','buildImageViewPath','Image','document','loadModelAccess','findAccessModel','selectedBadgeModel','badgeText','waitForNativeHistory','settleBuild',body);
async function fixture(allowGenerate, cached=false, model='matched-image') {
    let submissions=0;
    const image={filename:'target.png',subfolder:'',type:'input'};
    const meta={localReferenceNodeId:146};
    if(cached) meta.gptColorMap={model,sourceKey:JSON.stringify(image),source:image,quality:'low',image:{...image,filename:'map.png'}};
    const graph={extra:{daelabBadgePrototypeV1:meta,daelabBadgeExecutionV1:{executorNodeId:200}},getNodeById:()=>({widgets:[{name:'image',value:'target.png'}]}),serialize:()=>({})};
    const result=await run(graph,{width:32,height:32},()=>false,false,allowGenerate,{},
        {apiURL:x=>x,fetchApi:async()=>({ok:true,json:async()=>({job:{outputs:{badge87_color_map:{badge87_auxiliary_images:[{...image,filename:'map.png'}]}}}})})},
        ()=>()=>{},async()=>{submissions++;return {prompt_id:'job'}},()=>({}),
        normalizeImageSelection,buildImageViewPath,
        class {naturalWidth=32;naturalHeight=32;async decode(){}},
        {createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({ready:true})})})},
        async()=>({defaultModel:'matched-image',models:[{id:'matched-image'}]}),findAccessModel,selectedBadgeModel,badgeText,waitForNativeHistory,settleBuild);
    return {submissions,result};
}
test('entering a map source without a saved map cannot submit GPT work',async()=>{
    assert.deepEqual(await fixture(false),{submissions:0,result:null});
});
test('restoring an existing map requires no generation',async()=>{
    assert.deepEqual(await fixture(false,true),{submissions:0,result:{ready:true}});
});
test('explicit generation action may submit one task',async()=>{
    assert.deepEqual(await fixture(true),{submissions:1,result:{ready:true}});
});
test('legacy model maps are not restored and require explicit regeneration',async()=>{
    assert.deepEqual(await fixture(false,true,'gpt-image-2'),{submissions:0,result:null});
    assert.deepEqual(await fixture(true,true,'gpt-image-2'),{submissions:1,result:{ready:true}});
});
