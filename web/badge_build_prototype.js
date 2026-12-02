import { requestForStage as regionRequest87 } from './badge_execution_87_model.mjs?v=20260918-target-only-1';
import { targetOnly88 } from './badge_target_only_88.mjs';
import { fetchRegionGeometry87, renderRegionGeometry87 } from './badge_region_geometry_87.mjs?v=20260917-region-1';
import { usesLocalRegions87, readLocalRegions87, previewLocalRegions87, countRegionOverlap87 } from './badge_local_regions_87_model.mjs?v=20260917-metal-color-1';
import { badgeText } from './badge_ui_text.mjs?v=20260917-region-2';
import { createRegionEditor87, REGION_EDITOR_CSS } from './badge_region_editor_87.mjs?v=20260917-inline-1';
import { refinedBadge87, setLocalTargetSize87 } from './badge_refinement_87.mjs?v=20261119-model-matching';
import { isBadge88, usesLocalMaterials88, localMaterialNodeId88, previewLocalMaterials88 } from './badge_local_material_88_model.mjs?v=20260917-target87-1';
import { createReferenceImageGallery, createReferenceImageToolbar } from './reference_image_controls.mjs?v=compact-reference';
import { createReferenceImageCard } from './exhibition_reference_card.mjs?v=compact-reference';
import { uploadBadgeImage } from './badge_image_upload.mjs?v=20260916-content-1';
import { generateColorSelectionSource } from './badge_color_source.mjs';
import { syncBadgeMediaScope87 } from './badge_media_scope_87.mjs';
import { generateGptColorMap87 } from './badge_color_map_87.mjs?v=20261119-model-matching';
import { decorateExclusivePair } from './badge_exclusive_pair.mjs';
import { syncPolygonTarget87 } from './badge_polygon_target_87.mjs?v=20260911-results';
import { localTargets87, selectLocalSource87, setExistingTarget87, enterLocalStage87, selectGeneratedTarget87 } from './badge_result_target_87.mjs?v=20260917-drop-1';
import { generatedImageFromDrop87, localImageFromDrop } from './badge_image_drop_87.mjs?v=20260917-drop-1';
import { imageWidgetValue, sourceRef } from './image_editing_model.mjs?v=20261202-app-results';
import { createResultPicker87 } from './badge_result_picker_87.mjs?v=20260916-content-1';
import { drawSelectionMask } from './badge_selection_render.mjs';
import { app } from '/scripts/app.js';
import { api } from '/scripts/api.js';
import { loadModelAccess } from './model_access.mjs?v=20261119-model-matching';
import { getRootGraphSafely, isNodeAvailableInAppMode } from './app_mode_bypass_model.mjs?v=20260911-88-1';
import { isBadgePrototype } from './badge_app_prototype_model.mjs?v=20260916-content-1';
import { readHierarchyState, itemValue } from './badge_app_layout_model.mjs?v=20260916-content-1';
import { normalizeImageSelection, buildImageViewPath } from './app_mode_load_image_preview_model.mjs';
import { previewPixels } from './badge_build_preview_model.mjs';
import { attachMaterialStrip } from './badge_material_strip.mjs?v=20260917-target87-1';
import { attachBadgeColorPicker } from './badge_color_picker.mjs?v=20261119-height-list';
import { attachReferenceResize } from './badge_reference_resize.mjs?v=20261202-preview-resize';
import { previewHeightSetting } from './preview_resize.mjs';
import { createHeightBoard } from './badge_height_board.mjs?v=20261119-height-list';
import { run as runPrototype, getPrototypeSession } from './badge_app_prototype.js?v=20261119-build-menu';
import { stageSnapshot, isPromptOnlyBuild, initializePromptOnlyBuild } from './badge_generation_model.mjs?v=20261119-model-matching';
import { createGenerationPanel } from './badge_generation_panel.mjs?v=20261119-prompt-placeholder';
import { bindCreativeButton } from './vendor/generation-ui-shared/creative_button.mjs';
import { bindCreativeField } from './vendor/generation-ui-shared/creative_field.mjs';

import { captureGenerationHistory, generationFold, generationLoadIdentity } from './generation_ui_model.mjs';

const CONFIGS = {
    background: [47, 'multi_color_mask_v1_panel', '_multiColorMaskV1SelectedId'],
    material: [49, 'badge_material_region_v1_panel', '_badgeMaterialRegionV1SelectedId'],
    height: [3, 'badge_height_layer_v1_panel', '_badgeHeightLayerV1SelectedId'],
};
const HIDDEN = 'data-badge-build-hidden';
let active = null;

function mount(graph, root, tabId = 'build') {
    syncBadgeMediaScope87(graph, tabId);
    const local = tabId === 'local';
    const refined = refinedBadge87(graph);
    const merged = !local && refined;
    const segmented = graph.extra?.daelabBadgeExecutionV1?.version === 1;
    if (segmented) root.dataset.badgeUi = '87';
    if (isBadge88(graph)) root.dataset.badgeVersion = '88';
    const configs = local ? { get color() { return localMulti() && !refined ? [localMaterialNodeId88(graph), 'badge_material_region_v1_panel'] : [104, 'multi_color_mask_v1_panel']; } } : CONFIGS;
    const workflowId = graph.id;
    const state = { imageTab: 'flat', section: local ? 'color' : null,
        background: graph.extra.daelabBadgePrototypeV1.backgroundEnabled !== false,
        heightEnabled: graph.extra.daelabBadgePrototypeV1.heightEnabled !== false,
        heightPicking: false, featureHeadingHeight: 0,
        view: 'original', signature: '', sourceKey: '', pixels: null, preview: null,
        disposed: false, loadToken: 0, drawn: null };
    const epoch = generationLoadIdentity(graph);
    const captureHistory = () => captureGenerationHistory(app, graph);
    const live = () => generationLoadIdentity(graph) === epoch && !state.disposed && getRootGraphSafely(app) === graph && graph.id === workflowId && isBadgePrototype(graph);
    const materialStrip = attachMaterialStrip(root, graph, live);
    const invertSwitches = new Map();
    const node = id => graph.getNodeById(id);
    const tabHeader = () => root.querySelector('[data-daelab-app-layout-owned="tabs"]');
    function saveReferenceImage(source, widget, value) {
        graph.beforeChange?.();
        widget.value = value;
        if (Array.isArray(widget.options?.values) && !widget.options.values.includes(value)) widget.options.values.push(value);
        widget.callback?.(value);
        source.setDirtyCanvas?.(true, true);
        graph.afterChange?.();
    }
    const hierarchy = () => readHierarchyState(node(95));
    const region87 = () => local && usesLocalRegions87(graph, key => itemValue(hierarchy(), key));
    const localMulti = () => region87() || (local && usesLocalMaterials88(graph, key => itemValue(hierarchy(), key)));
    const localColorNodeId = () => region87() ? 104 : localMaterialNodeId88(graph);
    let regionPreviewScope = null;
    const routeEffect = () => !local && itemValue(hierarchy(), 'badge.path.effect');
    const baseNode = () => node(routeEffect() ? 96 : 1);
    const sourceNode = () => {
        if (local) return node(graph.extra.daelabBadgePrototypeV1.localReferenceNodeId);
        return !routeEffect() && state.imageTab === 'height' ? node(2) : baseNode();
    };
    const imageWidget = () => sourceNode()?.widgets?.find(w => w.name === 'image');
    const panelWidget = () => {
        const spec = configs[state.section];
        return spec && node(spec[0])?.widgets?.find(w => w.name === spec[1]);
    };
    const config = () => { if (region87()) return readLocalRegions87(graph); if (local && state.section === 'polygon') { try { return JSON.parse(node(142)?.properties?.polygon_info || '{}'); } catch { return {}; } } if (state.section === 'height') return heightBoard.config(); try { return JSON.parse(panelWidget()?.value || '{}'); } catch { return {}; } };
    const heightBoard = local ? { element: document.createElement('div'), config: () => ({}), setAvailable() {}, dispose() {} } : createHeightBoard(graph, live, () => {
        toggleMaskPreview();
    }, () => {
        if (state.section === 'height') {
            state.preview = null;
            state.view = 'original';
            referenceResize.update();
        }
        update();
    });
    const element = document.createElement('section');
    element.className = 'badge-build-workspace';
    if (refined) element.dataset.refinedReference = '';
    element.setAttribute('aria-label', local ? badgeText("build_prototype.text_001") : badgeText("build_prototype.text_002"));
    const make = (tag, text, parent = element) => {
        const e = document.createElement(tag); if (text) e.textContent = text; parent.append(e); return e;
    };
    const button = (text, parent, action) => {
        const e = make('button', text, parent); e.type = 'button'; e.onclick = action; return e;
    };
    const baseCard = merged ? createReferenceImageCard({
        sourceNode: baseNode,
        fold: generationFold(graph, 'badge.baseImage', captureHistory),
        previewHeight: previewHeightSetting(graph, 'badge.base', captureHistory),
        live,
        imageURL: path => api.apiURL(path),
        uploadImage: blob => uploadBadgeImage(api, blob),
        setImage(value) {
            const source = baseNode();
            const widget = source?.widgets?.find(item => item.name === 'image');
            if (!widget) return;
            saveReferenceImage(source, widget, value);
            update();
        },
        classPrefix: 'badge-base',
        title: '底图选择',
        imageLabel: '底图',
        allowDownload: false,
        verifySelection: true,
    }) : null;
    let referenceOpen = true;
    const referenceHeading = refined && !merged ? button(badgeText(local ? 'refinement.local_image' : 'refinement.reference'), element, () => {
        referenceOpen = !referenceOpen; colorPicker.close(); update();
    }) : null;
    if (referenceHeading) referenceHeading.className = 'badge-local-block-heading';
    let promptToggle, promptSection, promptInput, promptMode, releasePrompt;
    if (!local) {
        initializePromptOnlyBuild(graph);
        promptSection = make(merged ? 'div' : 'details');
        promptSection.className = merged ? 'cnl-generation-prompt' : 'badge-build-base-prompt';
        const heading = merged ? null : make('summary', '', promptSection);
        if (heading) {
            const title = make('span', '', heading);
            const promptFold = generationFold(graph, 'badge.prompt', captureHistory);
            promptSection.open = !promptFold.collapsed();
            promptSection.addEventListener('toggle', () => {
                if (live() && promptSection.isConnected && promptFold.collapsed() === promptSection.open) {
                    promptFold.setCollapsed(!promptSection.open);
                }
            });
            const arrow = make('span', '', title);
            arrow.className = 'cnl-generation-fold-arrow';
            arrow.setAttribute('aria-hidden', 'true');
            title.append(badgeText("build_prototype.text_003"));
        }
        const switchLabel = document.createElement('label');
        switchLabel.className = 'badge-build-prompt-toggle';
        if (heading) heading.append(switchLabel);
        else promptMode = switchLabel;
        make('span', badgeText("build_prototype.text_004"), switchLabel);
        promptToggle = make('input', '', switchLabel); promptToggle.type = 'checkbox';
        promptToggle.className = 'badge-build-capsule-switch';
        promptToggle.setAttribute('role', 'switch'); promptToggle.setAttribute('aria-label', badgeText("build_prototype.text_005"));
        switchLabel.onclick = event => event.stopPropagation();
        switchLabel.onkeydown = event => event.stopPropagation();
        promptToggle.onchange = () => {
            if (!live() || getPrototypeSession(graph, 'build').busy) return;
            graph.beforeChange?.(); graph.extra.daelabBadgePrototypeV1.promptOnly = promptToggle.checked;
            graph.afterChange?.(); graph.setDirtyCanvas?.(true, true);
            colorPicker.close(); gallery.close();
            invalidateGeneration(); update();
        };
        const input = make('textarea', '', promptSection); input.rows = 3;
        promptInput = input;
        if (merged) releasePrompt = bindCreativeField(input);
        else input.setAttribute('aria-label', badgeText("build_prototype.text_006"));
        input.value = graph.extra.daelabBadgePrototypeV1.buildPrompt || '';
        input.oninput = () => {
            if (!live()) return;
            graph.beforeChange?.(); graph.extra.daelabBadgePrototypeV1.buildPrompt = input.value;
            graph.afterChange?.(); graph.setDirtyCanvas?.(true, true); update();
        };
    }
    const bar = make('div'); bar.className = 'badge-build-bar badge-build-upload-bar';
    if (local && !refined) make('strong', badgeText("build_prototype.text_007"), bar);
    const resultPicker = local && segmented ? createResultPicker87(graph, {
        session: getPrototypeSession(graph, 'local'), live, imageURL: path => api.apiURL(path),
        onChange: () => { colorPicker.close(); gallery.close(); update(); },
    }) : null;
    if (resultPicker) bar.after(resultPicker.element);
    let targetSourceButtons = [];
    let targetSources = null;
    if (local && segmented) {
        enterLocalStage87(graph, getPrototypeSession(graph, 'local'));
        const sources = document.createElement('div'); sources.className = 'badge-target-source badge-local-nav-source';
        targetSources = sources;
        if (refined) referenceHeading.after(sources);
        else root.querySelector('[data-daelab-app-layout-owned="tabs"]').append(sources);
        sources.setAttribute('role', 'radiogroup'); sources.setAttribute('aria-label', badgeText("build_prototype.text_008"));
        targetSourceButtons = [['generated', badgeText("build_prototype.text_009")], ['existing', badgeText("build_prototype.text_010")]].map(([source, label], i) => {
            const control = button(label, sources, () => {
                if (!live() || getPrototypeSession(graph, 'local').busy) return;
                imageSelections.set(imageWidget(), Symbol('source selection'));
                latestUpload = null; file.value = '';
                selectLocalSource87(graph, source, getPrototypeSession(graph, 'local')); update();
            });
            control.setAttribute('role', 'radio');
            control.onkeydown = event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                let next = targetSourceButtons[event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1-i];
                if (next.disabled) next = targetSourceButtons.find(b => !b.disabled);
                if (!next) return;
                next.click(); next.focus();
            };
            return control;
        });
        decorateExclusivePair(sources, targetSourceButtons, ['material', 'image']);
        const targets = localTargets87(graph);
        if (JSON.stringify(normalizeImageSelection(imageWidget()?.value)) !== JSON.stringify(targets[targets.source])) {
            selectLocalSource87(graph, targets.source, getPrototypeSession(graph, 'local'));
        }
    }
    const file = make('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    const referenceToolbar = createReferenceImageToolbar({
        make, button, parent: bar, onBrowse: () => galleryControl.open(),
        onUpload: () => file.click(), onDownload: refined ? downloadImage : null,
    });
    const { browse: existing, upload: uploadButton, filename, download } = referenceToolbar;
    const galleryControl = createReferenceImageGallery({
        make, button, sourceNode, imageWidget, live, select: setImage,
        imageURL: path => api.apiURL(path), opener: () => existing,
    });
    const gallery = galleryControl.dialog;
    const selectionKey = value => JSON.stringify(normalizeImageSelection(value));
    const imageSelections = new WeakMap();
    let latestUpload = null;
    function setImage(value) {
        const w = imageWidget(); if (!live() || !w) return;
        imageSelections.set(w, Symbol('image selection'));
        if (latestUpload?.widget === w) {
            latestUpload = null; uploadButton.disabled = false; file.value = '';
        }
        if (local && segmented) setExistingTarget87(graph, value, getPrototypeSession(graph, 'local'));
        else saveReferenceImage(sourceNode(), w, value);
        state.sourceKey = ''; update();
    }
    async function upload(blob) {
        if (!live()) return;
        if (local && segmented && getPrototypeSession(graph, 'local').busy) return;
        if (local && segmented && localTargets87(graph).source !== 'existing') { status.textContent = badgeText("build_prototype.text_022"); return; }
        if (!blob || !blob.type.startsWith('image/')) { status.textContent = badgeText("build_prototype.text_023"); return; }
        const target = sourceNode(), w = imageWidget();
        if (!target || !w) return;
        const request = { widget: w, value: selectionKey(w.value) };
        imageSelections.set(w, request); latestUpload = request;
        const current = () => live() && node(target.id) === target
            && target.widgets?.includes(w) && imageSelections.get(w) === request
            && selectionKey(w.value) === request.value;
        uploadButton.disabled = true; status.textContent = badgeText("build_prototype.text_024");
        try {
            const value = await uploadBadgeImage(api, blob);
            if (!current()) return;
            if (local && segmented) { setExistingTarget87(graph, value, getPrototypeSession(graph, 'local')); update(); return; }
            saveReferenceImage(target, w, value);
            update();
        } catch (error) {
            if (current() && latestUpload === request && sourceNode() === target) status.textContent = error.message;
        } finally {
            if (live() && latestUpload === request) {
                latestUpload = null; uploadButton.disabled = false; file.value = '';
            }
        }
    }
    file.onchange = () => void upload(file.files[0]);
    const frame = make('div'); frame.className = 'badge-build-image';
    const canvas = make('canvas', '', frame); canvas.setAttribute('aria-label', badgeText("build_prototype.text_025"));
    const empty = make('span', badgeText("build_prototype.text_026"), frame);
    frame.ondragover = e => {
        if (merged && state.section !== 'height') return;
        e.preventDefault(); frame.dataset.drag = 'true';
    };
    frame.ondragleave = () => delete frame.dataset.drag;
    frame.ondrop = e => {
        if (merged && state.section !== 'height') return;
        e.preventDefault(); e.stopPropagation(); delete frame.dataset.drag;
        if (!live()) return;
        if (local && refined && !isBadge88(graph)) {
            if (getPrototypeSession(graph, 'local').busy) return;
            const image = generatedImageFromDrop87(e.dataTransfer, window.location.href);
            if (image) {
                imageSelections.set(imageWidget(), Symbol('dropped generated image'));
                latestUpload = null; file.value = ''; uploadButton.disabled = false;
                selectGeneratedTarget87(graph, image, getPrototypeSession(graph, 'local'), {allowHistorical: true});
                colorPicker.close(); gallery.close(); state.sourceKey = ''; update();
                return;
            }
        }
        if (!local) {
            const image = sourceRef(localImageFromDrop(e.dataTransfer, location.href));
            const target = sourceNode(), widget = imageWidget();
            if (image && target && widget && isNodeAvailableInAppMode(target)) {
                saveReferenceImage(target, widget, imageWidgetValue(image));
                update();
                return;
            }
        }
        void upload(e.dataTransfer.files[0]);
    };
    const toolbar = make('div'); toolbar.className = 'badge-build-bar';
    const view = make('select', '', toolbar); view.setAttribute('aria-label', badgeText("build_prototype.text_027"));
    for (const [value, key] of [["original", "preview.view.original"], ["overlay", "preview.view.overlay"], ["mask", "preview.view.mask"], ["cutout", "preview.view.cutout"]]) { const option = document.createElement('option'); option.value = value; option.textContent = badgeText(key); view.append(option); }
    if (refinedBadge87(graph)) view.hidden = true;
    if (local) { view.options[2].textContent = badgeText("build_prototype.text_028"); view.options[3].hidden = true; }
    if (local && refined) { const option = document.createElement('option'); option.value = 'conflicts'; option.textContent = badgeText('regions.conflicts'); view.append(option); }
    view.onchange = () => { state.view = view.value; update(); };
    function maskActive() { return Boolean(state.preview && state.view === 'mask' && state.signature === JSON.stringify(config())); }
    const authoritativeRegion = () => local && refinedBadge87(graph) && itemValue(hierarchy(),'badge.post.local.material');
    const regionStatus = () => authoritativeRegion() && (state.geometryBusy ? badgeText('regions.resolving') : state.geometryError || (state.geometry && state.preview ? badgeText('regions.resolved', {selected:state.geometry.stats.reduce((n,r)=>n+r.selected_pixels,0),added:state.geometry.stats.reduce((n,r)=>n+r.added_pixels,0)}) : ''));
    let geometryJob = 0;
    async function toggleMaskPreview() {
        if (!live() || !selectionPixels() || !state.section) return;
        if (maskActive()) { state.view = 'original'; update(); return; }
        const id = local && state.section === 'polygon' ? 142 : configs[state.section]?.[0];
        for (const w of node(id)?.widgets || []) w.beforeQueued?.();
        if (local && state.section === 'polygon') node(142)?.serializePolygonInfo?.();
        if (authoritativeRegion()) {
            const job = ++geometryJob, sourcePixels = state.pixels, signature = JSON.stringify(config());
            const image = normalizeImageSelection(imageWidget()?.value);
            const map = graph.extra.daelabBadgePrototypeV1.gptColorMap;
            state.geometry = null; state.geometryError = ''; state.geometryBusy = true; state.preview = null; state.view = 'original';
            status.textContent = badgeText('regions.resolving');
            try {
                const request = region87() ? {image, selection:'color', edit_mode:'region_materials',
                    local_regions:{...structuredClone(config()), groups:config().groups.filter(g=>!g.material_pending)},
                    use_map:usesMap(), ...(usesMap()?{color_map:map?.image,color_map_source:map?.source}:{})} : regionRequest87(graph,'local').request;
                const result = await fetchRegionGeometry87(api,request);
                if (!live() || job!==geometryJob || sourcePixels!==state.pixels || signature!==JSON.stringify(config())) return;
                state.geometry=result;
            } catch(error) {
                if(live() && job===geometryJob) { state.geometryError=error.message; state.geometry=null; }
                return;
            } finally {
                if(live() && job===geometryJob) { state.geometryBusy=false; update(); }
            }
        }
        state.preview = structuredClone(config()); state.signature = JSON.stringify(config()); state.view = 'mask';
        if (local) {
            node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
            confirmedSelection = selectionSignature();
        }
        update();
    }
    const preview = button(badgeText("build_prototype.text_029"), document.createDocumentFragment(), toggleMaskPreview);
    preview.className = 'badge-build-mask-preview';
    const status = make('span', '', toolbar); status.setAttribute('role', 'status');
    function downloadImage() {
        if (!live() || !state.pixels) return;
        // Export a fresh background cutout, independent of the displayed mask/height preview.
        const output = document.createElement('canvas'); output.width = state.pixels.width; output.height = state.pixels.height;
        let pixels = state.pixels.data;
        const cutout = !local && state.imageTab === 'flat' && state.background && !routeEffect();
        if (cutout) {
            const raw = node(47)?.widgets?.find(w => w.name === 'multi_color_mask_v1_panel')?.value;
            try { pixels = previewPixels(pixels, JSON.parse(raw || '{}'), 'background', 'cutout'); }
            catch { status.textContent = badgeText('refinement.download_error'); return; }
        }
        output.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels), output.width, output.height), 0, 0);
        output.toBlob(blob => {
            if (!blob || !live()) return;
            const url = URL.createObjectURL(blob), link = document.createElement('a');
            link.href = url; link.download = `${(filename.textContent || 'badge').replace(/\.[^.]+$/, '')}${cutout ? '-cutout' : ''}.png`;
            document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, 'image/png');
    }
    const sections = merged ? document.createElement('section') : make('div');
    sections.className = merged ? 'badge-feature-list' : 'badge-build-sections';
    let sectionControls = sections;
    if (merged) {
        sections.setAttribute('aria-label', '功能列表');
        make('h3', '功能列表', sections);
        sectionControls = make('div', '', sections);
        sectionControls.className = 'badge-build-sections';
    }
    let mapImage = null, mapSource = null, mapJob = 0, mapBusy = false, mapProgress = 0, mapError = '', mapShown = true;
    const usesMap = () => !targetOnly88(graph) && local && state.section === 'color' && itemValue(hierarchy(), 'badge.post.local.color_id_map');
    const selectionPixels = () => usesMap() ? (mapSource === state.pixels ? mapImage : null) : state.pixels;
    async function generateMap(regenerate = false, allowGenerate = false) {
        if (targetOnly88(graph) || !live() || !state.pixels || mapBusy) return;
        const source = state.pixels, job = ++mapJob;
        mapSource = source; mapImage = null; mapBusy = allowGenerate || !segmented; mapProgress = 0; mapError = ''; mapShown = true;
        colorPicker.close(); state.preview = null; state.view = 'original'; confirmedSelection = null;
        node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
        update();
        try {
            const result = await (segmented ? generateGptColorMap87.bind(null, graph) : generateColorSelectionSource)(source, {
                regenerate,
                allowGenerate,
                cancelled: () => !live() || job !== mapJob || source !== state.pixels || !usesMap(),
                onProgress: value => { if (live() && job === mapJob) { mapProgress = value; update(); } },
            });
            if (!live() || job !== mapJob) return;
            mapImage = result;
        } catch (error) { mapError = error?.message || badgeText("build_prototype.text_030"); }
        finally { if (live() && job === mapJob) { mapBusy = false; update(); } }
    }
    const colorPicker = attachBadgeColorPicker(root,canvas,()=>{referenceOpen=true;state.view='original';mapShown=true;update();},e=>{
        if(!selectionPixels())return null;
        const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/canvas.width,r.height/canvas.height);
        const x=Math.floor((e.clientX-r.left-(r.width-canvas.width*scale)/2)/scale),y=Math.floor((e.clientY-r.top-(r.height-canvas.height*scale)/2)/scale);
        if(x<0||y<0||x>=canvas.width||y>=canvas.height)return null;
        const i=(y*canvas.width+x)*4;return '#'+[...selectionPixels().data.slice(i,i+3)].map(v=>v.toString(16).padStart(2,'0')).join('');
    },live);
    const sectionButtons = {};
    const releaseSections = [];
    for (const [key, title] of local ? [] : [['background', badgeText("build_prototype.text_031")], ...(!refinedBadge87(graph) ? [['material', badgeText("build_prototype.text_032")]] : []), ['height', badgeText("build_prototype.text_033")]]) {
        const group = make('div', '', sectionControls); group.className = 'badge-build-capsule';
        const selectSection = (collapse = false) => {
            colorPicker.close(); gallery.close();
            state.section = collapse && state.section === key ? null : key;
            state.imageTab = (merged ? state.section : key) === 'height' ? 'height' : 'flat';
            state.preview = null; state.view = 'original'; update();
        };
        const b = button(title, group, () => selectSection(true));
        const toggle = make('input', '', group); toggle.type = 'checkbox'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-label', badgeText("build_prototype.text_034", {p0: (title)}));
        b.setAttribute('aria-label', title);
        toggle.className = 'badge-build-capsule-switch';
        toggle.onchange = () => {
            if (key === 'background') {
                graph.beforeChange?.(); state.background = toggle.checked;
                graph.extra.daelabBadgePrototypeV1.backgroundEnabled = toggle.checked; graph.afterChange?.();
            } else if (key === 'height') {
                graph.beforeChange?.(); state.heightEnabled = toggle.checked;
                graph.extra.daelabBadgePrototypeV1.heightEnabled = toggle.checked; graph.afterChange?.();
                state.preview = null; state.view = 'original';
            } else node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.path.flat_height.special_material', toggle.checked);
            if (!merged) selectSection();
            else {
                if (!toggle.checked && state.section === key) {
                    selectSection(true);
                    toggle.focus();
                } else update();
            }
        };

        const body = merged ? make('div', '', sections) : null;
        if (body) {
            body.className = 'badge-feature-content';
            body.id = `badge-feature-${workflowId}-${key}`;
            body.hidden = true;
            b.setAttribute('aria-controls', body.id);
            releaseSections.push(bindCreativeButton(b));
        }
        sectionButtons[key] = { group, b, toggle, body };
    }
    function syncFeatureHeading() {
        const height = sectionControls.hasAttribute('data-expanded') ? sectionControls.getBoundingClientRect().height : 0;
        if (state.featureHeadingHeight === height) return false;
        state.featureHeadingHeight = height;
        root.style.setProperty('--badge-feature-heading-height', `${height}px`);
        return true;
    }
    function draw() {
        view.value = state.view;
        if (!state.pixels) return;
        const source = usesMap() && ((!mapShown || (segmented && !selectionPixels())) && state.view === 'original') ? state.pixels : selectionPixels();
        canvas.hidden = !source; empty.hidden = Boolean(source);
        if (!source) { empty.textContent = mapError || (mapBusy ? segmented ? badgeText("build_prototype.text_035") : badgeText("build_prototype.text_036", {p0: (mapProgress)}) : badgeText("build_prototype.text_037")); return; }
        const selectedRegion = region87() ? regionEditor?.selectedId : localMulti() && regionPreviewScope?.value === 'selected' ? node(localMaterialNodeId88(graph))?._badgeMaterialRegionV1SelectedId : null;
        const key = [source, state.preview, state.view, state.section, selectedRegion, state.geometry];
        if (state.drawn?.every((v, i) => v === key[i])) return;
        state.drawn = key;
        let data;
        if (authoritativeRegion() && state.geometry && state.preview && state.view !== 'original' && state.view !== 'conflicts') {
            data = renderRegionGeometry87(state.pixels.data,state.geometry,state.view,selectedRegion);
        } else if (state.section === 'polygon' && state.preview && state.view !== 'original') {
            const maskCanvas = document.createElement('canvas'); maskCanvas.width = canvas.width; maskCanvas.height = canvas.height;
            const context = maskCanvas.getContext('2d'); drawSelectionMask(context, state.preview, canvas.width, canvas.height);
            data = context.getImageData(0, 0, canvas.width, canvas.height).data;
            if (state.view === 'overlay') {
                const mask = data; data = new Uint8ClampedArray(state.pixels.data);
                for (let i = 0; i < data.length; i += 4) if (mask[i]) {
                    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] * .55 + [20, 220, 180][c] * .45);
                }
            }
        } else data = state.view === 'original' || !state.preview ? source.data
            : region87() ? state.view === 'conflicts' ? previewLocalRegions87(source.data,state.pixels.data,state.preview,state.view,selectedRegion) : state.geometry ? renderRegionGeometry87(state.pixels.data,state.geometry,state.view,selectedRegion) : source.data
            : localMulti() ? previewLocalMaterials88(source.data, state.pixels.data, state.preview, state.view, selectedRegion)
            : previewPixels(source.data, state.preview, state.section, state.view);
        canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), canvas.width, canvas.height), 0, 0);
    }
    async function load(selection, key) {
        const token = ++state.loadToken;
        if (local && segmented) { ++mapJob; mapBusy = false; mapImage = null; mapSource = null; mapError = ''; confirmedSelection = null; }
        state.pixels = null; state.preview = null; state.geometryError = ''; state.geometryBusy = false; state.view = 'original';
        if (download) download.disabled = true;
        canvas.hidden = true; empty.hidden = false;
        empty.textContent = selection ? badgeText("build_prototype.text_038") : merged
            ? (state.imageTab === 'height' ? '尚未上传高度图' : '请先选择底图')
            : local ? badgeText("build_prototype.text_039") : state.imageTab === 'height' ? badgeText("build_prototype.text_040") : badgeText("build_prototype.text_041");
        if (!selection && local && segmented && localTargets87(graph).source === 'generated') empty.textContent = badgeText("build_prototype.text_042");
        if (!selection) return;
        const image = new Image(); image.src = api.apiURL(buildImageViewPath(selection));
        try {
            await image.decode();
            if (!live() || token !== state.loadToken) return;
            if (local && refinedBadge87(graph)) setLocalTargetSize87(graph, selection, image.naturalWidth, image.naturalHeight);
            canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
            const context = canvas.getContext('2d', { willReadFrequently: true }); context.drawImage(image, 0, 0);
            state.pixels = context.getImageData(0, 0, canvas.width, canvas.height);
            canvas.hidden = false; empty.hidden = true; update();
        } catch { if (token === state.loadToken) empty.textContent = badgeText("build_prototype.text_043"); }
    }
    function update() {
        if (referenceHeading) {
            referenceHeading.setAttribute('aria-expanded', String(referenceOpen));
            element.dataset.referenceOpen = String(referenceOpen);
        }
        if (download) download.disabled = !state.pixels;
        materialStrip.update();
        if (state.preview && state.signature !== JSON.stringify(config())) {
            state.preview = null; state.view = 'original';
            if (local) { confirmedSelection = null; node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false); }
        }
        for (const b of [preview, localPreview, heightBoard.element.querySelector('[data-height-preview]')]) {
            if (b) { b.setAttribute('aria-pressed', String(maskActive())); b.title = maskActive() ? badgeText("build_prototype.text_044") : badgeText("build_prototype.text_045"); }
        }
        if (generation) {
            const snapshot = stageSnapshot(graph, tabId), session = getPrototypeSession(graph, tabId);
            // #8.7 validates its compiled request inside the execution runner;
            // the prototype snapshot is not a completion/preview gate for it.
            if (!segmented && session.preview && session.preview !== snapshot.fingerprint) {
                session.preview = null; session.phase = 'changed'; session.message = badgeText("build_prototype.text_046");
                if (local) node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
            }
            const sourceAvailable = !local && isPromptOnlyBuild(graph) || isNodeAvailableInAppMode(local ? node(146) : baseNode());
            if (!local) generation.update({
                busy: session.busy, error: snapshot.error, message: session.message,
                failure: session.phase === 'error' ? session.message : '',
                disabled: merged && !sourceAvailable,
                settingsHidden: merged && !sourceAvailable,
            });
            generation.element.hidden = !merged && !sourceAvailable;
            if (!local && root.lastElementChild !== generation.element) root.append(generation.element);
            if (merged) {
                if (baseCard.element.parentElement !== root) tabHeader()?.after(baseCard.element);
                if (sections.previousElementSibling !== baseCard.element) baseCard.element.after(sections);
            }
        }
        root.style.setProperty('--badge-tabs-height',`${tabHeader()?.getBoundingClientRect().height||48}px`);
        if (local) { updateLocal(); return; }
        const promptOnly = isPromptOnlyBuild(graph);
        if (baseCard) {
            baseCard.element.hidden = promptOnly || !isNodeAvailableInAppMode(baseNode());
            baseCard.update();
        }
        element.dataset.promptOnly = String(promptOnly);
        promptToggle.checked = promptOnly;
        promptToggle.disabled = Boolean(getPrototypeSession(graph, 'build').busy);
        if (merged) {
            const text = graph.extra.daelabBadgePrototypeV1.buildPrompt || '';
            if (promptInput.value !== text) promptInput.value = text;
        }
        root.querySelectorAll('span,p,label,h3,h4').forEach(e=>{
            if(e.children.length===0&&[badgeText("build_prototype.text_051"),badgeText("build_prototype.text_052"),badgeText("build_prototype.text_053")].includes(e.textContent))e.classList.add('badge-function-tip');
        });
        for (const [toggle] of invertSwitches) if (!toggle.isConnected) invertSwitches.delete(toggle);
        root.querySelectorAll('.daelab-multi-color-mask-v1-panel input[type="checkbox"]').forEach(toggle => {
            const caption = toggle.parentElement?.querySelector('span');
            if (!invertSwitches.has(toggle)) invertSwitches.set(toggle, [toggle.getAttribute('role'), toggle.getAttribute('title'), caption?.textContent]);
            if (caption && caption.textContent !== badgeText("build_prototype.text_054")) caption.textContent = badgeText("build_prototype.text_055");
            toggle.setAttribute('role', 'switch');
            toggle.title = toggle.checked ? badgeText("build_prototype.text_056") : badgeText("build_prototype.text_057");
        });
        const effect = routeEffect();
        sections.hidden = effect || promptOnly;
        const enabled = state.section === 'background' ? state.background : state.section === 'material'
            ? itemValue(hierarchy(), 'badge.path.flat_height.special_material') : state.section === 'height' ? state.heightEnabled : true;
        const selectedId = state.section && CONFIGS[state.section][0];
        const featureAvailable = key => isNodeAvailableInAppMode(node(CONFIGS[key][0])) &&
            isNodeAvailableInAppMode(key === 'height' ? node(2) : baseNode());
        const visible = referenceOpen && !sections.hidden && enabled &&
            (!merged || state.section && featureAvailable(state.section)) ? selectedId : null;
        let activeContent;
        for (const [key, s] of Object.entries(sectionButtons)) {
            s.group.hidden = false;
            s.toggle.checked = key === 'height' ? state.heightEnabled : (key === 'background' ? state.background : itemValue(hierarchy(), 'badge.path.flat_height.special_material'));
            const expanded = merged ? visible === CONFIGS[key][0] : state.section === key;
            s.b.setAttribute('aria-expanded', String(expanded));
            s.group.dataset.enabled = String(s.toggle.checked);
            s.group.dataset.expanded = String(expanded);
            s.toggle.title = s.toggle.checked ? badgeText("build_prototype.text_058") : badgeText("build_prototype.text_059");
            if (s.body) {
                s.b.disabled = !s.toggle.checked || !featureAvailable(key);
                s.body.hidden = !expanded;
                if (expanded) activeContent = s.body;
            }
        }
        if (merged) {
            sectionControls.toggleAttribute('data-expanded', Boolean(activeContent));
            element.hidden = !activeContent;
            if (activeContent && element.parentElement !== activeContent) activeContent.prepend(element);
            const editingHeight = visible === CONFIGS.height[0];
            sections.toggleAttribute('data-background-open', visible === CONFIGS.background[0]);
            bar.hidden = !editingHeight;
            toolbar.classList.toggle('cnl-reference-toolbar', !editingHeight);
            canvas.setAttribute('aria-label', editingHeight ? '高度图预览' : '底图遮罩预览');
            if (download) {
                const parent = editingHeight ? filename.parentElement : toolbar;
                if (download.parentElement !== parent) parent.append(download);
            }
            if (!editingHeight && gallery.open) gallery.close();
        }
        const headingResized = merged && syncFeatureHeading();
        let previewHeader = null;
        const inspectorItems = root.querySelectorAll(':scope > [data-testid="app-mode-widget-item"]');
        for (const item of inspectorItems) {
            const [id, widget] = item.dataset.widgetKey?.split(':').slice(-2) ?? [];
            const show = Number(id) === visible && state.section !== 'height' &&
                (!merged || widget === CONFIGS[state.section][1]);
            item.toggleAttribute(HIDDEN, !show);
            item.toggleAttribute('data-badge-build-list', show);
            if (show) {
                previewHeader = item.querySelector('.daelab-multi-color-mask-v1-panel, .daelab-badge-material-region-v1-panel')?.firstElementChild;
            }
        }
        const hideHeightBoard = visible !== 3 || !isNodeAvailableInAppMode(node(3));
        const heightPicking = !hideHeightBoard && root.hasAttribute('data-badge-color-picking');
        if (heightBoard.element.hidden !== hideHeightBoard || state.heightPicking !== heightPicking || headingResized) {
            heightBoard.element.hidden = hideHeightBoard;
            state.heightPicking = heightPicking;
            referenceResize.update();
        }
        heightBoard.setAvailable(Boolean(state.pixels));
        if (previewHeader) {
            if (preview.parentElement !== previewHeader) previewHeader.insertBefore(preview, previewHeader.lastElementChild);
        } else preview.remove();
        const selected = normalizeImageSelection(imageWidget()?.value), key = JSON.stringify([sourceNode()?.id, selected]);
        if (state.sourceKey !== key) {
            state.sourceKey = key; void load(selected, key);
            filename.textContent = selected?.filename || badgeText("build_prototype.text_060");
            filename.title = selected ? [selected.subfolder, selected.filename].filter(Boolean).join('/') : badgeText("build_prototype.text_061");
        }
        preview.disabled = !state.pixels || !state.section || !enabled || effect;
        view.options[3].disabled = state.section !== 'background';
        view.disabled = !state.preview;
        const dirty = state.preview && JSON.stringify(config()) !== state.signature;
        const missingHeight = !isPromptOnlyBuild(graph) && !effect && state.heightEnabled && !normalizeImageSelection(node(2)?.widgets?.find(w => w.name === 'image')?.value);
        const heightStatus = missingHeight ? badgeText("build_prototype.text_062")
            : state.imageTab === 'height' && !state.heightEnabled ? badgeText("build_prototype.text_063") : '';
        const previewStatus = dirty ? badgeText("build_prototype.text_065")
            : state.preview ? badgeText("build_prototype.text_066")
            : state.section && !merged ? badgeText("build_prototype.text_067") : '';
        const message = regionStatus() || heightStatus || (enabled ? previewStatus : '');
        if (status.textContent !== message) status.textContent = message;
        draw();
    }
    let generation;
    function invalidateGeneration() {
        const session = getPrototypeSession(graph, tabId);
        const hadPreview = Boolean(session.preview) || (session.phase === 'changed' && Boolean(session.message));
        session.preview = null;
        session.phase = 'changed';
        session.message = hadPreview ? badgeText("build_prototype.text_069") : '';
        if (local) node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
    }
    const localParts = [];
    let regionEditor = null, regionOverlap = null;
    let selectionRow, editRow, editEnd, selectionActions, localActions, selectionStatus, localPreview, advanced, sourceButtons, mapActions, mapPreview, mapRegenerate, mapStatus, mapProgressBar;
    let lastMapMode = null;
    let expandedBlock = refined ? null : 'selection';
    const expandedBlocks = new Set();
    const blockOpen = block => refined ? expandedBlocks.has(block) : expandedBlock === block;
    let confirmedSelection = null;
    let localGenerating = false;
    const selectionSignature = () => JSON.stringify([state.sourceKey, state.section, itemValue(hierarchy(), 'badge.post.local.color_id_map'), config()]);
    const choices = [];
    function choose(suffix) {
        colorPicker.close();
        node(95)?.daelabBooleanHierarchyV1?.setItemValue(`badge.post.local.${suffix}`, true);
        node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
        if (suffix === 'material' && localMulti() && !refined) expandedBlock = 'selection';
        if (suffix.startsWith('selection.')) { state.preview = null; state.view = 'original'; confirmedSelection = null; }
        update();
    }
    function choiceRow(title, entries, block) {
        const row = document.createElement('section'); row.className = 'badge-local-options';
        const heading = button(title, row, () => { colorPicker.close(); if (refined) { if (expandedBlocks.has(block)) expandedBlocks.delete(block); else expandedBlocks.add(block); } else expandedBlock = expandedBlock === block ? null : block; update(); });
        heading.className = 'badge-local-block-heading';
        row.dataset.block = block;
        const group = segmented ? make('div', '', row) : row;
        if (segmented) { group.setAttribute('role', 'group'); group.setAttribute('aria-label', title); }
        const controls = [];
        for (const [suffix, label] of entries) {
            const b = button(label, group, () => choose(suffix)); choices.push([b, suffix]); controls.push(b);
        }
        if (segmented) decorateExclusivePair(group, controls, block === 'selection' ? ['color', 'brush'] : ['text', 'material']);
        localParts.push(row); return row;
    }
    if (local) {
        selectionRow = choiceRow(badgeText(refined ? 'refinement.selection' : "build_prototype.text_070"), [['selection.color', badgeText("build_prototype.text_071")], ['selection.polygon', badgeText("build_prototype.text_072")]], 'selection');
        editRow = choiceRow(badgeText(refined ? 'refinement.description' : "build_prototype.text_073"), [['semantic', badgeText("build_prototype.text_074")], ['material', (refined || isBadge88(graph)) ? badgeText("build_prototype.text_075") : badgeText("build_prototype.text_076")]], 'edit');
        selectionRow.classList.add('badge-local-block-start'); editRow.classList.add('badge-local-block-start');
        advanced = document.createElement('div'); advanced.className = 'badge-color-source';
        const sourceRow = make('div', '', advanced); sourceRow.className = 'badge-color-source-row';
        make('span', badgeText("build_prototype.text_077"), sourceRow);
        const sourceToggle = make('div', '', sourceRow); sourceToggle.className = 'badge-color-source-toggle'; sourceToggle.setAttribute('role', 'radiogroup'); sourceToggle.setAttribute('aria-label', badgeText("build_prototype.text_078"));
        sourceButtons = [false, true].map(useMap => {
            const control = button(segmented ? useMap ? badgeText("build_prototype.text_079") : badgeText("build_prototype.text_080") : useMap ? badgeText("build_prototype.text_081") : badgeText("build_prototype.text_082"), sourceToggle, () => {
                if (!live()) return;
                node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.color_id_map', useMap);
                update();
            });
            control.setAttribute('role', 'radio');
            control.onkeydown = event => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const target = sourceButtons[event.key === 'Home' ? 0 : event.key === 'End' ? 1 : Number(!useMap)]; target.click(); target.focus(); } };
            return control;
        });
        if (segmented) decorateExclusivePair(sourceToggle, sourceButtons, ['image', 'map']);
        mapActions = make('div', '', sourceRow); mapActions.className = 'badge-color-source-actions';
        mapPreview = button(badgeText("build_prototype.text_083"), mapActions, () => { mapShown = !(mapShown && state.view === 'original'); state.view = 'original'; update(); });
        if (segmented) {
            mapPreview.textContent = badgeText("build_prototype.text_084");
            mapPreview.setAttribute('aria-label', badgeText("build_prototype.text_085"));
            mapPreview.title = badgeText("build_prototype.text_086");
        }
        mapRegenerate = button(badgeText("build_prototype.text_087"), mapActions, () => void generateMap(Boolean(mapImage), true));
        mapRegenerate.setAttribute('aria-label', badgeText("build_prototype.text_088")); mapRegenerate.title = badgeText("build_prototype.text_089");
        mapRegenerate.className = 'badge-color-source-regenerate';
        mapStatus = make('span', '', advanced); mapStatus.setAttribute('role', 'status');
        mapProgressBar = make('progress', '', advanced); mapProgressBar.max = 100; mapProgressBar.setAttribute('aria-label', badgeText("build_prototype.text_090"));
        make('p', segmented ? badgeText("build_prototype.text_091") : badgeText("build_prototype.text_092"), advanced);
        localParts.push(advanced);
        selectionActions = document.createElement('section'); selectionActions.className = 'badge-local-options badge-local-block-end';
        if (isBadge88(graph)) {
            const label = make('label', badgeText("build_prototype.text_093"), selectionActions);
            regionPreviewScope = make('select', '', label);
            regionPreviewScope.setAttribute('aria-label', badgeText("build_prototype.text_094"));
            for (const [value, key] of [["all", "preview.regions.all"], ["selected", "preview.regions.selected"]]) { const option = document.createElement('option'); option.value = value; option.textContent = badgeText(key); regionPreviewScope.append(option); }
            regionPreviewScope.onchange = () => { state.view = 'original'; toggleMaskPreview(); };
        }
        localParts.push(selectionActions);
        editEnd = document.createElement('div'); editEnd.className = 'badge-local-options badge-local-block-end badge-local-edit-end';
        if (refined) {
            regionEditor = createRegionEditor87(graph, root, {live,
                async onPreview(id, mode = 'overlay') {
                    referenceOpen = true;
                    if (region87() && mode !== 'conflicts') {
                        state.view = 'original';
                        await toggleMaskPreview();
                        if (!live() || !state.preview || regionEditor?.selectedId !== id) return;
                        state.view = mode; state.drawn = null; update(); return;
                    }
                    state.preview = config(); state.signature = JSON.stringify(state.preview);
                    regionOverlap = mode === 'conflicts' && selectionPixels() && state.pixels ? countRegionOverlap87(selectionPixels().data, state.pixels.data, state.preview) : null;
                    state.view = mode; state.drawn = null; update();
                },
                onChange() { ++geometryJob; state.geometryError = ''; state.geometryBusy = false; state.geometry = null; regionOverlap = null; state.preview = null; state.drawn = null; state.view = 'original'; confirmedSelection = null; update(); },
            });
            localParts.push(regionEditor.selection, regionEditor.materials);
        }
        if (isBadge88(graph)) {
            const note = make('p', badgeText('build_prototype.text_095'), editEnd); note.className = 'badge-local-material-help';
            button(badgeText('build_prototype.text_096'), editEnd, () => { expandedBlock = 'selection'; update(); });
        }
        localParts.push(editEnd);
        localActions = document.createElement('section'); localActions.className = 'badge-local-options badge-local-page-actions';
        localPreview = button(badgeText("build_prototype.text_097"), selectionRow, toggleMaskPreview);
        localPreview.className = 'badge-build-mask-preview';
        selectionStatus = make('p', '', selectionActions); selectionStatus.setAttribute('role', 'status');
        const generateLocal = async () => {
            if (!live() || localGenerating) return;
            localGenerating = true;
            try {
                if (segmented) { await runPrototype(graph, 'local'); if (live()) update(); return; }
                // Keep the existing simulation confirmation contract behind one user action.
                node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
                await runPrototype(graph, 'local');
                if (!live() || confirmedSelection !== selectionSignature()) return;
                const current = stageSnapshot(graph, 'local');
                if (current.error || getPrototypeSession(graph, 'local').preview !== current.fingerprint) return;
                node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', true);
                await runPrototype(graph, 'local'); if (live()) update();
            } finally { localGenerating = false; }
        };
        generation = createGenerationPanel(graph, 'local', { live, onGenerate: generateLocal, onChange: invalidateGeneration, captureHistory });
        if (generation.modelControl) {
            const modelLabel = make('span', badgeText('refinement.model'), generation.modelControl);
            generation.modelControl.prepend(modelLabel);
            generation.modelControl.classList.add('badge-local-model-control');
            localParts.push(generation.modelControl);
        }
        localActions.append(generation.element);
        localParts.push(localActions);
    }
    function updateLocal() {
        if (segmented) {
            const source = localTargets87(graph).source;
            const busy = Boolean(getPrototypeSession(graph, 'local').busy);
            resultPicker.update();
            targetSourceButtons.forEach((control, i) => { const selected = (i === 0 ? 'generated' : 'existing') === source; control.setAttribute('aria-checked', String(selected)); control.tabIndex = selected ? 0 : -1; });
            targetSourceButtons[0].disabled = busy || !normalizeImageSelection(localTargets87(graph).generated);
            targetSourceButtons[1].disabled = busy;
            targetSourceButtons[0].title = busy ? badgeText("build_prototype.text_098") : targetSourceButtons[0].disabled ? badgeText("build_prototype.text_099") : badgeText("build_prototype.text_100");
            uploadButton.hidden = existing.hidden = source !== 'existing';
            uploadButton.disabled = busy || Boolean(latestUpload);
            existing.disabled = busy;
        }
        sections.hidden = true;
        const h = hierarchy(), enabled = itemValue(h, 'badge.post.local');
        const multi = localMulti();
        const colorNodeId = multi ? localColorNodeId() : 104;
        if (regionPreviewScope) regionPreviewScope.parentElement.hidden = !multi;
        const color = itemValue(h, 'badge.post.local.selection.color');
        const polygon = itemValue(h, 'badge.post.local.selection.polygon');
        const mapMode = !targetOnly88(graph) && itemValue(h, 'badge.post.local.color_id_map');
        view.querySelector('option[value=original]').textContent = color && mapMode && mapShown && (!segmented || selectionPixels()) ? badgeText("build_prototype.text_101") : badgeText("build_prototype.text_102");
        if (lastMapMode !== mapMode) {
            if (!mapMode) { ++mapJob; mapBusy = false; }
            mapShown = true; lastMapMode = mapMode; colorPicker.close(); state.preview = null; state.view = 'original'; confirmedSelection = null;
            node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
        }
        sourceButtons.forEach((control, i) => { control.setAttribute('aria-checked', String(Boolean(i) === mapMode)); control.tabIndex = Boolean(i) === mapMode ? 0 : -1; control.disabled = !enabled || !state.pixels || !isNodeAvailableInAppMode(node(colorNodeId)); });
        // #8.7 may restore an existing map here, but only the explicit button may submit GPT work.
        if (mapMode && color && state.pixels && (!mapSource || mapSource !== state.pixels || (!segmented && !mapImage && !mapBusy && !mapError))) void generateMap(false, !segmented);
        mapActions.hidden = !mapMode; mapStatus.hidden = !mapMode; mapProgressBar.hidden = !mapMode || !mapBusy;
        mapProgressBar.value = mapProgress;
        if (segmented && mapBusy) mapProgressBar.removeAttribute('value');
        mapStatus.textContent = mapError || (mapBusy ? segmented ? badgeText("build_prototype.text_103") : badgeText("build_prototype.text_104", {p0: (mapProgress)}) : mapImage ? badgeText("build_prototype.text_105") : state.pixels && segmented ? badgeText("build_prototype.text_106") : badgeText("build_prototype.text_107"));
        mapPreview.disabled = !enabled || !selectionPixels() || mapBusy;
        mapPreview.setAttribute('aria-pressed', String(Boolean(mapImage && mapShown && state.view === 'original')));
        mapRegenerate.disabled = !enabled || !state.pixels || mapBusy;
        if (segmented) {
            const label = mapImage ? badgeText("build_prototype.text_108") : badgeText("build_prototype.text_109");
            mapPreview.hidden = !mapImage;
            mapRegenerate.textContent = mapBusy ? badgeText("build_prototype.text_110") : mapImage ? badgeText("build_prototype.text_111") : badgeText("build_prototype.text_112");
            mapRegenerate.setAttribute('aria-label', label); mapRegenerate.title = label;
            mapRegenerate.style.width = 'auto'; mapRegenerate.style.minWidth = 'max-content';
        }
        const nextSection = color ? 'color' : 'polygon';
        if (nextSection !== state.section) { state.section = nextSection; state.preview = null; state.view = 'original'; colorPicker.close(); }
        const available = enabled && isNodeAvailableInAppMode(sourceNode());
        element.hidden = !available;
        const editingCanvas = available && polygon && !color && blockOpen('selection') && isNodeAvailableInAppMode(node(142));
        frame.hidden = editingCanvas;
        toolbar.hidden = editingCanvas;
        if (download) download.hidden = editingCanvas;
        const resizeBar = element.querySelector('.badge-reference-resize');
        if (resizeBar) resizeBar.hidden = editingCanvas;
        element.dataset.canvasEditing = String(editingCanvas);
        for (const part of localParts) part.hidden = !enabled;
        advanced.hidden = targetOnly88(graph) || !enabled || !color || !blockOpen('selection');
        selectionActions.hidden = !enabled || !blockOpen('selection');
        selectionActions.classList.toggle('badge-region-preview-actions', region87());
        editEnd.hidden = !enabled || !blockOpen('edit');
        if (isBadge88(graph)) for (const child of editEnd.children) child.hidden = !multi;
        if (regionEditor) {
            regionEditor.update(JSON.stringify([sourceNode()?.id, imageWidget()?.value]));
            const visible = enabled && region87() && isNodeAvailableInAppMode(node(colorNodeId)) && isNodeAvailableInAppMode(node(106));
            regionEditor.selection.hidden = !visible || !blockOpen('selection');
            regionEditor.materials.hidden = !visible || !blockOpen('edit');
        }
        for (const row of [selectionRow, editRow]) {
            const expanded = blockOpen(row.dataset.block);
            row.dataset.expanded = String(expanded);
            const pair = row.querySelector('.badge-exclusive-pair'); if (pair) pair.hidden = !expanded;
            row.querySelector('.badge-local-block-heading').setAttribute('aria-expanded', String(expanded));
            row.querySelectorAll('button:not(.badge-local-block-heading):not(.badge-build-mask-preview)').forEach(b => { b.hidden = !expanded; });
        }
        for (const [b, suffix] of choices) { b.setAttribute('aria-pressed', String(itemValue(h, `badge.post.local.${suffix}`))); b.disabled = !enabled; }
        const selected = available ? normalizeImageSelection(imageWidget()?.value) : null;
        if (segmented && available) syncPolygonTarget87(graph);
        const key = JSON.stringify([sourceNode()?.id, selected]);
        if (state.sourceKey !== key) {
            state.sourceKey = key; regionOverlap = null; colorPicker.close();
            node(95)?.daelabBooleanHierarchyV1?.setItemValue('badge.post.local.apply', false);
            void load(selected, key);
            filename.textContent = selected?.filename || badgeText("build_prototype.text_113");
            filename.title = selected ? [selected.subfolder, selected.filename].filter(Boolean).join('/') : badgeText("build_prototype.text_114");
        }
        // Keep native App Mode items as direct children, preserving its visibility and lifecycle contracts.
        const items = [...root.querySelectorAll(':scope > [data-testid="app-mode-widget-item"]')];
        for (const item of items) {
            const id = Number(item.dataset.widgetKey?.split(':').at(-2));
            const show = enabled && ((blockOpen('selection') && ((id === colorNodeId && color) || (id === 142 && polygon))) || (blockOpen('edit') && ((id === 105 && itemValue(h, 'badge.post.local.semantic')) || (id === 106 && !multi && itemValue(h, 'badge.post.local.material'))))) && isNodeAvailableInAppMode(node(id));
            item.toggleAttribute(HIDDEN, !show || (region87() && id === colorNodeId)); item.toggleAttribute('data-badge-build-list', show);
            item.toggleAttribute('data-badge-local-body', show);
        }
        // Move only our section headers. Native items stay under their Vue-owned parent.
        const findItem = ids => items.find(item => ids.includes(Number(item.dataset.widgetKey?.split(':').at(-2))));
        const place = (part, anchor) => { if (part.nextElementSibling !== anchor) root.insertBefore(part, anchor); };
        if (generation.modelControl) place(generation.modelControl, localActions);
        place(editEnd, generation.modelControl || localActions);
        place(editRow, findItem([105, 106]) || editEnd);
        place(selectionActions, editRow);
        place(selectionRow, findItem([colorNodeId, 142]) || selectionActions);
        if (regionEditor) {
            place(regionEditor.selection, selectionActions);
            place(regionEditor.materials, editEnd);
        }
        const maskNode = node(color ? colorNodeId : 142);
        const colorPanel = items.find(item => Number(item.dataset.widgetKey?.split(':').at(-2)) === colorNodeId)?.querySelector('.daelab-multi-color-mask-v1-panel, .daelab-badge-material-region-v1-panel');
        if (segmented) {
            const colorItem = findItem([colorNodeId]);
            if (multi && regionEditor) place(advanced, regionEditor.selection);
            else if (colorItem) place(advanced, colorItem);
        } else if (colorPanel && advanced.parentElement !== colorPanel) colorPanel.insertBefore(advanced, colorPanel.firstElementChild?.nextSibling || null);
        const maskHeader = color ? colorPanel?.firstElementChild : node(142)?.polygonWidget?.container?.querySelector('.badge-selection-tools');
        const previewParent = region87() ? selectionActions : maskHeader || selectionRow;
        if (localPreview.parentElement !== previewParent || localPreview !== previewParent.lastElementChild) previewParent.append(localPreview);
        localPreview.hidden = !enabled || !blockOpen('selection');
        preview.disabled = !state.pixels || !isNodeAvailableInAppMode(maskNode);
        view.disabled = !state.preview;
        const dirty = Boolean(state.preview && JSON.stringify(config()) !== state.signature);
        status.textContent = regionStatus() || (dirty ? badgeText("build_prototype.text_115") : state.preview ? badgeText("build_prototype.text_116") : polygon ? badgeText("build_prototype.text_117") : mapMode ? segmented && !selectionPixels() ? mapBusy ? badgeText("build_prototype.text_118") : badgeText("build_prototype.text_119") : badgeText("build_prototype.text_120") : badgeText("build_prototype.text_121"));
        const snapshot = stageSnapshot(graph, 'local'), session = getPrototypeSession(graph, 'local');
        localPreview.disabled = !available || !selectionPixels() || (!color && !polygon) || !isNodeAvailableInAppMode(maskNode) || session.busy;
        const selectionReady = confirmedSelection === selectionSignature() && !dirty;
        selectionStatus.textContent = selectionReady ? color ? badgeText("build_prototype.text_122") : badgeText("build_prototype.text_123") : confirmedSelection ? badgeText("build_prototype.text_124") : badgeText("build_prototype.text_125");
        const drawing = node(142)?.polygonWidget;
        const showCanvasMask = editingCanvas && maskActive() && state.pixels;
        if (drawing) {
            const previous = drawing.badgePrototypeMaskPreview;
            if (showCanvasMask && previous?.info !== state.preview) {
                drawing.badgePrototypeMaskPreview = { info: state.preview, width: state.pixels.width, height: state.pixels.height };
                node(142).redrawPolygonCanvas?.();
            } else if (!showCanvasMask && previous) {
                delete drawing.badgePrototypeMaskPreview;
                node(142).redrawPolygonCanvas?.();
            }
        }
        let generationMessage = graph.extra?.daelabBadgeExecutionV1?.version === 1
            ? session.busy ? badgeText("build_prototype.text_126") : snapshot.error ? badgeText("build_prototype.text_127", {p0: (snapshot.error)}) : session.message || badgeText("build_prototype.text_128")
            : session.busy ? badgeText("build_prototype.text_129") : snapshot.error ? badgeText("build_prototype.text_130", {p0: (snapshot.error)}) : !selectionReady ? badgeText("build_prototype.text_131") : (session.phase === 'applied' && session.preview === snapshot.fingerprint ? badgeText("build_prototype.text_132") : badgeText("build_prototype.text_133"));
        if (multi && !session.busy && !snapshot.error && session.phase !== 'error') {
            const rows = config().groups?.filter(g => !g.material_pending).length || 0;
            const count = refined ? 1 : graph.extra.daelabBadgePrototypeV1.generation?.local?.count || 1;
            const hasPalette = !region87() && (!refinedBadge87(graph) && normalizeImageSelection(graph.extra.daelabBadgePrototypeV1.paletteReference)
                || normalizeImageSelection(node(1)?.widgets?.find(w => w.name === 'image')?.value));
            generationMessage += badgeText("build_prototype.text_134", {p0: (rows), p1: (count), p2: ((rows + Number(Boolean(hasPalette))) * count)});
            if (!region87()) selectionStatus.textContent = badgeText('build_prototype.text_135');
        }
        generation.update({
            busy: session.busy || localGenerating, error: snapshot.error, message: generationMessage,
            failure: session.phase === 'error' ? generationMessage : '',
            disabled: !available || (!segmented && !selectionReady),
        });
        if (region87()) selectionStatus.textContent = '选择列表中的层可以预览修改区域遮罩。';
        draw();
    }
    if (!local) {
        generation = createGenerationPanel(graph, 'build', {
            live, onGenerate: () => runPrototype(graph, 'build'), onChange: invalidateGeneration, captureHistory,
            prompt: merged ? { element: promptSection, input: promptInput, title: '生成' } : undefined, settingsExtra: promptMode, api,
        });
        root.append(generation.element);
    }
    if (graph.extra?.daelabBadgeExecutionV1?.version === 1) {
        void loadModelAccess(api, 'badge', local ? 'local' : 'build').then(access => {
            if (!live()) return;
            generation.setAccess(access);
            update();
        });
    }
    root.dataset.badgeBuild = '1';
    if (refined) root.dataset.badgeRefinedUi = '1';
    if (local) {
        root.dataset.badgeLocal = '1';
        root.append(...localParts);
    }
    if (merged) {
        root.dataset.badgeBuildSplit = '';
        tabHeader().after(baseCard.element, sections);
        element.hidden = true;
        heightBoard.element.hidden = true;
        sectionButtons.height.body.append(element, heightBoard.element);
    } else {
        tabHeader().after(element);
        if (!local) {
            heightBoard.element.hidden = true;
            element.after(heightBoard.element);
        }
    }
    const referenceResize = attachReferenceResize(root, element, frame, graph, live, () => {
        const heading = state.featureHeadingHeight;
        if (merged && sections.hasAttribute('data-background-open')) return heading + 200;
        if (local || heightBoard.element.hidden) return heading + 120;
        if (state.heightPicking) return heading;
        const board = heightBoard.element;
        const firstTier = board.querySelector('.badge-height-tier');
        if (!firstTier) return heading + 120;
        // Keep the first tier in view when the sidebar has room below the reference.
        const listHeight = firstTier.getBoundingClientRect().bottom - board.getBoundingClientRect().top;
        return heading + Math.max(120, listHeight + 24);
    });
    const featureResize = merged ? new ResizeObserver(() => {
        if (syncFeatureHeading()) referenceResize.update();
    }) : null;
    featureResize?.observe(sectionControls);
    function keepGenerationReachable() {
        const panel = generation.element.getBoundingClientRect();
        const viewport = root.getBoundingClientRect();
        // Release the normal dock while the generation card passes through the scroller.
        // Color picking retains its own source dock and scroll padding.
        const panelInView = !generation.element.hidden &&
            panel.top < viewport.bottom && panel.bottom > viewport.top;
        root.toggleAttribute('data-badge-generation-in-view', panelInView);
    }
    const generationResize = merged ? null : new ResizeObserver(keepGenerationReachable);
    if (generationResize) {
        root.addEventListener('scroll', keepGenerationReachable, { passive: true });
        generationResize.observe(root);
        generationResize.observe(generation.element);
    }
    const resumeDrawing = event => {
        if (local && live() && event.target === node(142)?.polygonWidget?.canvas && maskActive()) {
            state.view = 'original'; update();
        }
    };
    root.addEventListener('pointerdown', resumeDrawing, true);
    update();
    return { graph, workflowId, root, element: baseCard?.element ?? element, tabId, update, dispose() {
        regionEditor?.dispose();
        root.removeEventListener('pointerdown', resumeDrawing, true);
        root.removeEventListener('scroll', keepGenerationReachable);
        generationResize?.disconnect();
        root.removeAttribute('data-badge-generation-in-view');
        targetSources?.remove();
        releasePrompt?.();
        referenceToolbar.dispose();
        if (merged) {
            featureResize.disconnect();
            releaseSections.forEach(release => release());
            baseCard.dispose();
            sections.remove();
            delete root.dataset.badgeBuildSplit;
            root.style.removeProperty('--badge-feature-heading-height');
        }
        if (refined) delete root.dataset.badgeRefinedUi;
        if (local && node(142)?.polygonWidget?.badgePrototypeMaskPreview) {
            delete node(142).polygonWidget.badgePrototypeMaskPreview;
            node(142).redrawPolygonCanvas?.();
        }
        state.disposed = true; generation.dispose(); referenceResize.dispose(); colorPicker.dispose(); heightBoard.dispose(); materialStrip.dispose(); localPreview?.remove(); preview.remove(); gallery.close(); element.remove(); delete root.dataset.badgeBuild;
        root.style.removeProperty('--badge-tabs-height');root.querySelectorAll('.badge-function-tip').forEach(e=>e.classList.remove('badge-function-tip'));
        for (const [toggle, attrs] of invertSwitches) {
            ['role','title'].forEach((name,i) => attrs[i] === null ? toggle.removeAttribute(name) : toggle.setAttribute(name, attrs[i]));
            const caption = toggle.parentElement?.querySelector('span');
            if (caption && attrs[2] != null) caption.textContent = attrs[2];
        }
        invertSwitches.clear();
        for (const part of localParts) part.remove();
        delete root.dataset.badgeLocal;
        delete root.dataset.badgeUi;
        delete root.dataset.badgeVersion;
        root.querySelectorAll('[data-badge-local-body]').forEach(e => e.removeAttribute('data-badge-local-body'));
        root.querySelectorAll('[data-badge-reference-body]').forEach(e => e.removeAttribute('data-badge-reference-body'));
        root.querySelectorAll(`[${HIDDEN}],[data-badge-build-list]`).forEach(e => { e.removeAttribute(HIDDEN); e.removeAttribute('data-badge-build-list'); });
    } };
}

const registrationKey = Symbol.for('DAELAB.BadgeBuildPrototype.registered');
if (!globalThis[registrationKey]) {
globalThis[registrationKey] = true;
app.registerExtension({ name: 'DAELAB.BadgeBuildPrototype', setup() {
    const installed = Symbol.for('DAELAB.BadgeBuildPrototype.installed');
    if (app[installed]) return;
    app[installed] = true;
    const style = document.createElement('style');
    style.textContent = REGION_EDITOR_CSS + `
    .badge-color-source {padding:10px 0;border-bottom:1px solid #414950;margin-bottom:8px;}
    .badge-color-source[hidden] {display:none!important;}
    .badge-color-source-row {display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
    .badge-color-source-toggle {display:flex;gap:0;border:1px solid #596975;border-radius:6px;overflow:hidden;}
    .badge-color-source .badge-color-source-toggle button {border:0;border-radius:0;box-shadow:none;}
    .badge-color-source-toggle button + button {border-left:1px solid #596975!important;}
    .badge-color-source-actions {display:flex;align-items:center;gap:5px;margin-left:auto;}
    .badge-color-source-actions[hidden],.badge-color-source progress[hidden],.badge-color-source span[hidden] {display:none!important;}
    .badge-color-source .badge-color-source-regenerate {font-size:21px;padding:1px 8px;}
    .badge-color-source [role="status"] {display:inline-block;margin-top:8px;font-size:12px;color:#aabac5;}
    .badge-color-source progress {display:block;width:100%;height:5px;margin-top:5px;accent-color:#39c8b1;}
    .badge-color-source button[aria-checked="true"] {background:#287d70;color:white;}
    .badge-color-source button[aria-checked="false"] {background:#242b31;color:#abb5bd;}
    .badge-color-source button {padding:6px 12px;border:1px solid #596975;border-radius:6px;background:#283139;color:#dce7ee;cursor:pointer;}
    .badge-color-source button[aria-pressed="true"] {background:#254a43;border-color:#39c8b1;color:#dcfff5;box-shadow:inset 0 0 0 1px #39c8b1;}
    .badge-color-source button:disabled {opacity:.45;cursor:default;}
    .badge-color-source button:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    .badge-color-source p {margin:7px 0 0;color:#aabac5;font-size:12px;}
    .badge-local-options {flex:none;margin:0 8px;padding:12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-inline:1px solid #46535d;background:#20282e;color:#dce7ee;}
    .badge-local-block-start {margin-top:14px;border-top:1px solid #46535d;border-radius:10px 10px 0 0;padding-bottom:10px;}
    .badge-local-block-start strong {flex-basis:100%;margin-bottom:5px;}
    .badge-local-block-end {border-bottom:1px solid #46535d;border-radius:0 0 10px 10px;margin-bottom:4px;}
    [data-badge-local-body] {margin:0 8px!important;padding:4px 12px!important;border-inline:1px solid #46535d;background:#20282e;}
    [data-badge-local-body] > div:first-child {display:none!important;}
    .badge-local-options[hidden] {display:none!important;}
    .badge-local-options strong {font-size:14px;margin-right:10px;}
    .badge-local-options p {width:100%;margin:4px 0;color:#aabac5;font-size:12px;}
    .badge-local-options button {padding:7px 14px;border-radius:999px;border:1px solid #596975;background:#283139;color:#dce7ee;cursor:pointer;}
    .badge-local-options button[aria-pressed="true"] {border-color:#39c8b1;background:#254a43;color:#dcfff5;box-shadow:inset 0 0 0 1px #39c8b1;}
    .badge-local-options button:disabled {opacity:.45;cursor:default;}
    .badge-local-options button:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    .badge-local-options button[hidden] {display:none!important;}
    .badge-local-options .badge-local-block-heading {flex-basis:100%;display:flex;justify-content:space-between;text-align:left;font-weight:600;font-size:14px;border:0;border-radius:0;padding:2px 0 7px;background:transparent;color:#e4edf4;}
    .badge-local-block-heading::after {content:'';flex:0 0 10px;width:10px;height:10px;box-sizing:border-box;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);margin:0 10px 5px 16px;color:#d6e4ee;}
    .badge-local-block-heading[aria-expanded="false"]::after {transform:rotate(-45deg);margin-bottom:0;}
    .badge-local-block-heading {align-items:center;cursor:pointer;}
    .badge-local-block-heading:hover::after {color:#80bfff;}
    .badge-local-block-start[data-expanded="false"] {border-bottom:1px solid #46535d;border-radius:10px;padding-bottom:8px;}
    .badge-local-options.badge-region-preview-actions {flex-wrap:nowrap;align-items:center;gap:12px;}
    .badge-local-options.badge-region-preview-actions > p {flex:1;min-width:0;width:auto;margin:0;}
    .badge-local-options.badge-region-preview-actions > button {flex:none;margin-left:auto;}
    .badge-local-edit-end {padding:4px 12px;}
    .badge-local-page-actions {display:block;margin:0;padding:0;border:0;background:transparent;}
    .badge-local-page-actions .badge-local-primary {width:100%;flex-basis:100%;min-height:44px;border-radius:8px;border:1px solid #249fea;background:#087fc7;color:#fff;font-weight:600;}
    .badge-local-page-actions .badge-local-primary:hover:not(:disabled) {background:#0993df;}
    details.badge-local-options {display:block;}
    details.badge-local-options button {margin-top:10px;}
    [data-badge-build="1"] { overflow-y:auto!important;overflow-x:hidden!important; }
    [data-badge-build="1"] > [data-daelab-app-layout-owned="panel"],
    [data-badge-build="1"] > [data-daelab-badge-prototype], [${HIDDEN}] { display:none!important; }
    .badge-build-workspace {flex:none;min-width:0;padding:8px;background:#1b2024;color:#e4eaee;}
    .badge-reference-resize {margin:3px 0 -8px;}
    [data-badge-build="1"] > [data-daelab-app-layout-owned="tabs"]:not([data-badge-ui]) {position:sticky;top:0;z-index:12;background:#171717;}
    [data-badge-build="1"] > .badge-build-workspace {position:sticky;top:var(--badge-tabs-height,48px);z-index:11;box-shadow:0 3px 8px #0005;}
    .badge-build-base-prompt {display:block;width:100%;box-sizing:border-box;margin-bottom:10px;font-size:14px;font-weight:600;}
    .badge-build-base-prompt summary {display:flex;flex-wrap:wrap;align-items:center;gap:8px;list-style:none;cursor:pointer;padding:4px 0;user-select:none;}
    .badge-build-base-prompt summary::-webkit-details-marker {display:none;}
    .badge-build-prompt-toggle {margin-left:auto;display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:normal;cursor:pointer;}
    .badge-build-workspace[data-prompt-only="true"] > :not(.badge-build-base-prompt) {display:none!important;}
    .badge-build-base-prompt :is(summary,textarea):focus-visible {outline:2px solid #80bfff;outline-offset:2px;border-radius:4px;}
    .badge-build-base-prompt textarea {display:block;width:100%;box-sizing:border-box;margin-top:8px;padding:10px;border:1px solid #52606b;border-radius:6px;background:#242b31;color:#e4edf4;resize:vertical;font:inherit;font-weight:normal;}
    .badge-function-tip {display:block!important;flex:1 1 100%;width:100%;min-width:0;box-sizing:border-box;border-left:3px solid #62a7d7;border-radius:4px;background:#223039;padding:10px 12px!important;color:#cde3f3!important;font-size:13px!important;font-weight:normal!important;}
    .badge-color-popup {position:fixed;z-index:100000;width:260px;padding:12px;border:1px solid #647885;border-radius:8px;background:#202a31;color:#e5edf4;box-shadow:0 8px 30px #0008;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);overflow:auto;}
    .badge-color-popup[hidden] {display:none;}
    .badge-color-popup canvas {display:block;width:240px;height:130px;margin:8px 0;cursor:crosshair;}
    .badge-color-popup label {display:flex;align-items:center;gap:8px;margin:6px 0;}
    .badge-color-popup input {min-width:0;flex:1;background:#303d47;color:white;}
    .badge-color-popup button {padding:5px 8px;margin:4px 4px 0 0;background:#315d7b;color:white;border:1px solid #6990ab;border-radius:4px;cursor:pointer;}
    .badge-build-bar,.badge-build-sections {display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:4px 0;}
    .badge-build-upload-bar {flex-wrap:nowrap;}
    .badge-build-upload-bar > [role="tablist"] {display:flex;gap:4px;flex:none;}
    .badge-build-workspace button,.badge-build-workspace select {background:#2d343a;color:#e4eaee;border:1px solid #52606b;border-radius:6px;padding:5px 8px;font-size:12px;max-width:190px;}
    .badge-build-workspace button {cursor:pointer;} .badge-build-workspace button:disabled {opacity:.45;cursor:default;}
    .badge-build-workspace [aria-selected="true"] {border-color:#39c8b1;background:#254a43;}
    .badge-build-workspace :focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    .badge-build-mask-preview,.badge-local-options .badge-build-mask-preview,.badge-selection-tools .badge-build-mask-preview {flex:none;width:auto;min-width:78px;height:auto;margin-left:auto;padding:4px 10px;border:1px solid #3299eb;border-radius:6px;background:#087ccb;color:white;font-size:12px;line-height:20px;white-space:nowrap;cursor:pointer;}
    .badge-height-board {flex:0 0 auto;min-height:0;overflow:visible;padding:10px;color:#e4eaee;container-type:inline-size;}
    .badge-height-board[hidden] {display:none;}
    .badge-height-board-header,.badge-height-fallback {display:flex;align-items:center;gap:12px;margin-bottom:10px;}
    .badge-height-fallback {font-size:12px;color:#abb9c4;}
    .badge-height-board input,.badge-height-board select,.badge-height-board button {background:#292f35;color:#e4eaee;border:1px solid #4d5a65;border-radius:5px;padding:5px;}
    .badge-height-board button {cursor:pointer;}
    .badge-height-board button:disabled {opacity:.4;cursor:default;}
    .badge-height-board .badge-build-mask-preview {background:#087ccb;}
    .badge-height-tier {border:1px solid #414c55;border-radius:8px;padding:8px;margin-bottom:6px;background:#20262b;}
    .badge-height-tier[data-over] {border-color:#25c9b5;background:#23463f;}
    .badge-height-tier-title {display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:6px;}
    .badge-height-alpha {display:flex;align-items:center;gap:6px;white-space:nowrap;font-weight:normal;color:#bdc9d2;}
    .badge-height-tier-actions {margin-left:auto;display:flex;gap:6px;}
    .badge-height-tier-actions button {display:flex;align-items:center;gap:4px;white-space:nowrap;}
    .badge-height-tier-actions img {width:16px;height:16px;filter:invert(1);}
    .badge-height-tier-title {flex-wrap:wrap;}
    .badge-height-cards {margin-left:24px;padding:8px!important;border:1px solid #414f59;border-radius:6px;}
    .badge-height-group-handle {border-style:dashed!important;color:#a8bbc9!important;font-size:12px;}
    .badge-height-tier[data-over]::after {content:attr(data-drop-label);display:block;color:#70e3cf;border-top:2px solid #25c9b5;margin-top:6px;padding-top:4px;}
    .badge-height-tier[data-over="swap"] {outline:2px solid #25c9b5;}
    .badge-height-tier[data-over="add"] .badge-height-color-list {outline:2px dashed #25c9b5;outline-offset:3px;}
    .badge-height-drag-ghost {position:fixed;z-index:99999;pointer-events:none;display:flex;gap:5px;align-items:center;padding:10px;border:1px solid #25c9b5;border-radius:8px;background:#23393e;color:white;box-shadow:0 4px 20px #0008;}
    .badge-height-drag-ghost span {width:18px;height:18px;border:1px solid #aaa;border-radius:3px;}
    .badge-height-alpha-track {display:flex;flex-direction:column;width:160px;}
    .badge-height-alpha-value {min-width:4ch;text-align:right;font-variant-numeric:tabular-nums;color:#e4eaee;}
    .badge-height-alpha input[type=range] {width:100%;margin:0;padding:0;accent-color:#62a7d7;border:0;cursor:pointer;}
    .badge-height-alpha-ticks {display:flex;justify-content:space-between;padding:0 7px;pointer-events:none;}
    .badge-height-alpha-ticks i {height:4px;width:1px;background:#8a99a5;}
    .badge-height-count {display:flex;align-items:center;gap:10px;}
    .badge-height-count button {width:30px;height:30px;}
    .badge-height-tier-title > span {width:16px;height:16px;border:1px solid #88929b;border-radius:3px;}
    .badge-height-cards {display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:start;}
    .badge-height-color-actions {display:flex;gap:6px;align-items:center;padding-top:3px;}
    .badge-height-board .badge-height-circle {display:flex;align-items:center;justify-content:center;width:34px;height:34px;padding:0;border-radius:50%;font-size:19px;flex:none;}
    .badge-height-color-list {display:flex;flex-direction:column;gap:6px;min-width:0;}
    .badge-height-color-list .badge-height-color {align-self:stretch;}
    .badge-height-color-list .height-hex {flex:1;min-width:70px;}
    .badge-height-empty {color:#8d9ba6;font-size:12px;padding:10px 0;}
    .badge-height-color {display:flex;gap:5px;align-items:center;border:1px solid #4a5964;border-radius:6px;padding:4px;background:#2b343c;}
    .badge-height-color [draggable] {cursor:grab;padding:4px;}
    .badge-height-color input[type=color] {width:30px;height:30px;padding:2px;cursor:pointer;}
    .badge-height-color .height-hex {width:78px;}
    .badge-height-color input[type=number] {width:48px;padding-inline:4px;appearance:textfield;}
    .badge-height-color input[type=number]::-webkit-inner-spin-button,
    .badge-height-color input[type=number]::-webkit-outer-spin-button {appearance:none;margin:0;}
    .badge-height-color select {width:85px;}
    .badge-height-color label {display:inline-flex;align-items:center;gap:4px;white-space:nowrap;}
    @container (max-width:400px) {
        .badge-height-cards {margin-left:0;grid-template-columns:minmax(0,1fr);gap:6px;}
        .badge-feature-content .badge-height-cards {padding:4px!important;}
        .badge-height-color {flex-wrap:wrap;gap:4px;}
        .badge-height-color-list .height-hex {min-width:8ch;}
        .badge-height-alpha {order:1;flex-basis:100%;}
        .badge-height-alpha-track {flex:1;min-width:0;}
    }
    .badge-height-board :focus-visible {outline:2px solid #74baff;outline-offset:2px;}
    .badge-build-mask-preview + span {margin-left:0!important;flex:none;}
    .badge-build-mask-preview[aria-pressed="true"],.badge-local-options .badge-build-mask-preview[aria-pressed="true"],.badge-selection-tools .badge-build-mask-preview[aria-pressed="true"]{background:#254a43;border-color:#39c8b1;color:#dcfff5;box-shadow:inset 0 0 0 1px #39c8b1;}
    .badge-build-mask-preview:hover:not([aria-pressed="true"]) {background:#096bac;}
    .badge-build-mask-preview:disabled {opacity:.45;cursor:default;}
    .badge-build-mask-preview:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel {height:auto!important;min-height:0!important;max-height:none!important;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel [data-color-group-id] {height:46px!important;min-height:46px!important;grid-template-rows:1fr!important;grid-template-columns:122px 90px minmax(0,1fr) auto!important;align-items:center;gap:8px!important;padding:8px!important;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel [data-color-group-id] > div {display:contents!important;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel [data-color-group-id] > div > span {display:none!important;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel [data-color-group-id] > div:nth-child(2) > label {display:flex!important;grid-column:4;align-items:center;gap:8px!important;padding:0!important;border:0!important;background:transparent!important;white-space:nowrap;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel [data-color-group-id] > div:nth-child(2) > label > span {display:inline!important;order:-1;font-size:12px;color:#c5c9cf;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel input[type="checkbox"] {appearance:none!important;-webkit-appearance:none!important;position:relative;grid-column:4;width:34px!important;height:20px!important;margin:0!important;border:1px solid #7f8993;border-radius:999px;background:#454e57;cursor:pointer;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel input[type="checkbox"]::after {content:'';position:absolute;width:14px;height:14px;left:2px;top:2px;border-radius:50%;background:#e5e9ed;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel input[type="checkbox"]:checked {background:#25a990;border-color:#39c8b1;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel input[type="checkbox"]:checked::after {left:16px;background:white;}
    [data-badge-build="1"] .daelab-multi-color-mask-v1-panel input[type="checkbox"]:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    [data-badge-build="1"] .daelab-badge-material-region-v1-panel {height:auto!important;min-height:0!important;max-height:none!important;container-type:inline-size;}
    [data-badge-material-compact] {height:auto!important;min-height:46px!important;max-height:none!important;display:block!important;padding:8px!important;}
    .badge-material-compact-line {display:grid;grid-template-columns:36px 108px 74px 110px minmax(150px,1fr) 26px;gap:8px;align-items:center;}
    .badge-material-compact-target {display:flex;gap:5px;align-items:center;min-width:0;}
    .badge-material-compact-target > span {display:none;}
    .badge-material-compact-target > button {display:flex!important;align-items:center;gap:6px;min-width:0;width:100%;height:30px;}
    .badge-material-compact-target > button img {width:22px!important;height:22px!important;flex:none;}
    .badge-material-compact-target > button span:first-of-type {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
    .badge-material-compact-strength {display:flex;align-items:center;gap:4px;font-size:12px;color:#aeb4bc;}
    .badge-material-compact-strength input {width:100%!important;min-width:50px!important;flex:1;accent-color:#62a7d7;cursor:pointer;}
    .badge-material-compact-strength > span {flex:none;}
    [data-badge-build="1"] .daelab-badge-material-region-v1-panel > div:first-child > button:nth-of-type(3),
    [data-badge-build="1"] .daelab-badge-material-region-v1-panel > div:first-child > [data-role="config-status"],
    [data-badge-build="1"] .daelab-badge-material-region-v1-panel > div:first-child > [data-role="config-status"] + span {display:none!important;}
    .badge-material-compact-more {height:28px;background:#292c31;color:#ddd;border:1px solid #45484e;border-radius:5px;cursor:pointer;}
    .badge-material-compact-extra {padding:10px 0 2px;color:#aeb4bc;font-size:12px;}
    .badge-material-compact-extra[hidden] {display:none;}
    .badge-material-compact-extra select {max-width:150px;}
    @container (max-width:570px) {.badge-material-compact-line {grid-template-columns:32px 108px 74px minmax(95px,1fr);gap:6px;}.badge-material-compact-strength {grid-column:2 / 4;}.badge-material-compact-more {grid-column:4;justify-self:end;width:26px;}}
    @container (max-width:360px) {
      [data-badge-version="88"][data-badge-local] .badge-material-compact-line {grid-template-columns:32px minmax(0,1fr) 74px;}
      [data-badge-version="88"][data-badge-local] .badge-material-compact-target {grid-column:1 / 4;}
      [data-badge-version="88"][data-badge-local] .badge-material-compact-strength {grid-column:1 / 3;}
      [data-badge-version="88"][data-badge-local] .badge-material-compact-more {grid-column:3;}
    }
    .badge-material-strip {display:flex;align-items:center;gap:6px;min-width:0;padding:10px 0;}
    .badge-material-strip-rail {display:flex;gap:8px;overflow-x:auto;min-width:0;flex:1;padding:4px;}
    .badge-material-strip button {color:#e4eaee;background:#2b3239;border:1px solid #57626d;border-radius:8px;cursor:pointer;}
    .badge-material-strip > button {flex:none;width:28px;height:40px;font-size:22px;}
    .badge-material-strip .badge-material-strip-card {position:relative;flex:0 0 96px;padding:6px;display:flex;flex-direction:column;gap:6px;align-items:center;font-size:12px;}
    .badge-material-strip-card img {width:82px;height:82px;object-fit:cover;border-radius:6px;}
    .badge-material-strip-card[aria-selected="true"] {border-color:#39cb86;background:#254a3c;box-shadow:inset 0 0 0 2px #39cb86;}
    .badge-material-strip-check {position:absolute;right:4px;top:4px;background:#39cb86;color:#082719;border-radius:4px;padding:0 4px;}
    .badge-material-strip button:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    .badge-build-image {height:clamp(100px,27vh,300px);display:flex;align-items:center;justify-content:center;background:repeating-conic-gradient(#282d32 0% 25%,#343b42 0% 50%) 50% / 18px 18px;border:1px dashed #65747f;border-radius:8px;overflow:hidden;}
    .badge-build-image canvas {width:100%;height:100%;object-fit:contain;}
    .badge-build-image[data-cnl-preview-sized] {height:var(--cnl-preview-height);}
    .badge-build-image [hidden],.badge-build-workspace [hidden] {display:none!important;}
    .badge-local-options .badge-exclusive-pair,.badge-color-source .badge-exclusive-pair,.badge-build-workspace .badge-target-source {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;max-width:480px;box-sizing:border-box;gap:3px;padding:4px;border:1px solid #86969f;border-radius:999px;background:#c4cdd2;overflow:visible;}
    .badge-build-workspace .badge-target-source {margin:2px 0 10px;}
    .badge-exclusive-pair[hidden] {display:none!important;}
    .badge-local-options .badge-exclusive-pair > button,.badge-color-source .badge-exclusive-pair > button,.badge-target-source > button {display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;min-height:40px;margin:0;padding:8px 10px;border:0!important;border-radius:999px;background:transparent;color:#35424b;box-shadow:none;font-weight:600;line-height:1.35;}
    .badge-exclusive-pair > button svg {width:19px;height:19px;flex:none;pointer-events:none;}
    .badge-exclusive-pair > button span {min-width:0;overflow-wrap:anywhere;}
    .badge-local-options .badge-exclusive-pair > button[aria-pressed="true"],.badge-color-source .badge-exclusive-pair > button[aria-checked="true"],.badge-target-source > button[aria-checked="true"] {background:#35434c;color:#f1f6f8;box-shadow:0 1px 3px #1115;}
    .badge-exclusive-pair > button:not(:disabled):hover {filter:brightness(1.08);}
    .badge-exclusive-pair > button:focus-visible {outline:2px solid #65baff;outline-offset:2px;}
    :is(.badge-build-workspace,.badge-feature-list) .badge-build-capsule {display:flex;align-items:center;gap:0;border:1px solid #59616a;border-radius:999px;background:#282e34;color:#aab2bb;}
    .badge-build-upload-bar .badge-build-capsule > [role="tab"] {background:transparent;border:0;}
    .badge-build-capsule[data-enabled="true"] {border-color:#39c8b1;background:#254a43;color:#dcfff5;}
    .badge-build-capsule > button {position:relative;border:0;border-radius:999px;background:transparent;color:inherit;padding:8px 11px;}
    .badge-build-capsule[data-expanded="true"] > button::after {content:'';position:absolute;bottom:3px;left:30%;right:30%;height:2px;border-radius:2px;background:currentColor;}
    .badge-build-capsule-switch {appearance:none;-webkit-appearance:none;position:relative;flex:none;width:28px;height:16px;margin:0 10px 0 2px;border:1px solid #7f8993;border-radius:999px;background:#454e57;cursor:pointer;}
    .badge-build-capsule-switch::after {content:'';position:absolute;width:10px;height:10px;left:2px;top:2px;border-radius:50%;background:#d7dce1;}
    .badge-build-capsule-switch:checked {background:#25a990;border-color:#39c8b1;}
    .badge-build-capsule-switch:checked::after {left:14px;background:#fff;}
    .badge-build-sections span,.badge-build-workspace [role="status"] {font-size:11px;}
    .badge-build-gallery {width:min(850px,calc(100vw - 32px));max-height:85vh;box-sizing:border-box;padding:16px;border:1px solid #52606b;border-radius:12px;background:#1b2024;color:#e4eaee;overflow:auto;}
    .badge-build-gallery::backdrop {background:#0009;}
    .badge-build-gallery > .badge-build-bar {justify-content:space-between;}
    .badge-build-gallery > input {width:100%;box-sizing:border-box;margin:8px 0;padding:9px;background:#2d343a;color:#e4eaee;border:1px solid #52606b;border-radius:6px;}
    .badge-build-gallery-grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:10px;}
    .badge-build-gallery-grid .badge-build-image-card {display:flex;flex-direction:column;align-items:stretch;gap:6px;max-width:none;min-width:0;padding:8px;text-align:left;}
    .badge-build-image-card img {width:100%;height:130px;object-fit:contain;background:repeating-conic-gradient(#282d32 0% 25%,#343b42 0% 50%) 50% / 16px 16px;border-radius:4px;}
    .badge-build-image-card span {overflow-wrap:anywhere;font-size:12px;}
    .badge-build-image-card[aria-pressed="true"] {border-color:#39c8b1;background:#254a43;}
    .badge-result-picker {flex:none;min-width:0;width:100%;box-sizing:border-box;}
    .badge-result-picker[hidden] {display:none;}
    .badge-result-picker p {margin:4px 0 8px;}
    .badge-result-grid {display:flex;gap:6px;overflow-x:auto;padding-bottom:3px;}
    .badge-result-grid .badge-build-image-card {flex:0 0 64px;width:64px;box-sizing:border-box;padding:4px;border:1px solid #52606b;border-radius:6px;}
    .badge-result-grid .badge-build-image-card[aria-pressed="true"] {border:2px solid #39c8b1;}
    .badge-result-grid img {height:48px;object-fit:contain;}
    .badge-result-grid .badge-build-image-card span {font-size:11px;white-space:nowrap;}
    .badge-result-grid button:focus-visible {outline:2px solid #80bfff;outline-offset:2px;}
    .badge-result-picker button:disabled {opacity:.6;cursor:wait;}
    [data-badge-build-list] {flex:0 0 auto!important;min-height:0!important;overflow:visible!important;}
    `;
    style.textContent += `
    [data-badge-generation-in-view]:not([data-badge-color-picking]) > .badge-build-workspace {position:relative;top:auto;}
    [data-badge-refined-ui][data-badge-generation-in-view]:not([data-badge-color-picking]) {--badge-reference-height:0px!important;}
    [data-badge-refined-ui] {overflow-anchor:none;scroll-padding-top:calc(var(--badge-tabs-height,48px) + var(--badge-feature-heading-height,0px) + var(--badge-reference-height,0px) + 12px);scroll-padding-bottom:24px;}
    [data-badge-refined-ui] > .badge-build-workspace {box-sizing:border-box;margin:16px 8px 0;padding:12px;border:1px solid #46535d;border-bottom:0;border-radius:12px 12px 0 0;background:#20282e;}
    [data-badge-refined-ui][data-badge-local] > .badge-build-workspace,
    [data-badge-refined-ui] > .badge-build-workspace[data-reference-open="false"] {border-bottom:1px solid #46535d;border-radius:12px;}
    [data-refined-reference] > .badge-local-block-heading {display:flex;align-items:center;justify-content:space-between;width:100%;max-width:none;border:0;background:transparent;padding:0 0 10px;font-size:14px;font-weight:600;text-align:left;}
    [data-refined-reference][data-reference-open="false"] > :not(.badge-local-block-heading) {display:none!important;}
    [data-refined-reference][data-reference-open="false"] > .badge-local-block-heading {padding-bottom:0;}
    [data-badge-build-split] > :is(.badge-base-original,.badge-feature-list) {
        flex:none;min-width:0;margin:12px 8px 0;padding:var(--cnl-app-section-padding);border:1px solid var(--badge-border);
        border-radius:12px;background:var(--badge-surface);color:var(--badge-text);
    }
    [data-badge-build-split] > .cnl-generation-panel {margin-top:12px;}
    [data-badge-build-split] {display:flex;flex-direction:column;reading-flow:flex-visual;}
    [data-badge-build-split] > * {flex-shrink:0;}
    [data-badge-build-split] > [data-daelab-app-layout-owned="tabs"] {order:-4;}
    [data-badge-build-split] > .badge-base-original {order:-3;}
    [data-badge-build-split] > .badge-feature-list {order:-2;}
    [data-badge-build-split] > .badge-feature-list[data-background-open] {
        padding-bottom:0;border-bottom:0;border-radius:12px 12px 0 0;
    }
    [data-badge-build-split][data-badge-color-picking] > .badge-feature-list[data-background-open] {
        position:sticky;top:var(--badge-tabs-height,48px);z-index:12;
    }
    [data-badge-build-split]:not([data-badge-color-picking]):has(> .badge-feature-list[data-background-open]) {
        scroll-padding-top:calc(var(--badge-tabs-height,48px) + 12px);
    }
    /* The App Mode host owns this widget and may remount its content on resize. */
    [data-badge-build-split] > [data-badge-build-list] {
        order:-1;margin:0 8px;padding:0 var(--cnl-app-section-padding) var(--cnl-app-section-padding);
        border:1px solid var(--badge-border);border-top:0;border-radius:0 0 12px 12px;
        background:var(--badge-surface);container-type:inline-size;
    }
    [data-badge-build-split] > [data-badge-build-list] > :has(> [data-testid="builder-widget-label"]) {padding-inline:0;}
    [data-badge-build-split] > [data-badge-build-list] .lg-node-widgets {padding-inline:0;padding-block-end:0;}
    [data-badge-build-split] > [data-badge-build-list] .lg-node-widget .col-span-2:has(.daelab-multi-color-mask-v1-panel) {
        grid-column:1 / -1;
    }
    [data-badge-build-split] > [data-badge-build-list] .daelab-multi-color-mask-v1-panel {overflow:visible!important;}
    [data-badge-build-split] > [data-badge-build-list] .daelab-multi-color-mask-v1-panel > :first-child {
        flex-wrap:wrap;height:auto!important;
    }
    [data-badge-build-split] > [data-badge-build-list] .daelab-multi-color-mask-v1-panel [data-color-group-id] {
        height:auto!important;grid-template-columns:minmax(0,122px) minmax(0,90px) 1fr auto!important;
    }
    @container (max-width:400px) {
        [data-badge-build-split] > [data-badge-build-list] .daelab-multi-color-mask-v1-panel [data-color-group-id] {
            grid-template-columns:minmax(0,1fr) minmax(0,90px)!important;grid-template-rows:auto auto!important;
        }
        [data-badge-build-split] > [data-badge-build-list] .daelab-multi-color-mask-v1-panel [data-color-group-id] > div:nth-child(2) > label {
            grid-column:1/-1;justify-self:end;
        }
    }
    [data-badge-build-split] :is(.badge-base-original,.badge-feature-list)[hidden],
    .badge-base-original [hidden],.badge-feature-list [hidden] {display:none!important;}
    .badge-base-reference-heading {
        display:flex;align-items:center;justify-content:space-between;width:100%;border:0;padding:0;
        background:transparent;color:var(--badge-text);text-align:left;cursor:pointer;
    }
    .badge-feature-list > h3 {
        margin:0;font:600 var(--cnl-app-title-size)/1.5 var(--cnl-app-font)!important;
    }
    .badge-base-reference-heading::after {
        content:'';flex:0 0 9px;height:9px;margin-inline:3px;border-right:2px solid currentColor;
        border-bottom:2px solid currentColor;transform:rotate(-45deg);
    }
    .badge-base-reference-heading[aria-expanded="true"]::after {transform:translateY(-2px) rotate(45deg);}
    .badge-base-reference-actions {margin-block:8px;}
    .badge-base-reference-frame {
        display:grid;place-items:center;min-height:64px;border:1px dashed var(--badge-border);
        border-radius:8px;background:repeating-conic-gradient(#282d32 0% 25%,#343b42 0% 50%) 50% / 18px 18px;
    }
    .badge-base-reference-frame img {display:block;max-width:100%;max-height:min(24vh,220px);object-fit:contain;}
    .badge-base-reference-frame span {padding:12px;}
    .badge-base-reference-status:not(:empty) {margin-top:8px;color:var(--badge-muted);overflow-wrap:anywhere;}
    .badge-feature-list {display:flex;flex-direction:column;gap:8px;}
    .badge-feature-list > .badge-build-sections {margin:0;}
    .badge-feature-list:not([data-background-open]) > .badge-build-sections[data-expanded] {
        position:sticky;top:var(--badge-tabs-height,48px);z-index:12;background:var(--badge-surface);
    }
    [data-badge-build-split] .badge-feature-list .badge-build-capsule > button {padding-inline:5px;}
    [data-badge-build-split] .badge-feature-list .badge-build-capsule > button::after {margin-inline-start:4px;}
    [data-badge-build-split] .badge-feature-list .badge-build-capsule-switch {
        width:28px;flex-basis:28px;margin-inline-end:4px;
    }
    [data-badge-build-split] .badge-feature-list .badge-build-capsule-switch:checked::after {left:12px;}
    .badge-feature-list .badge-build-capsule > button:disabled {opacity:.55;cursor:default;}
    .badge-base-original :focus-visible,.badge-feature-list :focus-visible {outline:2px solid var(--badge-focus);outline-offset:2px;}
    .badge-feature-content {min-width:0;}
    .badge-feature-content > .badge-build-workspace {
        position:sticky;top:calc(var(--badge-tabs-height,48px) + var(--badge-feature-heading-height,0px));
        z-index:11;padding:8px 0;background:var(--badge-surface);
    }
    .badge-feature-list[data-background-open] .badge-feature-content > .badge-build-workspace {position:static;}
    .badge-feature-content .badge-reference-resize {margin-inline:0;}
    .badge-feature-content > .badge-height-board {padding:0;}
    .badge-feature-content .badge-build-bar > [role="status"]:empty {display:none;}
    [data-badge-refined-ui] .badge-local-block-start {margin-top:16px;}
    [data-badge-refined-ui] .badge-height-add-tier {display:block;width:100%;padding:10px;margin-top:12px;border:1px dashed #657985;border-radius:8px;background:#26343c;color:#e4eaee;cursor:pointer;}
    [data-badge-refined-ui] .badge-height-add-tier:disabled {opacity:.4;cursor:default;}
    [data-badge-refined-ui] > .badge-local-model-control {flex:none;margin:16px 8px 0;padding:0;border:0;background:transparent;color:#e4eaee;}
    [data-badge-refined-ui] > .badge-local-model-control > strong[hidden] {display:none;}
    `;
    document.head.append(style);
    setInterval(() => {
        const graph = getRootGraphSafely(app), root = document.querySelector('[data-testid="linear-widgets"]');
        const tabId = root?.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tabId;
        const epoch = graph && generationLoadIdentity(graph);
        const eligible = isBadgePrototype(graph) && ['build', 'local'].includes(tabId) &&
            !(tabId === 'local' && graph.extra?.daelabImageEditingV1?.version === 1);
        if (!eligible || active && (active.tabId !== tabId || active.graph !== graph || active.workflowId !== graph.id || active.epoch !== epoch || active.root !== root || !active.element.isConnected)) { active?.dispose(); active = null; }
        if (eligible) {
            if (!active) {
                active = mount(graph, root, tabId);
                active.epoch = epoch;
            }
            active.update();
        }
    }, 250);
} });
}
