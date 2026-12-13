import {editDocument, editJournal, readWithBackoff} from './image_editing_recovery.mjs?v=20261211-host-receipts';
import { createValueSlider } from './value_slider.mjs?v=centered-thumb';
import { app } from '/scripts/app.js';
import { api } from '/scripts/api.js';
import { getRootGraphSafely, isNodeAvailableInAppMode } from './app_mode_bypass_model.mjs';
import { buildImageViewPath } from './app_mode_load_image_preview_model.mjs';
import { appResultGroups, createAppResultView, writeResultDrag } from './app_mode_image_results.mjs?v=20261204-result-undo';
import { getBadgeNativeQueue } from './badge_app_prototype.js?v=20261119-build-menu';
import { localImageFromDrop } from './badge_image_drop_87.mjs?v=20260917-drop-1';
import { queueBadge87 } from './badge_execution_87_queue.mjs?v=20261211-host-receipts';
import { applyCompactGroupSelection } from './compact_color_group_controls.mjs';
import { createMaskGroupList, createMaskGroupRow, createMaskGroupToolbar, styleMaskGroupPanel } from './mask_color_group_list.mjs?v=20261208-threshold-fill';
import { MAX_MASK_V1_GROUPS } from './multi_color_mask_v1_model.mjs?v=20260901-1';
import { BADGE_APP_PALETTE } from './badge_ui_styles.mjs';
import { attachBadgeColorPicker } from './badge_color_picker.mjs?v=20261201-sticky-color-reference';
import { createReferenceImageCard } from './exhibition_reference_card.mjs?v=reference-clear-focus';
import { exhibitionMarker, saveExhibitionResult, selectExhibitionPromptOutput } from './exhibition_generation_model.mjs?v=20261202-app-results';
import { createReferenceImageGallery, createReferenceImageToolbar, REFERENCE_IMAGE_EMPTY_TEXT } from './reference_image_controls.mjs?v=reference-empty-state';
import { uploadBadgeImage } from './badge_image_upload.mjs';
import { captureGenerationHistory, changeGenerationGraph, generationFold, generationLoadIdentity, normalizeCountDraft, validGenerationCount, workflowRunOwner } from './generation_ui_model.mjs';
import { accessModelReason, findAccessModel, loadModelAccess } from './model_access.mjs?v=20261119-model-matching';
import { createGenerationConfigPanel } from './generation_config_panel.mjs?v=20261204-quality-row-capabilities';
import { executionPriceInput, generationPriceEstimator } from './generation_price.mjs';
import { bindCreativeButton } from './vendor/generation-ui-shared/creative_button.mjs';
import { bindCreativeField } from './vendor/generation-ui-shared/creative_field.mjs';
import { REGION_KEY, BUILD_RESULTS_CHANGED, mergeResultImages, OUTPUT_ID, EXHIBITION_EDIT_MAX, editOutputIds, DEFAULT_POLYGON, editModes, requiresEditGuide, usesBadgeMaterialCrop, editReferenceCount, isSavedEditCandidate, compileEdit, compileCutout, defaultDraft, ensurePolygon, imageKey, imageWidgetValue, installedRmbgModel, setPosition, sourceRef, validPolygon } from './image_editing_model.mjs?v=20261212-material-crop';
import { createSelectionEditor } from './image_editing_selection.mjs?v=dirty-brush';
import { attachPreviewResize, previewHeightSetting } from './preview_resize.mjs';
import { wrapMaterialIndex } from './material_prompt_model.mjs';
import { catalogEntries, makeCatalogThumbnailUrl, renderThumbnailGrid, resolveCatalogId } from './thumbnail_selector.mjs';

const ROOT = '[data-testid="linear-widgets"]';
const RIGHT = '[data-testid="linear-right-panel"]';
const LEFT = '[data-testid="linear-center-panel"]';
const IMAGE_TYPES = /^image\/(png|jpeg|webp)$/;
const STAGES = [['build','效果图生成'],['local','局部修改'],['cutout','抠图']];
const runtime = new WeakMap();
let enqueueing = false;

function element(tag, parent, text, className) {
    const control = document.createElement(tag);
    if (text) control.textContent = text;
    if (className) control.className = className;
    parent?.append(control);
    return control;
}

function nodeImage(graph, id) {
    return sourceRef(graph.getNodeById(id)?.widgets?.find(widget => widget.name === 'image')?.value);
}

function workspaceState(graph, stage, marker) {
    const appState = graph.extra[REGION_KEY].workspaces ??= {};
    if (appState[stage]) return appState[stage];
    const legacy = stage === 'local' && graph.extra.daelabBadgePrototypeV1?.localTargets;
    const base = nodeImage(graph, marker[stage]) || sourceRef(legacy?.existing) || sourceRef(legacy?.generated);
    const isV2Cutout = stage === 'cutout' && exhibitionMarker(graph)?.layout === 'four-tabs-v2';
    const state = { base, drafts: {}, history: [], mode:isV2Cutout ? 'sam' : 'rmbg', model:'RMBG-2.0' };
    if (base && stage === 'local') {
        const saved = legacy?.drafts?.[imageKey(base)];
        const draft = defaultDraft();
        const polygonId = marker.kind === 'badge' ? 142 : 673;
        const polygonNode = graph.getNodeById(polygonId);
        let shape = saved?.polygon;
        if (!shape) {
            try {
                const candidate = JSON.parse(polygonNode?.properties?.polygon_info || 'null');
                const prefix = 'load-image:' + (marker.sources?.[stage] ?? marker[stage]) + ':';
                if (candidate?.image?.startsWith(prefix) && imageKey(candidate.image.slice(prefix.length)) === imageKey(base)) shape = candidate;
            } catch { /* No prior polygon draft. */ }
        }
        if (shape) draft.legacyShape = shape;
        try {
            const color = JSON.parse(saved?.color || graph.getNodeById(104)?.widgets?.find(widget => widget.name === 'multi_color_mask_v1_panel')?.value || '{}');
            const groups = color.groups?.filter(group => /^#[a-f\d]{6}$/i.test(group.color));
            if (groups?.length) draft.colors = groups.map(({color,threshold,invert}) => ({color,threshold:Number.isFinite(Number(threshold))?Number(threshold):30,invert:Boolean(invert)}));
        } catch { /* Preserve the default group for malformed legacy data. */ }
        state.drafts[imageKey(base)] = draft;
    }
    appState[stage] = state;
    return state;
}

function restoreLegacyShape(draft, width, height) {
    const shape = draft.legacyShape;
    if (!shape) return;
    delete draft.legacyShape;
    const dimensions = shape.stateImageSize ?? shape.image_size;
    const oldWidth = dimensions?.width || width;
    const oldHeight = dimensions?.height || height;
    const unit = number => Math.max(0,Math.min(1,number));
    const convert = point => [unit(Number(point.x ?? point[0])/oldWidth),unit(Number(point.y ?? point[1])/oldHeight)];
    const polygons = (shape.polygons || (shape.points ? [shape.points] : []))
        .map(polygon => (polygon.points ?? polygon).map(convert));
    const savedIndex = shape.selectedIndex ?? 0;
    const activeIndex = validPolygon(polygons[savedIndex]) ? savedIndex : polygons.findIndex(validPolygon);
    draft.polygon = polygons[activeIndex] ?? null;
    draft.extraPolygons = polygons.filter((points,index)=>index!==activeIndex && validPolygon(points));
    draft.strokes.polygon = (shape.brushStrokes ?? shape.brush_strokes ?? []).filter(stroke=>stroke.diameter>0)
        .map(stroke => ({size:stroke.diameter,points:stroke.points.map(point=>[unit(point.x),unit(point.y)])}));
    draft.maskKind = 'polygon';
}

async function upload(file, prefix = 'source') {
    if (!IMAGE_TYPES.test(file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片。');
    const extension = { 'image/png':'png','image/jpeg':'jpg','image/webp':'webp' }[file.type];
    const data = new FormData();
    data.set('image', file, prefix + '-' + crypto.randomUUID() + '.' + extension);
    data.set('type', 'input');
    data.set('subfolder', 'daelab-image-editor');
    const response = await api.fetchApi('/upload/image', {method:'POST',body:data});
    if (!response.ok) throw new Error('图片上传失败，请重试。');
    const {name:filename,subfolder,type} = await response.json();
    const result = sourceRef({filename,subfolder,type});
    if (!result) throw new Error('上传后未收到有效图片引用。');
    return result;
}

async function uploadCanvas(canvas, name) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('无法导出选区，请重新载入底图。');
    return upload(blob, name);
}

async function json(path) {
    const response = await api.fetchApi(path);
    if (!response.ok) throw new Error('ComfyUI 未提供所需能力。');
    return response.json();
}

async function stopQueuedPrompt(promptId) {
    const post = async (path, payload) => {
        const response = await api.fetchApi(path, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
        });
        if (!response.ok) throw new Error('ComfyUI 未能停止本次修改。');
    };
    await post('/queue', {delete: [promptId]});
    await post('/interrupt', {prompt_id: promptId});
}

async function runPrompt(graph, output, outputId = OUTPUT_ID, cancellation, tracking) {
    const outputIds = Array.isArray(outputId) ? outputId : [outputId];
    if (enqueueing || app.processingQueue) throw Object.assign(new Error('已有任务正在提交，请稍后重试。'), {beforeSend:true});
    const compiled = {output, workflow: graph.serialize()};
    if (tracking) compiled.workflow = {...compiled.workflow, daelabLocalEditIntent: tracking.id};
    let receipt;
    enqueueing = true;
    try {
        receipt = await queueBadge87(app,api,getBadgeNativeQueue() || app.queuePrompt,graph,compiled);
    } finally { enqueueing = false; }
    if (tracking) await tracking.received(receipt.prompt_id);
    return waitForEdit(receipt, output, outputIds, cancellation, tracking);
}

async function waitForEdit(receipt, output, outputIds, cancellation, tracking) {
    const deadline = Date.now() + 20*60*1000;
    let stopSent = false;
    while (Date.now() < deadline) {
        if (cancellation?.requested && !stopSent) {
            try {
                await stopQueuedPrompt(receipt.prompt_id);
                stopSent = true;
            } catch (error) {
                cancellation.requested = false;
                cancellation.onFailure(error);
            }
        }
        // A tracked edit can resume from its receipt when its panel is reopened.
        const history = await readWithBackoff(() => tracking && !tracking.current()
            ? null : json('/history/' + encodeURIComponent(receipt.prompt_id)));
        if (tracking && (!history || !tracking.current())) return null;
        const record = history[receipt.prompt_id];
        if (stopSent && !record) {
            const queue = await json('/queue');
            const queued = [...queue.queue_running, ...queue.queue_pending].some(item => item[1] === receipt.prompt_id);
            if (!queued) throw new Error('本地队列已无此任务，付费结果待核对。');
        }
        if (record?.status?.status_str === 'error') {
            const failure = record.status.messages?.find(([kind]) => ['execution_error','execution_interrupted'].includes(kind))?.[1];
            const savedCandidates = Object.entries(record.outputs ?? {})
                .filter(([id]) => isSavedEditCandidate(output, id))
                .flatMap(([, value]) => (value.images ?? []).map(sourceRef).filter(Boolean))
                .map(ref => [ref.subfolder, ref.filename].filter(Boolean).join('/'));
            const candidateNotice = savedCandidates.length ? ' 原始候选图已保存于 output/' + savedCandidates.join('；output/') + '。' : '';
            throw new Error((failure?.exception_message || '处理失败。') + candidateNotice);
        }
        if (record?.outputs) {
            const groups = outputIds.map(id => (record.outputs[id]?.images ?? []).map(sourceRef).filter(Boolean));
            if (groups.every(group => group.length)) return groups.flat();
            if (record.status?.completed) throw new Error('任务已结束，未保存结果，付费状态待核对。');
        }
        await new Promise(resolve => setTimeout(resolve,750));
    }
    throw new Error('等待结果超时，请检查 ComfyUI 队列。');
}

function stageRuntime(graph, stage, state) {
    const v2 = exhibitionMarker(graph)?.layout === 'four-tabs-v2';
    const owner = v2 ? workflowRunOwner(app, graph) : graph;
    let map = runtime.get(owner);
    if (!map) runtime.set(owner, map = new Map());
    if (!map.has(stage) || (owner === graph && map.get(stage).state !== state)) {
        map.set(stage, { owner, state, busy: false, message: '', error: '', views: new Set(), pendingRecords: [] });
    }
    return map.get(stage);
}

function addImage(parent, image, label) {
    const preview = element('img',parent);
    preview.src = api.apiURL(buildImageViewPath(image));
    preview.alt = label;
    preview.draggable = true;
    preview.addEventListener('dragstart',event=>writeResultDrag(event,image,path=>api.apiURL(path)));
    return preview;
}

function makeUpload(parent, { onLoad, onClear, onError, events, live, sourceNode, selection }) {
    const input = element('input', parent);
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.hidden = true;
    const make = (tag, label, container) => element(tag, container, label);
    const createButton = (label, container, action) => {
        const control = make('button', label, container);
        control.type = 'button';
        control.onclick = action;
        return control;
    };
    const toolbar = createReferenceImageToolbar({
        make, button: createButton, parent,
        onBrowse: () => gallery.open(), onUpload: () => input.click(),
        onClear: onClear ? () => {
            if (!live() || !selection()) return;
            ++request;
            onClear();
            toolbar.upload.focus({ preventScroll: true });
        } : null,
    });
    const gallery = createReferenceImageGallery({
        make, button: createButton, sourceNode,
        imageWidget: () => ({
            value: selection() ? imageWidgetValue(selection()) : '',
            options: sourceNode()?.widgets?.find(widget => widget.name === 'image')?.options,
        }),
        live, select: value => void choose(null, value),
        imageURL: path => api.apiURL(path), opener: () => toolbar.browse,
    });
    parent.append(gallery.dialog);
    events.signal.addEventListener('abort', () => {
        gallery.dialog.close();
        toolbar.dispose();
    }, { once: true });
    let request = 0;
    async function choose(file, image) {
        if (!live()) return;
        const current = ++request;
        try {
            if (file && !IMAGE_TYPES.test(file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片。');
            const next = sourceRef(file ? await uploadBadgeImage(api, file) : image);
            if (current !== request || !live()) return;
            if (!next) throw new Error('请拖入本机图片或 ComfyUI 的历史结果。');
            await onLoad(next);
        } catch (error) {
            if (current === request && live()) onError(error.message);
        }
    }
    input.addEventListener('change',()=>{ if(input.files[0]) void choose(input.files[0]); input.value = ''; },{signal:events.signal});
    const target = parent;
    target.addEventListener('dragover',event=>{event.preventDefault();target.dataset.over='true';},{signal:events.signal});
    target.addEventListener('dragleave',event=>{if(!target.contains(event.relatedTarget))delete target.dataset.over;},{signal:events.signal});
    target.addEventListener('drop',event=>{
        event.preventDefault(); event.stopPropagation(); delete target.dataset.over;
        const ref = localImageFromDrop(event.dataTransfer,location.href);
        void choose(ref ? null : event.dataTransfer.files[0],ref);
    },{signal:events.signal});
    return {
        update(value, label) {
            if (!live() && gallery.dialog.open) gallery.dialog.close();
            toolbar.upload.title = label;
            toolbar.upload.setAttribute('aria-label', label);
            if (toolbar.clear) toolbar.clear.disabled = !live() || !value;
            toolbar.filename.textContent = value?.filename || '';
            toolbar.filename.title = value ? [value.subfolder, value.filename].filter(Boolean).join('/') : '';
        },
    };
}

function mount(graph, root, stage, marker) {
    const state = workspaceState(graph,stage,marker);
    const session = stageRuntime(graph,stage,state);
    const events = new AbortController(), releases = [];
    const cutout = stage === 'cutout';
    const v2 = exhibitionMarker(graph)?.layout === 'four-tabs-v2';
    const stageNode = () => graph.getNodeById(marker[stage]);
    const sourceNode = () => graph.getNodeById(marker.sources?.[stage] ?? marker[stage]);
    // The V2 editors keep their own images and can compile independent prompts without an anchor.
    const available = () => {
        const anchor = stageNode();
        if (anchor || !v2) return isNodeAvailableInAppMode(anchor);
        const source = sourceNode();
        return source?.type === 'LoadImage' && isNodeAvailableInAppMode(source);
    };
    const panel = element('section',root,null,'cnl-image-editing');
    panel.dataset.stage = stage;
    let source = null, sourceLoading = false, disposed = false, tool = '', activeColor = 0, imageRequest = 0;
    let previewingMask = false;
    let error = '', schema = [], rmbgFiles = null, checkpoint = null;
    const exhibitionLocal = !cutout && marker.kind === 'exhibition';
    const defaultBatchCount = exhibitionLocal ? EXHIBITION_EDIT_MAX : 1;
    let editAccess;
    const profileFor = model => findAccessModel(editAccess, model);
    const qualitiesFor = model => profileFor(model)?.parameters.quality.values ?? [];
    const localConfig = () => {
        const model = profileFor(state.generation?.model) ?? profileFor();
        const qualities = qualitiesFor(model?.id);
        const quality = state.generation?.quality;
        return {
            model: model?.id,
            quality: qualities.includes(quality) ? quality :
                qualities.includes('medium') ? 'medium' : model?.parameters.quality.default,
            count: validGenerationCount(state.generation?.count, EXHIBITION_EDIT_MAX) ? state.generation.count : defaultBatchCount,
        };
    };
    const currentDocument = () => editDocument(app.extensionManager?.workflow?.activeWorkflow);
    const journalFor = document => editJournal(api, [document, stage, String(marker[stage])]);
    let pending = null, journalDocument, refreshing = false, recoveryTimer, recoveryError = '';
    const recoveryBlocked = () => !cutout && (Boolean(pending) || Boolean(recoveryError) || !journalDocument || journalDocument !== currentDocument());
    function needsRecovery(task) {
        return task && !(task.phase === 'complete' && state.history.some(record => record.id === task.id + ':0'));
    }
    function scheduleRecovery(delay = 2000) {
        clearTimeout(recoveryTimer);
        if (!cutout && active()) recoveryTimer = setTimeout(syncCurrent, delay);
    }
    async function syncCurrent() {
        if (cutout || refreshing || !active()) return;
        // A remounted panel can share an in-flight submission with its previous view.
        if (session.busy) return scheduleRecovery();
        clearTimeout(recoveryTimer);
        refreshing = true;
        const document = currentDocument();
        const current = () => active() && saved() && document === currentDocument();
        try {
            if (!document) throw new Error('当前工作流标识不可用。');
            const journal = journalFor(document);
            const task = await journal('read');
            if (!current()) return;
            if (task !== null && (!task?.id || !task.promptId)) throw new Error('修改记录不完整，正在重试。');
            journalDocument = document;
            recoveryError = '';
            pending = needsRecovery(task) ? task : null;
            if (!pending) return;
            const history = await json('/history/' + encodeURIComponent(task.promptId));
            if (!current()) return;
            const record = history[task.promptId];
            const groups = task.outputIds.map(id => (record?.outputs?.[id]?.images ?? []).map(sourceRef).filter(Boolean));
            if (groups.length && groups.every(group => group.length)) {
                if (await finishRecovered(document,task,groups.flat())) {
                    session.error = '';
                    session.message = '处理完成。';
                }
                return;
            }
            // Only the host can distinguish a missing history entry from a queued job.
            const remaining = await journal('reconcile', {claimId:task.id});
            if (!current()) return;
            if (remaining !== null && remaining?.id !== task.id) throw new Error('修改记录已变化，正在重试。');
            pending = remaining;
        } catch (failure) {
            if (current()) recoveryError = failure.message || '暂时无法核对修改状态。';
        } finally {
            refreshing = false;
            if (active()) {
                if (document !== currentDocument()) scheduleRecovery(0);
                else if (pending || recoveryError) scheduleRecovery(recoveryError ? 5000 : 2000);
                render();
            }
        }
    }
    const editReason = () => cutout ? '' : accessModelReason(editAccess, localConfig().model);
    if (!cutout) void loadModelAccess(api, marker.kind, 'edit').then(access => {
        editAccess = access;
        if (active()) refreshJob();
    });
    const epoch = generationLoadIdentity(graph);
    const active = () => !disposed && graph === getRootGraphSafely(app) && epoch === generationLoadIdentity(graph) &&
        (!v2 || workflowRunOwner(app, graph) === session.owner);
    const saved = () => graph.extra?.[REGION_KEY]?.workspaces?.[stage] === state;
    const key = () => imageKey(state.base);
    const draft = () => state.drafts[key()] ?? (state.drafts[key()] = defaultDraft());
    const refreshJob = () => { for (const refresh of session.views) refresh(); };
    const persist = () => {
        graph.setDirtyCanvas?.(true,true);
        captureGenerationHistory(app,graph);
    };
    const changed = () => { persist(); render(); };
    const resizePreview = (frame, key, label, options) => {
        const resize = attachPreviewResize(frame, {
            label, live: () => active() && available(),
            setting: previewHeightSetting(graph, stage + '.' + key, () => captureGenerationHistory(app, graph)),
            ...options,
        });
        releases.push(resize.dispose);
        return resize;
    };
    const signal = events.signal;
    const onError = message => { error = message; if (!disposed) render(); };
    const button = (parent,label,callback,icon,iconOnly=false) => {
        const control = element('button',parent,icon ? null : label);
        control.type = 'button';
        if (icon) {
            control.classList.add('cnl-edit-icon-button');
            const glyph = element('span',control,null,'cnl-edit-button-icon');
            glyph.setAttribute('aria-hidden','true');
            glyph.style.setProperty('--cnl-edit-icon',`url("${new URL(`./vendor/remixicon/${icon}.svg`,import.meta.url).href}")`);
            if (iconOnly) {
                control.setAttribute('aria-label',label);
                control.title = label;
            } else {
                element('span',control,label,'cnl-edit-button-label');
            }
        }
        control.onclick = callback;
        releases.push(bindCreativeButton(control));
        return control;
    };
    const field = control => { releases.push(bindCreativeField(control)); return control; };
    const section = label => {
        const container = element('section',panel,null,'cnl-edit-card');
        if (label) element('h3',container,label);
        return container;
    };
    const toggleRow = (parent,label,options,read,write,tablist=false) => {
        const row = element('div',parent,null,'cnl-edit-choices');
        row.setAttribute('role',tablist?'tablist':'group');
        row.setAttribute('aria-label',label);
        const buttons = options.map(([value,text,icon]) => [value,button(row,text,()=>{write(value);changed();},icon)]);
        if(tablist) {
            for(const [,control] of buttons)control.setAttribute('role','tab');
            row.addEventListener('keydown',event=>{
                const current=buttons.findIndex(([,control])=>control===event.target);
                if(current<0)return;
                const length=buttons.length;
                const index={ArrowLeft:(current+length-1)%length,ArrowRight:(current+1)%length,Home:0,End:length-1}[event.key];
                if(index===undefined)return;
                event.preventDefault();buttons[index][1].click();buttons[index][1].focus();
            },{signal});
        }
        return {row,buttons,refresh(){
            for(const [value,control] of buttons){
                const current=read()===value;
                control.setAttribute(tablist?'aria-selected':'aria-pressed',String(current));
                if(tablist)control.tabIndex=current?0:-1;
            }
        }};
    };

    const cutoutSettings = cutout ? section(null) : null;
    const mode = cutoutSettings && toggleRow(cutoutSettings,'抠图方式',[
        ['rmbg','主体物抠图'],['sam','识别物体抠图'],
    ],()=>state.mode,value=>{state.mode=value;},true);
    mode?.row.classList.add('cnl-edit-segmented-choices');
    const modelDetails = cutoutSettings && element('div',cutoutSettings,null,'cnl-edit-cutout-model');
    const modelIntro = modelDetails && element('p',modelDetails,null,'cnl-edit-hint');
    const modelRow = modelDetails && element('label',modelDetails,'模型文件','cnl-edit-row');
    const model = modelRow && field(element('select',modelRow));
    const checkpointRow = modelDetails && element('p',modelDetails);
    const rmbgState = modelDetails && element('p',modelDetails,null,'cnl-edit-hint');
    if (modelDetails) {
        modelDetails.id = 'cnl-cutout-model-' + crypto.randomUUID();
        modelDetails.setAttribute('role','tabpanel');
        modelDetails.tabIndex = 0;
        for (const [value,control] of mode.buttons) {
            control.id = modelDetails.id + '-' + value;
            control.setAttribute('aria-controls',modelDetails.id);
        }
        model.addEventListener('change',()=>{state.model=model.value;changed();},{signal});
    }
    const inputBlock = section(null);
    if (!cutout) inputBlock.classList.add('cnl-edit-color-reference');
    const basePreview = element('div',inputBlock,null,'cnl-edit-base-preview');
    const baseUpload = makeUpload(basePreview, {
        onLoad: setBase, onClear: v2 || marker.kind === 'badge' ? () => setBase(null) : null,
        onError, events, live: () => active() && available(),
        sourceNode, selection: () => state.base,
    });
    const baseFrame = element('div',basePreview,null,'cnl-edit-base-frame');
    const baseEmpty = element('span', baseFrame, REFERENCE_IMAGE_EMPTY_TEXT, 'cnl-reference-empty');
    const canvas = element('canvas',baseFrame);
    const baseResize = resizePreview(baseFrame, 'base', '调整底图预览高度');
    canvas.setAttribute('aria-label','底图和位置预览');
    const colorReferenceEmpty = cutout ? null : element('p',basePreview,'底图不可用，上传图片后可取色。','cnl-edit-hint');
    if (colorReferenceEmpty) {
        colorReferenceEmpty.hidden = true;
        const stageTabs = v2
            ? root.previousElementSibling?.closest('.cnl-image-stage-tabs')
            : root.querySelector('.cnl-image-stage-tabs,[data-daelab-app-layout-owned="tabs"]');
        if (stageTabs) {
            const observer = new ResizeObserver(() => {
                inputBlock.style.setProperty('--cnl-edit-reference-top', stageTabs.offsetHeight + 'px');
            });
            observer.observe(stageTabs);
            signal.addEventListener('abort', () => observer.disconnect(), {once:true});
        }
    }
    const selection = element('div',inputBlock,null,'cnl-edit-selection');
    if (!cutout) element('h3',selection,'选择修改位置');
    const scope = cutout ? null : toggleRow(selection,'位置选择',[
        ['mask','遮罩','contrast-2-line'],['annotation','标注','mark-pen-line'],
    ],()=>draft().position,value=>{
        setPosition(draft(),value,marker.kind);tool='';previewingMask=false;
    });
    const positionTools = cutout ? null : element('div',selection,null,'cnl-edit-position-tools');
    const methodBar = positionTools && element('div',positionTools,null,'cnl-edit-method-bar');
    const maskTabs = cutout ? null : toggleRow(methodBar,'遮罩方式',[
        ['color','颜色','palette-line'],['polygon','多边形','pentagon-line'],
    ],()=>draft().maskKind,value=>{
        draft().maskKind=value;
        if (tool==='sample') tool='';
        if (value==='polygon') ensurePolygon(draft());
    });
    scope?.row.classList.add('cnl-edit-segmented-choices');
    maskTabs?.row.classList.add('cnl-edit-method-choices');
    const maskActions = methodBar && element('div',methodBar,null,'cnl-edit-mask-actions');
    const previewMask = maskActions && button(maskActions,'预览遮罩',()=>{
        previewingMask=!previewingMask;
        render();
    });
    const methodSettings = positionTools && element('div',positionTools,null,'cnl-edit-method-settings');
    methodSettings?.setAttribute('role','group');
    const colorTools = element('div',methodSettings ?? selection);
    styleMaskGroupPanel(colorTools);
    colorTools.dataset.compact = '';
    colorTools.setAttribute('role','group');
    colorTools.setAttribute('aria-label','颜色选区设置');
    const colorActions = createMaskGroupToolbar({
        addLabel: '添加颜色', removeLabel: '删除颜色',
        onAdd() {
            draft().colors.push({ color: '#ffffff', threshold: 30 });
            activeColor = draft().colors.length - 1;
            changed();
            colorRows[activeColor].row.focus();
        },
        onRemove() {
            draft().colors.splice(activeColor, 1);
            activeColor = Math.max(0, activeColor - 1);
            changed();
            colorRows[activeColor].row.focus();
        },
    });
    colorTools.append(colorActions.element);
    function setSampling(enabled) {
        previewingMask=false;
        tool=enabled?'sample':'';
        render();
    }
    const colorList = createMaskGroupList('颜色组');
    colorTools.append(colorList);
    const selectColorRow = index => {
        activeColor=index;
        applyCompactGroupSelection(colorList,String(index));
    };
    let colorRows = [];
    const colorPicker = cutout ? null : attachBadgeColorPicker(colorList,canvas,null,null,()=>active() && !panel.hidden && !colorTools.hidden,{
        canPickFromImage:()=>Boolean(source),
        reference: inputBlock,
        pickFromImage(input) {
            const index = colorRows.findIndex(row=>row.picker===input);
            if (index < 0) return;
            activeColor = index;
            setSampling(true);
            input.focus({preventScroll:true});
            canvas.scrollIntoView({block:'nearest'});
        },
    });

    function syncColorReference() {
        if (!colorPicker) return;
        const picking = !panel.hidden && !colorTools.hidden && (
            tool === 'sample' || colorList.hasAttribute('data-badge-color-picking') ||
            colorList.contains(document.activeElement) && document.activeElement.hasAttribute('data-daelab-color-control-trigger')
        );
        const expanded = picking && Boolean(source);
        inputBlock.toggleAttribute('data-color-reference-active', expanded);
        colorReferenceEmpty.hidden = !picking || Boolean(source);
        return expanded;
    }

    if (colorPicker) {
        const pickerObserver = new MutationObserver(render);
        pickerObserver.observe(colorList, {attributes:true, attributeFilter:['data-badge-color-picking']});
        signal.addEventListener('abort', () => pickerObserver.disconnect(), {once:true});
        colorList.addEventListener('focusin', render, {signal});
        colorList.addEventListener('focusout', () => queueMicrotask(render), {signal});
        document.addEventListener('pointerdown', event => {
            if (tool === 'sample' && !basePreview.contains(event.target) && !colorList.contains(event.target)) setSampling(false);
        }, {signal, capture:true});
        document.addEventListener('focusin', event => {
            if (tool === 'sample' && !basePreview.contains(event.target) && !colorList.contains(event.target)) setSampling(false);
        }, {signal});
    }

    function createColorRow(group, index) {
        const controls = createMaskGroupRow({
            id: String(index), group, name: '颜色 ' + (index + 1),
            invertLabel: '反转匹配',
            select: () => selectColorRow(index),
            getCurrentColor: () => group.color,
            update(patch) {
                if (patch.color) patch.color = patch.color.toLowerCase();
                if ('threshold' in patch) {
                    const threshold = Number.parseFloat(patch.threshold);
                    patch.threshold = Number.isFinite(threshold) ? Math.max(0, Math.min(255, Math.round(threshold))) : 30;
                }
                if (Object.entries(patch).some(([key, value]) => group[key] !== value)) {
                    Object.assign(group, patch);
                    changed();
                }
                return group;
            },
        });
        return { group, ...controls };
    }

    const samTools = cutout ? toggleRow(selection,'SAM3 物体选取',[['bbox','框选'],['interactive','点选']],()=>draft().sam.mode,value=>{draft().sam.mode=value;},true) : null;
    samTools?.row.classList.add('cnl-edit-method-choices');
    const drawingTools = element('div',methodSettings ?? selection,null,'cnl-edit-drawing-tools');
    if (cutout) drawingTools.classList.add('cnl-edit-sam-actions');
    if (samTools) {
        drawingTools.id = 'cnl-sam-mark-tools-' + crypto.randomUUID();
        drawingTools.setAttribute('role','tabpanel');
        for (const [value, control] of samTools.buttons) {
            control.id = drawingTools.id + '-' + value;
            control.setAttribute('aria-controls',drawingTools.id);
        }
    }
    const negativeHint = samTools && element('span',drawingTools,'按住 Shift 键添加排除点','cnl-edit-hint');
    const brush = !cutout && button(drawingTools,'补绘画笔',()=>{
        tool = tool === 'brush' && !previewingMask ? '' : 'brush';
        previewingMask = false;
        render();
    },'brush-line');
    if (brush) {
        brush.classList.add('cnl-edit-brush-toggle');
        brush.setAttribute('role','switch');
    }
    const drawingActions = element('div',drawingTools,null,'cnl-edit-drawing-actions');
    if (cutout) {
        drawingActions.setAttribute('role','group');
        drawingActions.setAttribute('aria-label','标记操作');
    }
    const strokeControls = cutout ? drawingActions : element('div',drawingActions,null,'cnl-edit-stroke-controls');
    const eraser = !cutout && button(strokeControls,'橡皮擦',()=>{
        tool = tool === 'eraser' && !previewingMask ? '' : 'eraser';
        previewingMask = false;
        render();
    },'eraser-line',true);
    const undoStroke = button(strokeControls,cutout?'撤销标记':'撤销笔画',()=>{
        if (cutout) draft().sam[draft().sam.mode==='bbox'?'boxes':'points'].pop();
        else draft().strokes[draft().position==='annotation'?'annotation':draft().maskKind].pop();
        changed();
    },'arrow-go-back-line',!cutout);
    const clearStroke = button(strokeControls,'清除标记',()=>{
        if (cutout) {draft().sam.boxes=[];draft().sam.points=[];}
        else draft().strokes[draft().position==='annotation'?'annotation':draft().maskKind]=[];
        changed();
    },'eraser-line',!cutout);
    const polygonReset = !cutout && button(null,'重置多边形',()=>{draft().polygon=structuredClone(DEFAULT_POLYGON);draft().extraPolygons=[];changed();},'restart-line');
    if (polygonReset) {
        maskActions.insertBefore(polygonReset, previewMask);
    }
    panel.addEventListener('keydown',event=>{
        if (event.key!=='Escape' || !previewingMask && tool!=='sample') return;
        event.stopPropagation();
        if (tool==='sample') {setSampling(false);return;}
        previewingMask=false;
        render();
        previewMask.focus();
    },{signal});
    const { element: brushSize, input: size, dispose: disposeSize } = createValueSlider({
        label: '画笔大小', min: 4, max: 70, value: 18,
    });
    brushSize.classList.add('cnl-edit-brush-size');
    if (cutout) drawingTools.append(brushSize);
    else strokeControls.prepend(brushSize);
    releases.push(disposeSize);
    size.addEventListener('input',render,{signal});
    const editor = createSelectionEditor(canvas,{update:changed,sample(value){
        const {picker}=colorRows[activeColor];
        picker.value=value;
        tool='';
        picker.dispatchEvent(new Event('change'));
        render();
    }});

    const operations = cutout ? null : section('修改内容');
    const editTabs = operations && toggleRow(operations,'修改方式',[
        ['semantic','语义描述'],['replace','图片替换'],['material','材质替换'],
    ],()=>draft().edit,value=>{draft().edit=value;});
    editTabs?.row.classList.add('cnl-edit-segmented-choices');
    const text = operations ? field(element('textarea',operations)) : null;
    if (text) {
        text.placeholder='输入希望修改的内容';text.setAttribute('aria-label','修改描述');
        text.addEventListener('input',()=>{
            const item = draft();
            if (item.edit === 'semantic') item.text = text.value;
            else (item.additionalText ??= {})[item.edit] = text.value;
            if (error) { error = ''; render(); }
            persist();
        },{signal});
    }
    const replacementBlock = operations && element('div',operations,null,'cnl-edit-base-preview cnl-edit-replacement');
    const replacement = replacementBlock && makeUpload(replacementBlock, {
        onLoad: setReplacement, onClear: v2 ? () => setReplacement(null) : null,
        onError, events, live: () => active() && available() && draft().edit === 'replace',
        sourceNode, selection: () => draft().replacement,
    });
    const replacementPreview = replacementBlock && element('div',replacementBlock,null,'cnl-edit-replacement-preview');
    const replacementResize = replacementPreview && resizePreview(replacementPreview, 'replacement', '调整替换图预览高度');
    const replacementEmpty = replacementPreview && element('span', replacementPreview,
        REFERENCE_IMAGE_EMPTY_TEXT, 'cnl-reference-empty cnl-edit-replacement-empty');
    let replacementPreviewKey;
    const materialList = operations && !exhibitionLocal && element('div',operations,null,'cnl-edit-materials');
    let materialCatalog, materialOptions = [];
    if (materialList) {
        materialList.setAttribute('role', 'listbox');
        materialList.setAttribute('aria-label', '替换材质');
        materialList.setAttribute('aria-orientation', 'horizontal');
        materialList.addEventListener('wheel', event => {
            const limit = materialList.scrollWidth - materialList.clientWidth;
            const delta = event.deltaX || event.deltaY;
            if (limit <= 1 || !delta || event.ctrlKey) return;
            const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? materialList.clientWidth : 1;
            const position = materialList.scrollLeft;
            event.preventDefault();
            if (delta > 0 && position >= limit - 1) materialList.scrollLeft = 0;
            else if (delta < 0 && position <= 1) materialList.scrollLeft = limit;
            else materialList.scrollLeft += delta * step;
        }, {signal, passive:false});
        materialList.addEventListener('keydown', event => {
            const index = materialOptions.indexOf(event.target);
            if (index < 0) return;
            const last = materialOptions.length - 1;
            const next = {
                ArrowLeft: wrapMaterialIndex(index - 1, materialOptions.length),
                ArrowRight: wrapMaterialIndex(index + 1, materialOptions.length),
                Home: 0, End: last,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            const option = materialOptions[next];
            option.click();
            option.focus();
        }, {signal});
    }

    const generation = !cutout ? createGenerationConfigPanel({
        instanceId: epoch,
        stage: marker.kind + '-local',
        labels: { heading: '生成配置', generate: '开始修改', busy: '正在处理…', stop: '停止修改', stopping: '正在停止…' },
        compact: true,
        config: localConfig(),
        capabilities: [
            { key: 'model', label: '模型', options: () => (editAccess?.models ?? []).map(model => [model.id, model.label]),
                source: id => profileFor(id)?.execution.route },
            { key: 'quality', label: '质量', options: config => qualitiesFor(config.model).map(quality =>
                [quality, { low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' }[quality] ?? quality]) },
            { key: 'count', label: '张数', unit: '张', type: 'number', action: true,
                min: 1, max: EXHIBITION_EDIT_MAX, step: 1, tooltip: '每批 1–4 张',
                normalize: value => normalizeCountDraft(value, EXHIBITION_EDIT_MAX) },
        ],
        pricing: {
            label: '本批局部修改预计积分',
            async evaluate(snapshot) {
                const single = await generationPriceEstimator(api)(snapshot);
                return single && { min: single.min * snapshot.batchCount, max: single.max * snapshot.batchCount };
            },
            snapshot(config) {
                const profile = profileFor(config.model);
                if (!profile || !state.base) return null;
                const item = draft();
                if (item.edit === 'replace' && !sourceRef(item.replacement)) return null;
                const references = editReferenceCount(item, marker.kind, profile, config.quality, materialCatalog);
                const parameters = Object.fromEntries(Object.entries(profile.parameters).map(([key, rule]) => [key, rule.default]));
                const single = executionPriceInput(profile, { ...parameters, quality: config.quality, count: 1 }, references);
                return single && { ...single, batchCount: config.count };
            },
        },
        onChange(next) {
            if (!active() || !available()) throw new Error('当前工作流已切换。');
            state.generation = { model: next.model, quality: next.quality, count: next.count };
            persist();
            return localConfig();
        },
        onGenerate: submit,
        onStop() {
            if (!session.cancellation || session.cancellation.requested) return;
            session.cancellation.requested = true;
            session.error = '';
            session.message = '正在停止修改…';
            refreshJob();
        },
    }) : null;
    if (generation) {
        panel.append(generation.element);
        releases.push(generation.dispose);
    }
    const run = generation?.button ?? button(panel,cutout?'抠图':'开始修改',()=>Promise.resolve().then(() => submit()));
    if (!generation) {
        run.classList.add('cnl-edit-primary');
        run.dataset.cnlRunAction = 'start';
    }
    const notice = generation?.status ?? element('p',panel,null,'cnl-edit-status');
    notice.setAttribute('role','status');
    function setReplacement(value) {
        draft().replacement = value;
        error = '';
        changed();
    }
    function setBase(value) {
        if (!active() || !available()) return;
        state.base = value;activeColor=0;tool='';previewingMask=false;error='';
        if (marker.sources?.[stage]) {
            const widget=stageNode()?.widgets?.find(item=>item.name==='image');
            if(widget) {
                const image=value ? imageWidgetValue(value) : '';
                if(image&&Array.isArray(widget.options?.values)&&!widget.options.values.includes(image))widget.options.values.push(image);
                widget.value=image;widget.callback?.(image);
            }
        }
        loadBase();
        changed();
    }

    function loadBase() {
        const request = ++imageRequest;
        source = null;
        editor.setImage(null);
        sourceLoading = Boolean(state.base);
        if (!state.base) return;
        const image = new Image();
        image.onload = () => {
            if (disposed || request!==imageRequest) return;
            source=image;sourceLoading=false;
            const item = draft();
            restoreLegacyShape(item,image.naturalWidth,image.naturalHeight);
            if (!cutout && item.maskKind==='polygon') ensurePolygon(item);
            editor.setImage(image);
            render();
        };
        image.onerror = () => {
            if (disposed || request!==imageRequest) return;
            sourceLoading=false;onError('无法载入底图，请重新选择图片。');
        };
        image.src = api.apiURL(buildImageViewPath(state.base));
    }

    function render() {
        if (disposed) return;
        const item = draft();
        const enabled = available();
        const sam = cutout && state.mode==='sam';
        const mask = !cutout && item.position==='mask';
        const colorMode = mask && item.maskKind==='color';
        const annotation = !cutout && item.position==='annotation';
        const polygon = mask && item.maskKind==='polygon';
        panel.hidden = !enabled;
        const loaded = Boolean(source);
        const label = loaded ? '更换底图' : '上传底图';
        basePreview.dataset.passive = String(cutout && !sam);
        baseUpload.update(state.base, label);
        baseEmpty.hidden = Boolean(state.base);
        baseFrame.classList.toggle('cnl-reference-frame', !baseEmpty.hidden);
        selection.hidden = cutout && (!sam || !loaded);
        if (editTabs) {
            const supportedEdits = editModes(item.position, marker.kind);
            if (!supportedEdits.includes(item.edit)) item.edit = 'semantic';
            for (const [value, control] of editTabs.buttons) {
                control.disabled = !supportedEdits.includes(value);
            }
        }
        mode?.refresh();scope?.refresh();maskTabs?.refresh();editTabs?.refresh();samTools?.refresh();
        const activeSam = samTools?.buttons.find(([value]) => value === item.sam.mode)?.[1];
        if (activeSam) drawingTools.setAttribute('aria-labelledby', activeSam.id);
        if (positionTools) {
            methodBar.hidden = !mask;
            methodSettings.toggleAttribute('data-annotation', annotation);
            const brushActive = tool==='brush' && !previewingMask;
            const eraserActive = tool==='eraser' && !previewingMask;
            brush.hidden = eraser.hidden = !mask;
            brush.disabled = eraser.disabled = !loaded;
            brush.setAttribute('aria-checked',String(brushActive));
            eraser.setAttribute('aria-pressed',String(eraserActive));
            clearStroke.hidden = !annotation;
            undoStroke.disabled = !item.strokes[annotation ? 'annotation' : item.maskKind].length;
            previewMask.disabled=!loaded;
            previewMask.setAttribute('aria-pressed',String(previewingMask));
            methodSettings.setAttribute('aria-label',annotation ? '画笔设置' : polygon ? '多边形设置' : '颜色选区设置');
        }
        colorTools.hidden = !colorMode;
        if (!enabled || !colorMode) {
            colorPicker?.close();
            if (tool === 'sample') tool = '';
        }
        if (colorMode) {
            if (colorRows.length!==item.colors.length || colorRows.some((row,index)=>row.group!==item.colors[index])) {
                colorRows=item.colors.map(createColorRow);
                colorList.replaceChildren(...colorRows.map(color=>color.row));
            }
            selectColorRow(Math.min(activeColor,item.colors.length-1));
            colorActions.update(item.colors.length >= MAX_MASK_V1_GROUPS, item.colors.length <= 1);
        }
        const modelReady = rmbgFiles && installedRmbgModel(state.model,rmbgFiles);
        if (modelDetails) {
            modelDetails.setAttribute('aria-labelledby',modelDetails.id + '-' + (sam ? 'sam' : 'rmbg'));
            if (sam) modelIntro.textContent = 'Meta SAM3 按框选或点选分割指定物体，由 ComfyUI-SAM3 插件加载。权重采用 SAM License。';
            else if (state.model==='RMBG-2.0') modelIntro.textContent = 'Bria RMBG-2.0 自动去除背景，由 ComfyUI-RMBG 插件加载。公开权重限非商业用途。';
            else modelIntro.textContent = ((state.model || '') + ' 自动去除背景，由 ComfyUI-RMBG 插件加载。').trimStart();
            modelRow.hidden=sam;
            checkpointRow.hidden=!sam;
            rmbgState.hidden=sam;
            rmbgState.textContent = rmbgFiles===null?'正在检查模型文件…':modelReady?'模型文件可用。':'模型文件缺失。';
            checkpointRow.textContent = '模型文件 · sam3.safetensors · ' + (checkpoint===null?'正在检查':checkpoint?'可用':'未安装');
        }
        if (negativeHint) negativeHint.hidden=item.sam.mode!=='interactive';
        brushSize.hidden=!(annotation || (tool==='brush' || tool==='eraser') && !previewingMask);
        if (polygonReset) polygonReset.hidden=!polygon;
        canvas.hidden=!source;
        baseResize.update();
        canvas.dataset.sampling=String(tool==='sample');
        if (text) {
            const required = item.edit === 'semantic';
            const description = required ? item.text : item.additionalText?.[item.edit] ?? '';
            text.hidden = !required && !exhibitionLocal;
            text.placeholder = required ? '输入希望修改的内容' : '附加修改说明（选填）';
            text.setAttribute('aria-required', String(required));
            if (text.value !== description) text.value = description;
            const replacing = item.edit==='replace';
            replacementBlock.hidden = !replacing;
            if (replacing) {
                const ref = sourceRef(item.replacement);
                replacementEmpty.hidden = Boolean(ref);
                const key = imageKey(ref);
                if (key !== replacementPreviewKey) {
                    replacementPreviewKey = key;
                    replacementEmpty.nextElementSibling?.remove();
                    replacementPreview.classList.toggle('cnl-reference-frame', !ref);
                    if (ref) {
                        const image = addImage(replacementPreview,ref,'替换图预览');
                        image.addEventListener('error',()=>{
                            image.replaceWith(element('p',null,'无法预览替换图，请重新选择图片。','cnl-edit-hint'));
                        },{once:true,signal});
                    }
                    const label = ref ? '更换替换图' : '上传替换图';
                    replacement.update(ref, label);
                }
                replacementResize.update();
            }
            if (materialList) {
                const revealMaterials = materialList.hidden;
                materialList.hidden = item.edit !== 'material';
                if (!materialList.hidden && materialOptions.length) {
                    const materialId = resolveCatalogId(materialCatalog, item.material);
                    if (item.material !== materialId) {
                        item.material = materialId;
                        persist();
                    }
                    for (const option of materialOptions) {
                        const selected = option.dataset.materialId === materialId;
                        if (selected && (revealMaterials || option.getAttribute('aria-selected') !== 'true')) {
                            const rail = materialList.getBoundingClientRect();
                            const bounds = option.getBoundingClientRect();
                            if (bounds.left < rail.left) materialList.scrollLeft += bounds.left - rail.left - 6;
                            if (bounds.right > rail.right) materialList.scrollLeft += bounds.right - rail.right + 6;
                        }
                        option.setAttribute('aria-selected', String(selected));
                        option.tabIndex = selected ? 0 : -1;
                    }
                }
            }
        }
        const editTool = annotation ? 'annotation' : tool || (polygon ? 'polygon' : 'none');
        const referenceActive = syncColorReference();
        const viewTool = cutout ? sam?'sam':'preview' : referenceActive && tool !== 'sample' ? 'preview' : previewingMask?'mask-preview':editTool;
        editor.setView(item,viewTool,Number(size.value)/1000);
        if (!cutout && journalDocument && journalDocument !== currentDocument()) {
            journalDocument = undefined;
            pending = null;
            recoveryError = '';
            queueMicrotask(syncCurrent);
        }
        const accessError = editReason();
        const disabled = !enabled || !source ||
            (!cutout && item.edit === 'replace' && !sourceRef(item.replacement)) ||
            (item.edit === 'material' && !cutout && !materialOptions.length) || cutout && (sam ? checkpoint!==true : !schema.includes(state.model) || !modelReady);
        if (generation) {
            generation.update(localConfig(), {
                disabled: !enabled, actionDisabled: disabled || recoveryBlocked(), busy: session.busy, stopping: session.cancellation?.requested, error: accessError,
                failure: error || session.error || recoveryError,
                message: pending && !session.busy ? '正在等待修改结果…' : session.message || (sourceLoading ? '正在加载底图…' : ''),
            });
            return;
        }
        run.disabled=disabled || recoveryBlocked() || session.busy || Boolean(accessError);
        run.textContent=session.busy?'正在处理…':cutout?'抠图':'开始修改';
        notice.textContent=error || session.error || session.message || accessError || (sourceLoading?'正在加载底图…':'');
        notice.dataset.error=String(Boolean(error || session.error || accessError));
        notice.hidden=!notice.textContent;
    }

    async function finishRecovered(document, task, images) {
        if (!saved() || !active() || currentDocument() !== document) return false;
        await journalFor(document)('complete', {claimId:task.id});
        if (!saved() || !active() || currentDocument() !== document) return false;
        const records = images.map((image,i) => ({id:task.id + ':' + i, image, mode:task.mode, baseKey:task.baseKey,base:task.base,at:task.at}));
        const ids = new Set(state.history.map(item=>item.id));
        state.history.unshift(...records.filter(item=>!ids.has(item.id)));
        persist();
        pending = null;
        return true;
    }

    async function submit(config) {
        if (!cutout && (refreshing || recoveryBlocked())) return;
        if (session.busy || !active() || !available() || !source || editReason()) return;
        const document = currentDocument();
        let claimed;
        const base = {...state.base}, baseKey=key(), mode=state.mode, model=state.model;
        const snapshot=structuredClone(draft());
        const cancellation = !cutout ? {
            requested: false,
            onFailure(failure) {
                session.error = failure.message;
                session.message = '仍在等待修改结果…';
                refreshJob();
            },
        } : null;
        session.cancellation = cancellation;
        session.busy=true;session.error='';session.message='正在准备…';error='';refreshJob();
        try {
            let output;
            if (cutout) {
                output=compileCutout({base,mode,model,draft:snapshot.sam,width:source.naturalWidth,height:source.naturalHeight});
                if(mode==='sam' && !(await json('/models/sam3')).includes('sam3.safetensors')) throw new Error('SAM3 模型文件尚未安装。');
                if(mode==='rmbg' && !installedRmbgModel(model,await json('/models/rmbg'))) throw new Error('主体物抠图模型文件尚未安装。');
            } else {
                if (snapshot.edit==='semantic'&&!snapshot.text.trim()) throw new Error('请输入修改描述。');
                if (snapshot.edit==='replace'&&!snapshot.replacement) throw new Error('请先上传替换图。');
                if (snapshot.edit==='material'&&!snapshot.material) throw new Error('请选择材质。');
                const pictures=editor.exports();
                const [mask,guide]=await Promise.all([
                    pictures.mask ? uploadCanvas(pictures.mask,'mask') : null,
                    requiresEditGuide(snapshot, marker.kind, materialCatalog) &&
                        !usesBadgeMaterialCrop(snapshot, marker.kind, profileFor(config?.model), config?.quality, materialCatalog)
                        ? uploadCanvas(pictures.guide,'guide') : null,
                ]);
                output=compileEdit({
                    base, draft:snapshot, mask, guide, width:pictures.width, height:pictures.height,
                    kind:marker.kind, materialCatalog,
                    profile:profileFor(config?.model),
                    quality:config?.quality,
                    additionalText:snapshot.additionalText?.[snapshot.edit],
                    count:config?.count,
                    seed:crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff,
                });
            }
            if (cancellation?.requested) {
                session.message = '已停止修改。';
                return;
            }
            if(!active() || !saved()) throw new Error('工作流已切换，本次操作已取消。');
            session.message='已提交，等待结果…';refreshJob();
            const outputIds = cutout ? [OUTPUT_ID] : editOutputIds(config.count);
            let tracking;
            if (!cutout) {
                if (!document || document !== currentDocument() || enqueueing || app.processingQueue) throw new Error('工作流已切换或正在提交。');
                const request = {id:crypto.randomUUID(), mode,baseKey,base,outputIds,at:Date.now()};
                claimed = await journalFor(document)('claim', {claimId:request.id,task:request});
                if (!active() || !saved() || document !== currentDocument()) throw Object.assign(new Error('工作流已切换。'), {beforeSend:true});
                pending = claimed;
                tracking = {
                    id:claimed.id,
                    current:() => active() && saved() && currentDocument() === document,
                    received:promptId => journalFor(document)('ack',{claimId:claimed.id,promptId}),
                };
            }
            const images=await runPrompt(graph,output,outputIds,cancellation,tracking);
            if (claimed) {
                if (!images) session.message = '';
                else if (await finishRecovered(document,claimed,images)) session.message='处理完成。';
                return;
            }
            if (!v2 && !saved()) return;
            const records=images.map(image=>({id:crypto.randomUUID(), image,mode,baseKey,base,at:Date.now()}));
            if (v2) session.pendingRecords.unshift(...records);
            else {
                state.history.unshift(...records);
                persist();
            }
            session.message=cancellation?.requested ? '已停止修改。' : '处理完成。';
        } catch (failure) {
            if (claimed && (failure.beforeSend || failure.status === 400)) {
                // The host only releases rejected claims that never reached its enqueue gate.
                try { await journalFor(document)('rejected',{claimId:claimed.id}); } catch { /* Keep uncertain submissions. */ }
            }
            session.error=failure.message || String(failure);session.message='';
            if (!cutout) scheduleRecovery(0);
        } finally {
            session.cancellation = null;
            session.busy=false;
            refreshJob();
        }
    }

    if (cutout) {
        json('/object_info/RMBG').then(defs=>{
            if(disposed)return;
            schema=defs.RMBG?.input?.required?.model?.[0] ?? [];
            model.replaceChildren(...schema.map(name=>new Option(name,name)));
            if (!schema.includes(state.model)) state.model=schema[0] || '';
            model.value=state.model;render();
        }).catch(()=>onError('主体物抠图节点不可用。'));
        json('/models/rmbg').then(list=>{rmbgFiles=list;render();}).catch(()=>{rmbgFiles=[];render();});
        json('/models/sam3').then(list=>{checkpoint=list.includes('sam3.safetensors');render();}).catch(()=>{checkpoint=false;render();});
    } else if (materialList) {
        fetch(new URL('./materials.json', import.meta.url)).then(response => {
            if (!response.ok) throw new Error();
            return response.json();
        }).then(catalog => {
            if (disposed) return;
            const entries = catalogEntries(catalog);
            if (!entries.length) throw new Error();
            materialCatalog = catalog;
            materialOptions = renderThumbnailGrid({
                container: materialList, entries, dataKey: 'materialId',
                getImageUrl: entry => makeCatalogThumbnailUrl(entry, new URL('./material_thumbs/', import.meta.url)),
                onSelect(id) {
                    if (draft().material === id) return;
                    draft().material = id;
                    changed();
                },
            });
            for (const option of materialOptions) {
                option.setAttribute('role', 'option');
                option.querySelector('img').alt = '';
                releases.push(bindCreativeButton(option));
            }
            render();
        }).catch(() => { if (!disposed) onError('无法读取材质选项。'); });
    }
    session.views.add(render);
    if (!cutout) { queueMicrotask(syncCurrent); window.addEventListener("focus",syncCurrent,{signal}); }
    loadBase();
    render();
    return {
        panel,
        refreshMode(){
            if (panel.hidden === available() || (journalDocument && journalDocument !== currentDocument())) render();
        },
        canUseResult: available,
        useResult: setBase,
        dispose(){
            disposed=true;clearTimeout(recoveryTimer);session.views.delete(render);events.abort();editor.dispose();releases.forEach(release=>release());
            colorPicker?.dispose();
            panel.remove();
        },
    };
}

function mountCamera(graph, root) {
    const binding = exhibitionMarker(graph)?.pages?.camera;
    const epoch = generationLoadIdentity(graph);
    const session = stageRuntime(graph, 'camera', epoch);
    const current = () => getRootGraphSafely(app) === graph && generationLoadIdentity(graph) === epoch &&
        workflowRunOwner(app, graph) === session.owner;
    const baseNode = () => graph.getNodeById(binding?.base);
    const available = () => baseNode()?.type === 'LoadImage' &&
        graph.getNodeById(binding?.camera)?.type === 'QwenMultiangleCameraNode' &&
        graph.getNodeById(binding?.result)?.type === 'PreviewImage' &&
        [binding.base, binding.camera, binding.pipeline, binding.result]
            .every(id => isNodeAvailableInAppMode(graph.getNodeById(id)));
    const captureHistory = () => captureGenerationHistory(app, graph);
    let panel;
    const live = () => current() && panel?.isConnected && available();
    const reference = createReferenceImageCard({
        sourceNode: baseNode, fold: generationFold(graph, 'exhibition.camera.reference', captureHistory),
        live, previewHeight: previewHeightSetting(graph, 'exhibition.camera.base', captureHistory),
        imageURL: path => api.apiURL(path), uploadImage: blob => uploadBadgeImage(api, blob),
        title: '转视角底图', imageLabel: '转视角底图', allowDownload: false, allowClear: true, verifySelection: true,
        setImage(value) {
            const node = baseNode();
            const widget = node?.widgets?.find(item => item.name === 'image');
            if (!widget) return;
            changeGenerationGraph(graph, () => {
                const values = widget.options?.values;
                if (value && Array.isArray(values) && !values.includes(value)) values.push(value);
                widget.value = value;
                widget.callback?.(value, app.canvas, node);
                node.graph?.change?.();
            }, captureHistory);
            render();
        },
    });
    panel = reference.element;
    panel.classList.add('cnl-expo-camera');
    root.prepend(panel);
    const controls = element('div', root, null, 'cnl-image-editing cnl-expo-camera-actions');
    const run = element('button', controls, '生成视角');
    run.dataset.cnlRunAction = 'start';
    run.type = 'button';
    const status = element('div', controls, null, 'cnl-edit-hint');
    status.setAttribute('role', 'status');
    const release = bindCreativeButton(run);
    let cameraFrame, cameraResize, previewWidget, previewURL;

    function render() {
        reference.update();
        const ready = available();
        const base = ready ? nodeImage(graph, binding.base) : null;
        const widget = graph.getNodeById(binding?.camera)?.widgets?.find(item => item.name === 'camera_preview');
        const url = base ? api.apiURL(buildImageViewPath(base)) : null;
        if (typeof widget?.setPreviewImage === 'function' && (widget !== previewWidget || url !== previewURL)) {
            widget.setPreviewImage(url);
            previewWidget = widget;
            previewURL = url;
        }
        const camera = root.querySelector('[data-widget-key$=":' + binding?.camera + ':camera_preview"] [id^="qwen-multiangle-widget-"]');
        if (camera !== cameraFrame) {
            cameraResize?.dispose();
            cameraFrame = camera;
            cameraResize = camera && attachPreviewResize(camera, {
                label: '调整三维预览高度', live, minHeight: 220,
                setting: previewHeightSetting(graph, 'exhibition.camera.scene', captureHistory),
            });
        }
        if (cameraResize) cameraResize.bar.hidden = !ready;
        run.disabled = !ready || session.busy || !base;
        status.textContent = !ready ? '转视角节点缺失或已停用。'
            : session.busy ? '正在生成视角…' : session.error;
    }

    run.onclick = async () => {
        if (!current() || run.disabled) return;
        session.busy = true;
        session.error = '';
        for (const refresh of session.views) refresh();
        try {
            const prompt = await app.graphToPrompt(graph);
            if (!current() || !available()) throw new Error('工作流或转视角节点已变更。');
            const output = selectExhibitionPromptOutput(prompt, binding.result, binding.camera);
            if (!output[String(binding.base)]?.inputs?.image || output['1040'] || output['1067']) {
                throw new Error('转视角底图缺失或连接到效果图生成。');
            }
            saveExhibitionResult(output, binding.result, 'DAELab/Camera');
            const images = await runPrompt(graph, output, binding.result);
            session.pendingResults = mergeResultImages(images, session.pendingResults);
        } catch (error) {
            session.error = error.message;
        } finally {
            session.busy = false;
            const activeSession = runtime.get(session.owner)?.get('camera');
            if (activeSession === session) for (const refresh of session.views) refresh();
        }
    };

    session.views.add(render);
    render();
    return {
        panel,
        refreshMode: render,
        dispose() {
            release();
            session.views.delete(render);
            cameraResize?.dispose();
            reference.dispose();
            controls.remove();
        },
    };
}

app.registerExtension({
    name:'DAELab.ImageEditingUI',
    setup() {
        const palette=element('style',document.head);
        palette.textContent='.cnl-image-editing,.cnl-image-stage-tabs,.cnl-app-results,.cnl-edit-color-popup,.cnl-expo-camera {'+BADGE_APP_PALETTE+'}';
        const style=element('link',document.head);
        style.rel='stylesheet';style.href=new URL('./image_editing_app.css?v=mask-eraser',import.meta.url).href;
        const typography = element('link',document.head);
        typography.rel='stylesheet';typography.href=new URL('./workflow_app_typography.css?v=shared-camera-reference',import.meta.url).href;
        const font=element('link',document.head);
        font.rel='stylesheet';font.href=new URL('./vendor/generation-ui-shared/creative_theme.css',import.meta.url).href;

        let selected, mounted, graph, root, epoch, owner, tabs, restorePanel, resultHost, results;
        const visited = new WeakMap();
        function sync() {
            const nextGraph=getRootGraphSafely(app),nextRoot=document.querySelector(ROOT);
            const marker=nextGraph?.extra?.[REGION_KEY],nextEpoch=nextGraph && generationLoadIdentity(nextGraph);
            const nextOwner = exhibitionMarker(nextGraph)?.layout === 'four-tabs-v2'
                ? workflowRunOwner(app, nextGraph) : nextGraph;
            if (graph!==nextGraph || root!==nextRoot || epoch!==nextEpoch || owner!==nextOwner || app.configuringGraph) {
                mounted?.dispose();mounted=null;
                if(root)delete root.dataset.cnlImageStage;
                tabs?.remove();tabs=null;
                results?.dispose();results=null;resultHost=null;
                restorePanel?.();
                restorePanel = null;
                graph=nextGraph;root=nextRoot;epoch=nextEpoch;owner=nextOwner;selected=null;
            }
            if(!root || marker?.version!==1 || app.configuringGraph)return;
            const badge=marker.kind==='badge';
            const v2 = !badge && exhibitionMarker(graph)?.layout === 'four-tabs-v2';
            if(!badge && !tabs) {
                tabs=element('div',null,null,'cnl-image-stage-tabs');
                tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','展厅阶段');
                if (v2) {
                    root.before(tabs);
                    const panel = root;
                    const attributes = ['id', 'role', 'aria-labelledby', 'tabindex'];
                    const previous = attributes.map(name => [name, panel.getAttribute(name)]);
                    panel.id ||= 'cnl-exhibition-panel-' + crypto.randomUUID();
                    panel.setAttribute('role', 'tabpanel');
                    panel.tabIndex = 0;
                    restorePanel = () => {
                        for (const [name, value] of previous) {
                            if (value === null) panel.removeAttribute(name);
                            else panel.setAttribute(name, value);
                        }
                    };
                } else root.prepend(tabs);
                const stages = v2
                    ? [STAGES[0], STAGES[1], ['cutout', '元素抠图'], ['camera', '转视角']]
                    : STAGES.filter(([value])=>value!=='cutout'||Number.isInteger(marker.cutout));
                for(const [value,label] of stages) {
                    const tab=element('button',tabs,label);
                    tab.type='button';tab.dataset.stage=value;tab.setAttribute('role','tab');
                    if (v2) {
                        tab.id = root.id + '-' + value;
                        tab.setAttribute('aria-controls', root.id);
                    }
                    tab.onclick=()=>{
                        const wasBuild = selected === 'build';
                        visited.set(owner,value);
                        sync();
                        // Changing the stage attribute alone does not wake the native inspector observer.
                        if (wasBuild !== (selected === 'build')) {
                            globalThis.dispatchEvent(new CustomEvent('daelab:exhibition-build-visibility-changed'));
                        }
                    };
                }
                tabs.onkeydown=event=>{
                    const active=[...tabs.children].indexOf(document.activeElement);
                    const length=tabs.children.length;
                    const index={ArrowLeft:(active+length-1)%length,ArrowRight:(active+1)%length,Home:0,End:length-1}[event.key];
                    if(index===undefined)return;
                    event.preventDefault();tabs.children[index].click();tabs.children[index].focus();
                };
            }
            const stage=badge?root.querySelector('[role="tab"][aria-selected="true"][data-tab-id]')?.dataset.tabId:visited.get(owner) || 'build';
            if (stage !== selected || mounted && !mounted.panel.isConnected) {
                mounted?.dispose();mounted=null;
                selected=stage;
                if (stage==='local' || stage==='cutout') {
                    root.dataset.cnlImageStage=stage;
                    mounted=mount(graph,root,stage,marker);
                } else if (v2 && stage === 'camera') {
                    root.dataset.cnlImageStage = stage;
                    mounted = mountCamera(graph, root);
                } else delete root.dataset.cnlImageStage;
                if(tabs) for(const button of tabs.children){
                    const current=button.dataset.stage===stage;button.setAttribute('aria-selected',String(current));button.tabIndex=current?0:-1;
                    if (v2 && current) root.setAttribute('aria-labelledby', button.id);
                }
            }
            mounted?.refreshMode();
            const left = root.closest(RIGHT)?.parentElement.querySelector(':scope > ' + LEFT);
            if (left !== resultHost || left && !left.querySelector(':scope > .cnl-app-results')) {
                results?.dispose();
                resultHost = left;
                results = left && createAppResultView(left, graph, path => api.apiURL(path),
                    () => resultHost === left && left.isConnected && getRootGraphSafely(app) === graph,
                    () => captureGenerationHistory(app, graph));
            }
            const sessions = runtime.get(owner);
            if (v2 && sessions) {
                let dirty = false;
                for (const stage of ['local','cutout']) {
                    const queue = sessions.get(stage)?.pendingRecords;
                    const state = marker.workspaces?.[stage];
                    if (queue?.length && state) {
                        state.history.unshift(...queue.splice(0));
                        dirty = true;
                    }
                }
                const camera = sessions.get('camera');
                if (camera?.pendingResults?.length) {
                    marker.cameraResults = mergeResultImages(camera.pendingResults, marker.cameraResults);
                    camera.pendingResults = null;
                    dirty = true;
                }
                if (dirty) captureGenerationHistory(app, graph);
            }
            const use = mounted?.canUseResult?.() ? mounted.useResult : null;
            results?.update(appResultGroups(graph, exhibitionMarker(graph)?.pages?.camera?.result), stage, use);
        }
        globalThis.addEventListener('daelab:app-layout-changed',sync);
        globalThis.addEventListener(BUILD_RESULTS_CHANGED,sync);
        setInterval(sync,150);
    },
});
