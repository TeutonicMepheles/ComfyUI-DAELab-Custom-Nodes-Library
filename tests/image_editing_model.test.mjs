import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCutout, compileEdit, DEFAULT_POLYGON, defaultDraft, editModes, ensurePolygon, mergeResultImages, requiresEditGuide, usesBadgeMaterialCrop, editReferenceCount, isSavedEditCandidate, semanticMaterialProfile, setPosition, sourceRef, OUTPUT_ID } from '../web/image_editing_model.mjs';
import { saveExhibitionResult, selectExhibitionPromptOutput } from '../web/exhibition_generation_model.mjs';

const base = { filename:'base.png', subfolder:'fixture', type:'input' };
const mask = { filename:'mask.png', subfolder:'fixture', type:'input' };
const guide = { filename:'guide.png', subfolder:'fixture', type:'input' };
const replacement = { filename:'cut.png', subfolder:'DAELab/Cutout', type:'output' };
const dimensions = { width:640, height:480 };

test('result history keeps the latest batch first without repeating references', () => {
    assert.deepEqual(mergeResultImages([replacement, '../invalid.png'], [base, replacement]), [replacement, base]);
});

test('exhibition output saves to a durable file while retaining the preview node and image connection identity', () => {
    const prompt = { output: {
        1: { class_type: 'Transform', inputs: {} },
        2: { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
    } };
    const selected = selectExhibitionPromptOutput(prompt, 2, 1);
    saveExhibitionResult(selected, 2, 'DAELab/Camera');
    assert.deepEqual(selected[2], { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'DAELab/Camera' } });
});
const profile = {
    provider: 'matched-provider',
    execution: {
        modelField: 'model',
        inputs: {
            prompt:'prompt', references:'model.images', mask:'model.mask', seed:'seed', count:'n',
            size:'model.size', width:'model.custom_width', height:'model.custom_height',
            background:'model.background', quality:'model.quality', complexity:'model.complexity',
        },
    },
    parameters: {
        count:{default:1}, size:{default:'auto'}, width:{default:1024}, height:{default:1024},
        background:{default:'auto'}, quality:{default:'medium',values:['low','medium','high']}, complexity:{default:'high'},
    },
};
const graph = draft => compileEdit({base,mask,guide,...dimensions,draft,profile,seed:1});

test('Sunburst masked badge materials preserve the panel mask, count, seed and additional instructions', () => {
    const sunburst = { ...profile, provider: 'gpt-image-2.5-sunburst' };
    const draft = { ...defaultDraft(), edit: 'material', material: 'rhinestone' };
    const common = { base, mask, guide, ...dimensions, draft, profile: sunburst, seed: 43, kind: 'badge' };
    for (const material of ['baked_enamel', 'rhinestone', 'glitter', 'transparent_lacquer', 'satin_gold', 'satin_silver']) {
        const graph = compileEdit({ ...common, draft: { ...draft, material }, count: 3, additionalText: '保留细边' });
        assert.equal(editReferenceCount({ ...draft, material }, 'badge', sunburst, 'medium'), 3);
        assert.equal(isSavedEditCandidate(graph, '6.0.0.raw_panel'), true);
        assert.equal(isSavedEditCandidate(graph, '6.0.0.diagnostics_panel'), false);
        for (let i = 0; i < 3; i++) {
            const id = i ? '6_' + i : '6';
            assert.equal(graph[id].class_type, 'DAELAB.BadgeApp87V1');
            const request = JSON.parse(graph[id].inputs.request_json);
            assert.deepEqual(request.image, base);
            assert.deepEqual(request.panel_mask_v1, mask);
            assert.equal(request.material_id, material);
            assert.equal(request.additional_text, '保留细边');
            assert.equal(request.count, 1);
            assert.equal(request.quality, 'medium');
            assert.equal(request.seed, 43 + i);
            assert.deepEqual(graph[90 + i].inputs.images, [id, 0]);
        }
    }
    for (const edit of [
        { ...draft, position: 'annotation' },
        { ...draft, edit: 'replace', replacement },
        { ...draft, edit: 'semantic', text: '转为亚银' },
    ]) assert.equal(compileEdit({ ...common, draft: edit })['6'].class_type, 'OpenAIGPTImageNodeV2');
    assert.equal(usesBadgeMaterialCrop(draft, 'badge', sunburst, 'max'), false);
    assert.equal(usesBadgeMaterialCrop(draft, 'exhibition', sunburst, 'medium'), false);
    assert.equal(editReferenceCount(draft, 'badge', profile, 'medium'), 1);
    assert.equal(editReferenceCount({ ...draft, material: 'satin_silver' }, 'badge', profile, 'medium'), 2);
    assert.throws(() => compileEdit({ ...common, mask: null }), /图片引用无效/);
});

test('empty and collapsed polygons initialize without replacing a usable outline', () => {
    for (const polygon of [null, [], [[.5,.5],[.5,.5],[.5,.5]], [[.1,.1],[.2,.2],[.3,.3]]]) {
        const draft = {...defaultDraft(), polygon};
        ensurePolygon(draft);
        assert.deepEqual(draft.polygon, DEFAULT_POLYGON);
        assert.notEqual(draft.polygon, DEFAULT_POLYGON);
    }
    const saved = [[.1,.1],[.4,.6],[.3,.2]];
    const draft = {...defaultDraft(), polygon:saved};
    ensurePolygon(draft);
    assert.equal(draft.polygon,saved);
});

test('local edit dependencies contain a single send and keep the final output isolated', () => {
    const draft = {...defaultDraft(),text:'调整表面'};
    const semantic = graph(draft);
    assert.equal(semantic['6'].inputs.model,'matched-provider');
    assert.equal(semantic['6'].inputs['model.complexity'],'high');
    assert.deepEqual(semantic['6'].inputs['model.mask'],['14',0]);
    assert.equal(semantic['6'].inputs.n,1);
    assert.equal(semantic['6'].inputs['model.size'],'auto');
    assert.equal(semantic['6'].inputs['model.custom_width'],1024);
    assert.equal(semantic['6'].inputs['model.custom_height'],1024);
    assert.deepEqual(semantic[OUTPUT_ID].inputs.images,['8',0]);
    assert.deepEqual(Object.values(semantic).filter(n=>n.class_type.startsWith('OpenAI')).map(n=>n.inputs.n),[1]);
    assert.equal(semantic['1040'],undefined);
    assert.equal(semantic['1058'],undefined);
    const material = graph({...draft,edit:'material',material:'烤漆'});
    assert.deepEqual(material['6'].inputs.prompt,['5',0]);
});

test('badge local material IDs use explicit policies for all six catalog entries', () => {
    const materialCatalog = {
        baked_enamel: { label: '烤漆' },
        transparent_lacquer: { label: '透明漆' },
        satin_gold: { label: '亚金', intrinsic_color_hex: '#c8a86b' },
        satin_silver: { label: '亚银', intrinsic_color_hex: '#c7cbd0' },
        glitter: { label: '闪粉' },
        rhinestone: { label: '水钻' },
    };
    assert.deepEqual(
        Object.keys(materialCatalog).sort(),
        ['baked_enamel', 'glitter', 'rhinestone', 'satin_gold', 'satin_silver', 'transparent_lacquer'],
    );
    for (const [materialId, material] of Object.entries(materialCatalog)) {
        const output = compileEdit({
            base, mask, guide, ...dimensions,
            draft: { ...defaultDraft(), edit: 'material', material: materialId },
            profile, seed: 3, kind: 'badge', materialCatalog,
        });
        if (['baked_enamel', 'transparent_lacquer', 'glitter', 'rhinestone'].includes(materialId)) {
            assert.equal(output['10'].inputs.color_policy, 'preserve');
            assert.equal(output['10'].inputs.deterministic_fallback, false);
            assert.equal(output['10'].inputs.preserve_optics, true);
            assert.equal(output['10'].inputs.preserve_base_lightness, true);
            assert.equal(output['10'].inputs.high_frequency_strength, 0);
            assert.equal(output['10'].inputs.mid_frequency_strength, 0);
            if (materialId === 'glitter' || materialId === 'rhinestone') {
                assert.equal(output['5'], undefined);
                assert.match(output['6'].inputs.prompt, /均匀/);
                assert.match(output['6'].inputs.prompt, /BaseColor/);
            } else {
                assert.equal(output['5'].inputs.material_id, material.label);
                assert.match(output['5'].inputs.base_prompt, /保持原图 BaseColor/);
            }
        } else if (material.intrinsic_color_hex) {
            assert.equal(output['5'], undefined);
            assert.match(output['6'].inputs.prompt, new RegExp(material.intrinsic_color_hex, 'i'));
            assert.equal(output['10'].inputs.color_policy, 'material_intrinsic');
            assert.equal(output['10'].inputs.deterministic_fallback, false);
            assert.equal(output['10'].inputs.intrinsic_optics_fallback, undefined);
            assert.equal(output['10'].inputs.preserve_optics, true);
            assert.equal(output['10'].inputs.preserve_base_lightness, false);
            assert.equal(output['10'].inputs.high_frequency_strength, 1);
            assert.equal(output['10'].inputs.mid_frequency_strength, 1);
        }
    }
});

test('badge masked gold and silver preserve model optics and use intrinsic chroma', () => {
    const materialCatalog = {
        satin_gold: { label: '亚金', intrinsic_color_hex: '#c8a86b' },
    };
    assert.deepEqual(
        semanticMaterialProfile('遮罩选区部分替换为金色珐琅材质，整体呈现出淡金色的金属质感。', materialCatalog),
        { id: 'satin_gold', label: '亚金', colorPolicy: 'material_intrinsic', intrinsicColorHex: '#c8a86b' },
    );
    assert.equal(semanticMaterialProfile('把遮罩选区转为哑光银材质')?.id, 'satin_silver');
    assert.equal(semanticMaterialProfile('把金色部分换成亚银')?.id, 'satin_silver');
    assert.equal(semanticMaterialProfile('把亚银部分换成浅暖金色')?.id, 'satin_gold');
    assert.equal(semanticMaterialProfile('保持表面颜色，只增加细纹理', materialCatalog), null);
    assert.equal(semanticMaterialProfile('去除金色区域', materialCatalog), null);

    const compile = draft => compileEdit({
        base, mask, guide, ...dimensions, draft, profile, seed: 11,
        kind: 'badge', materialCatalog,
    });
    const semantic = compile({
        ...defaultDraft(),
        text: '遮罩选区部分替换为金色珐琅材质，整体呈现出淡金色的金属质感。',
    });
    assert.equal(semantic['6'].inputs['model.background'], 'opaque');
    assert.ok(semantic['6'].inputs.prompt.includes('金色珐琅材质'));
    assert.equal(semantic['10'].class_type, 'BadgeMaterialConstraintV1');
    assert.deepEqual(semantic['10'].inputs.candidate_image, ['7', 0]);
    assert.deepEqual(semantic['10'].inputs.height_map, ['11', 0]);
    assert.equal(semantic['10'].inputs.color_policy, 'material_intrinsic');
    assert.equal(semantic['10'].inputs.intrinsic_color_hex, '#c8a86b');
    assert.equal(semantic['10'].inputs.material_id, 'satin_gold');
    assert.equal(semantic['10'].inputs.deterministic_fallback, false);
    assert.equal(semantic['10'].inputs.preserve_optics, true);
    assert.deepEqual(semantic['8'].inputs.edit_candidate, ['10', 0]);
    assert.deepEqual(semantic['9'].inputs.raw, ['6', 0]);
    assert.deepEqual(semantic['9'].inputs.corrected, ['10', 0]);
    assert.deepEqual(semantic[OUTPUT_ID].inputs.images, ['9', 0]);

    const material = compile({ ...defaultDraft(), edit: 'material', material: 'satin_gold' });
    assert.deepEqual(material['8'].inputs.edit_candidate, ['10', 0]);
    assert.equal(material['10'].inputs.material_id, 'satin_gold');
    assert.equal(material['10'].inputs.deterministic_fallback, false);
    assert.equal(material['10'].inputs.preserve_optics, true);
    assert.equal(material['5'], undefined);
    assert.match(material['6'].inputs.prompt, /#C8A86B/i);
});

test('only masked badge silver uses the marked guide when available', () => {
    const cases = [
        { ...defaultDraft(), edit: 'material', material: 'satin_silver' },
        { ...defaultDraft(), edit: 'material', material: '亚银' },
        { ...defaultDraft(), text: '把遮罩选区转为哑光银材质' },
    ];
    for (const draft of cases) {
        const options = { base, mask, ...dimensions, draft, profile, seed: 11, kind: 'badge' };
        assert.equal(requiresEditGuide(draft, 'badge'), true);
        assert.equal(requiresEditGuide(draft, 'exhibition'), false);
        const marked = compileEdit({ ...options, guide });
        const inputs = marked['6'].inputs;
        assert.equal(inputs['model.mask'], undefined);
        assert.deepEqual(inputs['model.images.image_1'], ['1', 0]);
        assert.deepEqual(inputs['model.images.image_2'], ['3', 0]);
        assert.match(inputs.prompt, /红色覆盖只标出/);
        assert.match(inputs.prompt, /宽而柔和的金属反射/);
        assert.match(inputs.prompt, /暗部仍应清楚呈现银灰/);
        assert.deepEqual(marked['8'].inputs.edit_mask, ['14', 0]);
        assert.equal(marked['14'].class_type, 'ThresholdMask');
        assert.deepEqual(marked['14'].inputs, { mask: ['2', 0], value: 0.5 });
        assert.deepEqual(marked['10'].inputs.region_mask, ['14', 0]);
        assert.deepEqual(marked['9'].inputs.mask, ['14', 0]);
        assert.deepEqual(marked['9'].inputs.raw, ['6', 0]);
        assert.deepEqual(marked['13'], {
            class_type: 'SaveImage',
            inputs: { images: ['6', 0], filename_prefix: 'DAELab/LocalEditCandidates/satin_silver' },
        });
        assert.deepEqual(marked[OUTPUT_ID].inputs.images, ['9', 0]);
        assert.equal(marked['10'].inputs.deterministic_fallback, false);

        const legacy = compileEdit(options);
        assert.deepEqual(legacy['6'].inputs['model.mask'], ['14', 0]);
        assert.equal(legacy['6'].inputs['model.images.image_2'], undefined);
        assert.doesNotMatch(legacy['6'].inputs.prompt, /红色覆盖只标出/);
    }
    for (const material of ['satin_gold', 'glitter', 'rhinestone', 'baked_enamel', 'transparent_lacquer']) {
        const draft = { ...defaultDraft(), edit: 'material', material };
        assert.equal(requiresEditGuide(draft, 'badge'), false);
        const output = compileEdit({ base, mask, guide, ...dimensions, draft, profile, seed: 11, kind: 'badge' });
        assert.deepEqual(output['6'].inputs['model.mask'], ['14', 0]);
        assert.equal(output['6'].inputs['model.images.image_2'], undefined);
    }
});

test('exhibition local editing saves four independent results with the selected quality', () => {
    const draft = {...defaultDraft(), edit:'replace', replacement};
    const compile = options => compileEdit({base,mask,guide,...dimensions,draft,profile,kind:'exhibition',seed:7,count:4,quality:'high',...options});
    const output = compile({});
    const calls = Object.values(output).filter(node => node.class_type === 'OpenAIGPTImageNodeV2');
    assert.deepEqual(calls.map(node => node.inputs.seed), [7,8,9,10]);
    for (const { inputs } of calls) {
        assert.equal(inputs.model, profile.provider);
        assert.equal(inputs['model.quality'], 'high');
        assert.equal(inputs.n, 1);
        assert.equal(inputs['model.mask'], undefined);
        assert.deepEqual(inputs['model.images.image_3'], ['4',0]);
    }
    assert.deepEqual(['90','91','92','93'].map(id => output[id].inputs.images[0]), ['8','8_1','8_2','8_3']);
    assert.match(compile({additionalText:'保留窗框'})['6'].inputs.prompt, /保留窗框/);
    assert.throws(() => compile({draft:{...draft,edit:'material',material:'烤漆'}}), /不支持/);
    assert.throws(() => compile({draft:{...draft,edit:'semantic',text:'  '}}), /请输入修改描述/);
    assert.throws(() => compile({quality:'unknown'}), /不支持所选质量/);
    for (const count of [1,2,3]) {
        const selected = Object.values(compile({count}));
        assert.equal(selected.filter(node => node.class_type === 'OpenAIGPTImageNodeV2').length, count);
        assert.equal(selected.filter(node => node.class_type === 'SaveImage').length, count);
    }
    for (const count of [0,5,2.5]) assert.throws(() => compile({count}), /张数必须为 1–4 张/);
});

test('image replacement uses separate guides and composites only inside the mask', () => {
    const output = graph({...defaultDraft(),edit:'replace',replacement});
    assert.equal(output['6'].inputs['model.mask'],undefined);
    assert.deepEqual(output['6'].inputs['model.images.image_3'],['4',0]);
    assert.equal(output['4'].inputs.image,'DAELab/Cutout/cut.png [output]');
    assert.deepEqual(output['8'].inputs.edit_mask,['14',0]);
    assert.equal(output['7'].inputs.width,640);
});

test('badge annotation uses the annotated guide for all three edits', () => {
    for (const edit of ['semantic', 'replace', 'material']) {
        const draft = { ...defaultDraft(), edit, text: '调整帆板', replacement, material: 'satin_silver' };
        setPosition(draft, 'annotation', 'badge');
        assert.equal(draft.edit, edit);
        const output = compileEdit({ base, guide, ...dimensions, draft, profile, seed: 1, kind: 'badge' });
        const inputs = output['6'].inputs;
        assert.deepEqual(inputs['model.images.image_2'], ['3', 0]);
        assert.deepEqual(inputs['model.images.image_3'], edit === 'replace' ? ['4', 0] : undefined);
        assert.equal(inputs['model.mask'], undefined);
        assert.equal(output['2'], undefined);
        assert.equal(output['10'], undefined);
        assert.match(inputs.prompt, /红色圈线/);
        if (edit === 'material') assert.match(inputs.prompt, /#C7CBD0/);
    }
});

test('all badge annotation materials locate the target through the marked guide', () => {
    const catalog = {
        baked_enamel: { label: '烤漆' },
        transparent_lacquer: { label: '透明漆' },
        satin_gold: { label: '亚金' },
        satin_silver: { label: '亚银' },
        glitter: { label: '闪粉' },
        rhinestone: { label: '水钻' },
    };
    for (const [material, preset] of Object.entries(catalog)) {
        const draft = { ...defaultDraft(), position: 'annotation', edit: 'material', material };
        const output = compileEdit({ base, guide, ...dimensions, draft, profile, seed: 1, kind: 'badge', materialCatalog: catalog });
        const prompt = output['5']?.inputs.base_prompt ?? output['6'].inputs.prompt;
        assert.match(prompt, /红色圈线仅指示要改的对象/);
        assert.doesNotMatch(prompt, /遮罩|选区/);
        if (output['5']) assert.equal(output['5'].inputs.material_id, preset.label);
        else assert.match(prompt, new RegExp(preset.label));
        assert.deepEqual(output['6'].inputs['model.images.image_2'], ['3', 0]);
        assert.equal(output['6'].inputs['model.images.image_3'], undefined);
        assert.equal(output['6'].inputs['model.mask'], undefined);
    }
});

test('exhibition keeps semantic and image editing enabled and rejects material in either position', () => {
    for (const position of ['mask', 'annotation']) {
        assert.deepEqual(editModes(position, 'exhibition'), ['semantic', 'replace']);
        const draft = { ...defaultDraft(), position, edit: 'material', material: 'satin_silver' };
        const compile = () => compileEdit({ base, mask, guide, ...dimensions, draft, profile, seed: 1, kind: 'exhibition' });
        assert.throws(compile, /不支持/);
        setPosition(draft, position, 'exhibition');
        assert.equal(draft.edit, 'semantic');
        assert.equal(draft.material, 'satin_silver');
        draft.text = '调整帆板';
        const semantic = compile()['6'].inputs;
        assert.deepEqual(semantic['model.images.image_2'], position === 'annotation' ? ['3', 0] : undefined);
        draft.edit = 'replace';
        draft.replacement = replacement;
        const image = compile()['6'].inputs;
        assert.deepEqual(image['model.images.image_2'], ['3', 0]);
        assert.deepEqual(image['model.images.image_3'], ['4', 0]);
        assert.match(image.prompt, position === 'annotation' ? /红色圈线/ : /红色覆盖区/);
    }
});

test('cutout paths execute independently and require a positive target', () => {
    const rmbg = compileCutout({base,mode:'rmbg',model:'RMBG-2.0'});
    assert.deepEqual(Object.values(rmbg).map(n=>n.class_type),['LoadImage','RMBG','SaveImage']);
    const draft = defaultDraft().sam;
    assert.throws(()=>compileCutout({base,mode:'sam',draft,...dimensions}),/框选/);
    draft.boxes=[{start:[.75,.5],end:[.25,.25],negative:false}];
    const sam=compileCutout({base,mode:'sam',draft,...dimensions});
    assert.equal(sam['3'].class_type, 'SAM3InteractiveCollector');
    assert.deepEqual(JSON.parse(sam['3'].inputs.multi_prompts_store)[0].positive_boxes,
        [{id:'box-0',x1:160,y1:120,x2:480,y2:240}]);
    assert.ok(Object.values(sam).every(n=>!['RMBG','OpenAIGPTImageNodeV2'].includes(n.class_type)));
    assert.equal(sam['6'].inputs.background,'Alpha');
});

test('image drag references reject traversal and preserve local host media identity',()=>{
    assert.equal(sourceRef({filename:'../escape.png'}),null);
    assert.equal(sourceRef({filename:'base.png',subfolder:'folder/../secret'}),null);
    assert.deepEqual(sourceRef({filename:'base.png',type:'temp'}),{filename:'base.png',subfolder:'',type:'temp'});
});
