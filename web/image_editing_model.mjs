import { normalizeImageSelection } from './app_mode_load_image_preview_model.mjs';

export const REGION_KEY = 'daelabImageEditingV1';
export const BUILD_RESULTS_CHANGED = 'daelab:exhibition-build-results';
export const OUTPUT_ID = '90';
export const EXHIBITION_EDIT_MAX = 4;

export function editOutputIds(count) {
    if (!Number.isInteger(count) || count < 1 || count > EXHIBITION_EDIT_MAX) {
        throw new Error('局部修改张数必须为 1–4 张。');
    }
    return Array.from({length: count}, (_, index) => String(Number(OUTPUT_ID) + index));
}
export const DEFAULT_POLYGON = [[.5,.32],[.65,.62],[.35,.62]];
const RMBG_FILES = Object.freeze({
    'RMBG-2.0':['config.json','model.safetensors','birefnet.py','BiRefNet_config.py'],
    INSPYRENET:['inspyrenet.safetensors'], BEN:['model.py','BEN_Base.pth'], BEN2:['BEN2.py','BEN2_Base.pth'],
});

export function installedRmbgModel(model, files) {
    const paths = new Set(files.map(path=>path.replaceAll('\\','/').toLowerCase()));
    return RMBG_FILES[model]?.every(file=>paths.has((model+'/'+file).toLowerCase())) ?? false;
}

const LOCAL_EDIT_MODES = Object.freeze(['semantic', 'replace', 'material']);
const EXHIBITION_EDIT_MODES = Object.freeze(['semantic', 'replace']);
const SEMANTIC_EDIT_ONLY = Object.freeze(['semantic']);

export function editModes(position, kind) {
    if (position !== 'mask' && position !== 'annotation') return [];
    if (kind === 'exhibition') return EXHIBITION_EDIT_MODES;
    if (position === 'mask' || kind === 'badge') return LOCAL_EDIT_MODES;
    return SEMANTIC_EDIT_ONLY;
}

export function sourceRef(value) {
    const image = normalizeImageSelection(value);
    if (!image || !['input','output','temp'].includes(image.type) || /[\\/:\x00]/.test(image.filename) ||
        /^\.{1,2}$/.test(image.filename) || image.subfolder.split('/').some(part => /^\.{1,2}$/.test(part) || /[:\x00]/.test(part))) return null;
    return image;
}

export function imageKey(value) {
    return JSON.stringify(sourceRef(value));
}

export function mergeResultImages(...batches) {
    const images = new Map();
    for (const batch of batches) {
        if (!Array.isArray(batch)) continue;
        for (const value of batch) {
            const image = sourceRef(value);
            if (image) images.set(JSON.stringify(image), image);
        }
    }
    return [...images.values()];
}

export function imageWidgetValue(image) {
    const source = sourceRef(image);
    if (!source) throw new Error('图片引用无效，请重新载入。');
    return [source.subfolder, source.filename].filter(Boolean).join('/') + ' [' + source.type + ']';
}

export function validPolygon(points) {
    if (!Array.isArray(points) || points.length < 3 ||
        points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) return false;
    const [x, y] = points[0];
    const second = points.find(([u, v]) => u !== x || v !== y);
    if (!second) return false;
    const [u, v] = second;
    return points.some(([a, b]) => Math.abs((u-x)*(b-y) - (v-y)*(a-x)) > 1e-8);
}

export function ensurePolygon(draft) {
    if (!validPolygon(draft.polygon)) draft.polygon = structuredClone(DEFAULT_POLYGON);
}

export function defaultDraft() {
    return {
        position: 'mask', maskKind: 'color', edit: 'semantic', text: '', replacement: null, material: '',
        colors: [{ color: '#27894e', threshold: 30 }], polygon: null,
        strokes: { color: [], polygon: [], annotation: [] },
        sam: { mode: 'bbox', boxes: [], points: [] },
    };
}

const BADGE_INTRINSIC_MATERIALS = Object.freeze({
    satin_gold: { label: '亚金', color: '#c8a86b', semantic: /(?:亚金|哑(?:光)?金|磨砂金|金色|金质|镀金|(?:satin|matte)\s*gold|\bgold\b)/i },
    satin_silver: { label: '亚银', color: '#c7cbd0', semantic: /(?:亚银|哑(?:光)?银|磨砂银|银色|银质|(?:satin|matte)\s*silver|\bsilver\b)/i },
});
const BADGE_MATERIAL_COLOR_POLICIES = Object.freeze({
    baked_enamel: 'preserve',
    transparent_lacquer: 'preserve',
    satin_gold: 'material_intrinsic',
    satin_silver: 'material_intrinsic',
    glitter: 'preserve',
    rhinestone: 'preserve',
});
const BADGE_INTRINSIC_PROMPTS = Object.freeze({
    satin_gold: '将目标表面原有底色替换为浅暖金色（参考 #C8A86B），呈现亚金缎面金属。让宽而柔和的金属反射沿原有曲面和浮雕分布，保留图案边界、原有光照方向和细节。暗部仍应清楚呈现暖金色，避免大面积黑块、透明孔洞和镜面反光。',
    satin_silver: '将目标表面的原有底色换成中性浅银灰色（参考 #C7CBD0），呈现亚银缎面金属。让宽而柔和的金属反射沿原有曲面和浮雕分布，保留轮廓、文字、光照方向和细节。中间调和暗部仍应清楚呈现银灰质感，避免大面积黑块、透明孔洞、镜面反光、纯白填色或灰色塑料质感。',
});
const BADGE_BASECOLOR_PROMPTS = Object.freeze({
    glitter: '在整个目标区域均匀加入极细、无色透明的闪粉颗粒，颗粒密度和亮度保持一致，只产生细小柔和的多点反光。严格保留原图 BaseColor、色相、饱和度、颜色分区和整体亮度，不得出现暗黑色表面、局部聚集团块、大颗亮片或高对比噪声。',
    rhinestone: '在整个目标区域均匀加入细小、浅层、无色透明的水钻晶体反光，晶体尺寸和间距一致，刻面细节克制，只折射已有画面。严格保留原图 BaseColor和整体亮度，不得出现明显凸起的珠宝感、深黑刻面、黑色孔洞、强烈明暗对比或越出目标范围的晶体。',
});
const MATERIAL_EDIT_ACTION = /(?:替换|改为|改成|换成|变成|转换为|转为|做成|呈现|生成|覆盖|赋予|应用|replace|change|convert)/i;

function resolveBadgeMaterialId(value, materialCatalog = null) {
    const text = String(value ?? '');
    if (BADGE_MATERIAL_COLOR_POLICIES[text]) return text;
    return Object.entries(materialCatalog || {})
        .find(([, material]) => String(material?.label || '') === text)?.[0] ||
        Object.entries(BADGE_INTRINSIC_MATERIALS).find(([, material]) => material.label === text)?.[0] ||
        text;
}

function profileForMaterial(id, materialCatalog = null) {
    const resolvedId = resolveBadgeMaterialId(id, materialCatalog);
    const colorPolicy = BADGE_MATERIAL_COLOR_POLICIES[resolvedId];
    if (!colorPolicy) return null;
    const rule = BADGE_INTRINSIC_MATERIALS[resolvedId];
    const catalogColor = materialCatalog?.[resolvedId]?.intrinsic_color_hex;
    return {
        id: resolvedId,
        label: materialCatalog?.[resolvedId]?.label || rule?.label || resolvedId,
        colorPolicy,
        intrinsicColorHex: rule
            ? /^#[0-9a-f]{6}$/i.test(String(catalogColor ?? ''))
                ? catalogColor
                : rule.color
            : null,
    };
}

export function semanticMaterialProfile(text, materialCatalog = null) {
    const description = String(text ?? '');
    const action = MATERIAL_EDIT_ACTION.exec(description);
    if (!action) return null;
    const afterAction = description.slice(action.index + action[0].length);
    const materials = Object.entries(BADGE_INTRINSIC_MATERIALS);
    const target = materials.find(([, rule]) => rule.semantic.test(afterAction)) ??
        materials.find(([, rule]) => rule.semantic.test(description));
    if (target) return profileForMaterial(target[0], materialCatalog);
    return null;
}

export function usesBadgeMaterialCrop(draft, kind, profile, quality, materialCatalog = null) {
    return kind === 'badge' && draft.position === 'mask' && draft.edit === 'material' &&
        profile?.provider === 'gpt-image-2.5-sunburst' &&
        ['low', 'medium', 'high'].includes(quality ?? profile.parameters.quality?.default) &&
        Boolean(badgeEditMaterial(draft, materialCatalog));
}

export function editReferenceCount(draft, kind, profile, quality, materialCatalog) {
    if (draft.edit === 'replace' || usesBadgeMaterialCrop(draft, kind, profile, quality, materialCatalog)) return 3;
    return requiresEditGuide(draft, kind, materialCatalog) ? 2 : 1;
}

export function isSavedEditCandidate(output, id) {
    if (output[id]?.inputs.filename_prefix?.startsWith('DAELab/LocalEditCandidates/')) return true;
    // Expanded outputs are named <parent>.<call>.<iteration>.raw_panel.
    return id.endsWith('.raw_panel') && output[id.split('.')[0]]?.class_type === 'DAELAB.BadgeApp87V1';
}

export function requiresEditGuide(draft, kind, materialCatalog = null) {
    return draft.position === 'annotation' || draft.edit === 'replace' ||
        (kind === 'badge' && draft.position === 'mask' && badgeEditMaterial(draft, materialCatalog)?.id === 'satin_silver');
}

function badgeEditMaterial(draft, materialCatalog) {
    if (draft.edit === 'material') return profileForMaterial(draft.material, materialCatalog);
    if (draft.edit === 'semantic' && draft.position === 'mask') return semanticMaterialProfile(draft.text, materialCatalog);
    return null;
}

export function setPosition(draft, position, kind) {
    draft.position = position;
    if (!editModes(position, kind).includes(draft.edit)) draft.edit = 'semantic';
}

function addNode(output, id, classType, inputs) {
    output[id] = { class_type: classType, inputs };
    return [id, 0];
}

function startPrompt(base) {
    const output = {};
    const image = addNode(output, '1', 'LoadImage', { image: imageWidgetValue(base) });
    return { output, image };
}

function finishPrompt(output, image, prefix) {
    addNode(output, OUTPUT_ID, 'SaveImage', { images: image, filename_prefix: prefix });
    return output;
}

export function compileEdit({ base, draft, materialCatalog = null, kind = '', width, height, mask, guide, profile, seed, quality, additionalText = '', count = 1 }) {
    const { position, edit } = draft;
    if (!editModes(position, kind).includes(edit)) throw new Error('此位置选择方式不支持该修改方式。');
    if (!profile) throw new Error('此阶段没有可用的图像编辑模型。');
    const fields = profile.execution.inputs;
    const reference = index => `${fields.references}.image_${index}`;
    const { output, image } = startPrompt(base);
    if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
        throw new Error('底图尺寸无效。');
    }
    const description = String(draft.text ?? '').trim();
    const details = String(additionalText).trim();
    if (quality !== undefined && !profile.parameters.quality.values.includes(quality)) {
        throw new Error('此模型不支持所选质量。');
    }
    const common = '保持图一的构图、透视、文字和未要求修改的内容。';
    const hasMask = position === 'mask';
    const references = { [reference(1)]: image };
    const annotationGuide = '图一是原图，图二的红色圈线仅指示要改的对象，请按要求修改该对象，并移除圈线。';
    const maskGuide = '图一是要修改的原图。图二的红色覆盖只标出图一中要修改的区域。以图一为底图，不复制红色标记。';
    const materialLocation = hasMask ? '仅修改编辑遮罩选中区域的表面材质。' : annotationGuide + '仅修改该对象的表面材质。';
    const loadedMask = hasMask ? addNode(output, '2', 'LoadImageMask', { image: imageWidgetValue(mask), channel: 'red' }) : null;
    // Some host decoders introduce gray edge values even in binary PNGs.
    const maskRef = loadedMask ? addNode(output, '14', 'ThresholdMask', { mask: loadedMask, value: 0.5 }) : null;
    const badgeMasked = kind === 'badge' && hasMask;
    const badgeMaterial = kind === 'badge' ? badgeEditMaterial(draft, materialCatalog) : null;
    if (usesBadgeMaterialCrop(draft, kind, profile, quality, materialCatalog)) {
        const materialQuality = quality ?? profile.parameters.quality.default;
        // The panel's binary upload is authoritative. Its geometry is never inferred from source colors.
        const local = {};
        for (const [index, outputId] of editOutputIds(count).entries()) {
            const request = {
                stage: 'local', edit_mode: 'material', apply: true, count: 1,
                image: sourceRef(base), panel_mask_v1: sourceRef(mask), material_id: badgeMaterial.id,
                model: profile.provider, quality: materialQuality, additional_text: details,
                seed: (seed + index) & 0x7fffffff,
            };
            const result = addNode(local, index ? '6_' + index : '6', 'DAELAB.BadgeApp87V1', {
                request_json: JSON.stringify(request),
            });
            addNode(local, outputId, 'SaveImage', { images: result, filename_prefix: 'DAELab/LocalEdit' });
        }
        return local;
    }
    const guidedSilver = badgeMasked && badgeMaterial?.id === 'satin_silver' && Boolean(sourceRef(guide));
    if (!hasMask || edit === 'replace' || guidedSilver) {
        references[reference(2)] = addNode(output, '3', 'LoadImage', { image: imageWidgetValue(guide) });
    }
    let prompt;

    if (edit === 'replace') {
        references[reference(3)] = addNode(output, '4', 'LoadImage', { image: imageWidgetValue(draft.replacement) });
        const instruction = hasMask
            ? '图一是原图。图二中的红色覆盖区指示修改位置，图三是替换素材。按图一的透视、比例和光线在该位置重绘图三所示的对象，不保留图二的覆盖色。'
            : annotationGuide + '图三是替换素材。按图一的透视、比例和光线在该位置重绘图三所示的对象。';
        prompt = instruction + common + (details ? '\n' + details : '');
    } else if (edit === 'material') {
        if (!draft.material) throw new Error('请选择材质。');
        const intrinsicPrompt = BADGE_INTRINSIC_PROMPTS[badgeMaterial?.id];
        const preservePrompt = BADGE_BASECOLOR_PROMPTS[badgeMaterial?.id];
        const preserveBaseColor = badgeMaterial?.colorPolicy === 'preserve';
        prompt = intrinsicPrompt
            ? (guidedSilver ? maskGuide : materialLocation) + intrinsicPrompt + common + (details ? '\n' + details : '')
            : preservePrompt
                ? materialLocation + preservePrompt + common + (details ? '\n' + details : '')
            : addNode(output, '5', 'GPTImage2MaterialPrompt', {
                material_id: materialCatalog?.[draft.material]?.label || draft.material,
                base_prompt: (preserveBaseColor
                    ? materialLocation + '严格保持原图 BaseColor、色相、饱和度、颜色分区和整体明度，只改变颗粒、透明层、晶体或表面光学响应。'
                    : materialLocation) + common,
                additional_details: details,
            });
    } else {
        if (!description) throw new Error('请输入修改描述。');
        const location = guidedSilver ? maskGuide : hasMask ? '只修改指定遮罩内的区域。' : annotationGuide;
        const finish = badgeMaterial?.id === 'satin_silver' ? BADGE_INTRINSIC_PROMPTS.satin_silver : '';
        prompt = location + finish + common + '\n' + description;
    }

    const inputs = {
        ...Object.fromEntries(Object.entries(profile.parameters).map(([key, rule]) => [fields[key], rule.default])),
        [profile.execution.modelField]: profile.provider,
        [fields.prompt]: prompt,
        [fields.seed]: seed,
        ...references,
    };
    if (hasMask && edit !== 'replace' && !guidedSilver) inputs[fields.mask] = maskRef;
    if (badgeMasked && fields.background) inputs[fields.background] = 'opaque';
    if (quality !== undefined) inputs[fields.quality] = quality;
    const outputs = editOutputIds(count);
    for (const [index, outputId] of outputs.entries()) {
        const suffix = index ? '_' + index : '';
        const generation = { ...inputs, [fields.seed]: (seed + index) & 0x7fffffff };
        let result = addNode(output, '6' + suffix, 'OpenAIGPTImageNodeV2', generation);
        if (badgeMasked && badgeMaterial) {
            // Comfy schedules ready output nodes before the synchronous postprocessors.
            addNode(output, '13' + suffix, 'SaveImage', {
                images: result, filename_prefix: 'DAELab/LocalEditCandidates/' + badgeMaterial.id,
            });
        }
        if (hasMask) {
            // Each candidate is aligned to the base dimensions before compositing.
            const candidate = addNode(output, '7' + suffix, 'ImageScale', { image: result, upscale_method: 'bilinear', width, height, crop: 'disabled' });
            let constrained = candidate;
            if (badgeMaterial) {
                const neutralHeight = addNode(output, '11' + suffix, 'SolidMask', { value: 0, width, height });
                const preserveBaseColor = badgeMaterial.colorPolicy === 'preserve';
                constrained = addNode(output, '10' + suffix, 'BadgeMaterialConstraintV1', {
                    base_image: image,
                    candidate_image: candidate,
                    flat_image: image,
                    height_map: neutralHeight,
                    region_mask: maskRef,
                    color_policy: badgeMaterial.colorPolicy,
                    intrinsic_color_hex: badgeMaterial.intrinsicColorHex || '#808080',
                    mean_chroma_limit: 0.02,
                    p95_chroma_limit: 0.05,
                    median_low_frequency_lightness_limit: 0.03,
                    high_frequency_strength: preserveBaseColor ? 0 : 1,
                    material_id: badgeMaterial.id,
                    material_strength: 1,
                    mid_frequency_strength: preserveBaseColor ? 0 : 1,
                    minimum_visible_mean: 0.006,
                    minimum_visible_p95: 0.025,
                    pattern_seed: generation[fields.seed],
                    deterministic_fallback: false,
                    preserve_optics: true,
                    preserve_base_lightness: preserveBaseColor,
                });
            }
            const composite = addNode(output, '8' + suffix, 'BadgeDeterministicComposite', {
                previous_master: image, edit_candidate: constrained, edit_mask: maskRef,
            });
            result = badgeMaterial
                ? addNode(output, '9' + suffix, 'DAELAB.Badge87MaterialDiagnosticsV1', {
                    base: image, raw: result, corrected: constrained, composite, mask: maskRef,
                    policy_json: JSON.stringify({
                        enforce_visibility: true, maximum_raw_black_fraction: 0.15,
                        minimum_raw_visible_mean: 0.006, minimum_raw_visible_p95: 0.025,
                        maximum_raw_transparent_fraction: 0.05,
                        minimum_visible_mean: 0.006, minimum_visible_p95: 0.025,
                    }),
                    save_stages: false,
                })
                : composite;
        }
        addNode(output, outputId, 'SaveImage', { images: result, filename_prefix: 'DAELab/LocalEdit' });
    }
    return output;
}

export function compileCutout({ base, mode, model, draft, width, height }) {
    const { output, image } = startPrompt(base);
    if (mode === 'rmbg') {
        if (!model) throw new Error('请选择主体物抠图模型。');
        const result = addNode(output, '2', 'RMBG', {
            image, model, background: 'Alpha', background_color: '#ffffff', process_res: 1024,
            sensitivity: 1, mask_blur: 0, mask_offset: 0, invert_output: false, refine_foreground: false,
        });
        return finishPrompt(output, result, 'DAELab/Cutout/RMBG');
    }
    if (mode !== 'sam') throw new Error('抠图模式无效。');
    const pixelBox = ({ start, end }, index) => ({
        id: 'box-' + index, x1: Math.min(start[0], end[0]) * width, y1: Math.min(start[1], end[1]) * height,
        x2: Math.max(start[0], end[0]) * width, y2: Math.max(start[1], end[1]) * height,
    });
    const positive = draft.boxes.filter(box => !box.negative).map(pixelBox);
    const negative = draft.boxes.filter(box => box.negative).map(pixelBox);
    const pixelPoints = sign => draft.points.filter(point => point.negative === sign).map(({ at }, index) => ({
        id: 'point-' + index, x: at[0] * width, y: at[1] * height,
    }));
    if (draft.mode === 'bbox' ? !positive.length : !positive.length && !pixelPoints(false).length) {
        throw new Error('请在底图上框选或标记要保留的物体。');
    }
    const loader = addNode(output, '2', 'LoadSAM3Model', { precision: 'auto', compile: false });
    // The registered collector runs inference in the SAM3 plugin's own environment.
    const prompts = draft.mode === 'bbox'
        ? positive.map(box => ({
            id: box.id, positive_boxes: [box], negative_boxes: negative,
        }))
        : [{
            id: 'cutout', positive_boxes: positive, negative_boxes: negative,
            positive_points: pixelPoints(false), negative_points: pixelPoints(true),
        }];
    const collector = addNode(output, '3', 'SAM3InteractiveCollector', {
        image, sam3_model_config: loader, multi_prompts_store: JSON.stringify(prompts),
    });
    const merged = addNode(output, '4', 'Masks Combine Batch', { masks: collector });
    const refined = addNode(output, '5', 'MaskFix+', { mask: merged, erode_dilate: 0, fill_holes: 26, remove_isolated_pixels: 0, smooth: 0, blur: 0 });
    const result = addNode(output, '6', 'AILab_MaskExtractor', {
        image, mask: refined, mode: 'extract_masked_area', background: 'Alpha', background_color: '#FFFFFF',
    });
    return finishPrompt(output, result, 'DAELab/Cutout/SAM3');
}
