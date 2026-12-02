import { buildImageViewPath } from './app_mode_load_image_preview_model.mjs';
import { sourceRef, imageKey, mergeResultImages, REGION_KEY } from './image_editing_model.mjs?v=20261202-app-results';
import { attachPreviewResize, previewHeightSetting } from './preview_resize.mjs';
import { bindCreativeButton } from './vendor/generation-ui-shared/creative_button.mjs';

function nativeImages(node) {
    const images = node?.imgs;
    if (!Array.isArray(images)) return [];
    return images.map(image => {
        if (!image?.src) return null;
        const url = new URL(image.src, location.href);
        if (url.origin !== location.origin || !url.pathname.endsWith('/view')) return null;
        return sourceRef(Object.fromEntries(url.searchParams));
    });
}

export function appResultGroups(graph, cameraNodeId) {
    const marker = graph.extra[REGION_KEY];
    const badge = marker.kind === 'badge';
    const history = stage => {
        const records = marker.workspaces?.[stage]?.history;
        return Array.isArray(records) ? records.map(record => record?.image) : [];
    };
    const groups = [
        { stage: 'build', title: '效果图生成', images: mergeResultImages(marker.buildResults,
            badge ? graph.extra.daelabBadgePrototypeV1?.localTargets?.results : nativeImages(graph.getNodeById(1067))) },
        { stage: 'local', title: '局部修改', images: mergeResultImages(history('local'), marker.badgeLocalResults) },
        { stage: 'cutout', title: '元素抠图', images: mergeResultImages(history('cutout')) },
        { stage: 'camera', title: '转视角', images: mergeResultImages(marker.cameraResults,
            cameraNodeId ? nativeImages(graph.getNodeById(cameraNodeId)) : []) },
        { stage: 'studio', title: '徽章工作室', images: mergeResultImages(marker.studioResults) },
    ];
    if (badge) {
        const known = new Set(groups.flatMap(group => group.images.map(imageKey)));
        groups.push({ stage: 'other', title: '其他结果', images: mergeResultImages(nativeImages(graph.getNodeById(113)))
            .filter(image => !known.has(imageKey(image))) });
    }
    return groups.filter(group => group.images.length);
}

export function writeResultDrag(event, image, imageURL) {
    if (!event.dataTransfer) return;
    const url = new URL(imageURL(buildImageViewPath(image)), location.href).href;
    event.dataTransfer.setData('text/uri-list', url);
    event.dataTransfer.setData('text/plain', url);
    event.dataTransfer.effectAllowed = 'copy';
}

function element(tag, parent, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
}

export function createAppResultView(host, graph, imageURL, live, captureHistory) {
    const panel = element('section', host, 'cnl-app-results');
    panel.setAttribute('aria-label', '生成结果');
    host.setAttribute('data-cnl-app-results', '');
    element('h2', panel, '', '生成结果');
    const empty = element('p', panel, 'cnl-edit-hint', '生成的图片会显示在这里。');
    const previewArea = element('div', panel, 'cnl-app-result-preview');
    const frame = element('div', previewArea, 'cnl-app-result-frame');
    const use = element('button', panel, 'cnl-app-result-use', '用作底图');
    use.type = 'button';
    use.hidden = true;
    const library = element('div', panel, 'cnl-app-result-library');

    let records = [], selected, orderSignature, pickedKey, onUse;
    let resize, resizeStage;
    let releases = [];
    const recordKey = (stage, image) => stage + ':' + imageKey(image);
    const displayImage = (parent, record) => {
        const img = element('img', parent);
        img.src = imageURL(buildImageViewPath(record.image));
        img.alt = record.image.filename;
        img.title = '拖到工作流的图片输入';
        img.draggable = true;
        img.ondragstart = event => writeResultDrag(event, record.image, imageURL);
        img.addEventListener('error', () => { img.draggable = false; }, { once: true });
        return img;
    };
    use.onclick = () => {
        if (live() && selected && onUse) onUse(selected.image);
    };
    const releaseUse = bindCreativeButton(use);

    function showSelection() {
        selected = records.find(record => record.key === pickedKey);
        empty.hidden = Boolean(selected);
        previewArea.hidden = !selected;
        use.hidden = !selected || !onUse;
        for (const tile of library.querySelectorAll('button[data-result-key]')) {
            tile.setAttribute('aria-pressed', String(tile.dataset.resultKey === pickedKey));
        }
        if (!selected || frame.dataset.resultKey === selected.key) return;
        frame.dataset.resultKey = selected.key;
        frame.replaceChildren();
        const img = displayImage(frame, selected);
        use.disabled = false;
        if (selected.stage !== resizeStage) {
            resize?.dispose();
            resizeStage = selected.stage;
            const heightKey = resizeStage === 'camera' ? 'exhibition.camera.result.0' : resizeStage + '.result';
            resize = attachPreviewResize(frame, {
                label: '调整结果预览高度', setting: previewHeightSetting(graph, heightKey, captureHistory), live,
            });
        }
        resize.update();
        img.addEventListener('error', () => {
            if (img.parentElement !== frame) return;
            use.disabled = true;
            frame.replaceChildren();
            element('p', frame, 'cnl-edit-hint', '无法载入这张结果图。');
        }, { once: true });
    }

    return {
        update(groups, activeStage, apply) {
            const useChanged = apply !== onUse;
            onUse = apply;
            const signature = JSON.stringify(groups);
            const imagesChanged = signature !== orderSignature;
            if (imagesChanged) {
                const existed = new Set(records.map(record => record.key));
                records = groups.flatMap(group => group.images.map(image =>
                    ({ stage: group.stage, image, key: recordKey(group.stage, image) })));
                const latest = orderSignature && records.find(record => !existed.has(record.key));
                if (latest || !records.some(record => record.key === pickedKey)) {
                    pickedKey = (latest || records.find(record => record.stage === activeStage) || records[0])?.key;
                }
                orderSignature = signature;
                releases.forEach(release => release());
                releases = [];
                library.replaceChildren();
                for (const { stage, title, images } of groups) {
                    const group = element('section', library);
                    element('h3', group, '', title);
                    const grid = element('div', group, 'cnl-app-result-grid');
                    for (const image of images) {
                        const key = recordKey(stage, image);
                        const tile = element('button', grid);
                        tile.type = 'button';
                        tile.dataset.resultKey = key;
                        tile.setAttribute('aria-label', '查看 ' + image.filename);
                        displayImage(tile, { image });
                        tile.onclick = () => { pickedKey = key; showSelection(); };
                        releases.push(bindCreativeButton(tile));
                    }
                }
            }
            if (imagesChanged || useChanged) showSelection();
        },
        dispose() {
            resize?.dispose();
            releases.forEach(release => release());
            releaseUse();
            host.removeAttribute('data-cnl-app-results');
            panel.remove();
        },
    };
}
