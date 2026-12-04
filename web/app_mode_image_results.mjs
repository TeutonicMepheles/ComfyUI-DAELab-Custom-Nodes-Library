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
        { stage: 'build', title: '效果图', images: mergeResultImages(marker.buildResults,
            badge ? graph.extra.daelabBadgePrototypeV1?.localTargets?.results : nativeImages(graph.getNodeById(1067))) },
        { stage: 'local', title: '局部修改图', images: mergeResultImages(history('local'), marker.badgeLocalResults) },
        { stage: 'cutout', title: '抠图结果', images: mergeResultImages(history('cutout')) },
        { stage: 'camera', title: '转视角结果', images: mergeResultImages(marker.cameraResults,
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
    const empty = element('p', panel, 'cnl-app-result-empty', '暂无生成结果');
    const previewArea = element('div', panel, 'cnl-app-result-preview');
    const frame = element('div', previewArea, 'cnl-app-result-frame');
    const footer = element('div', panel, 'cnl-app-result-footer');
    const details = element('div', footer, 'cnl-app-result-details');
    const caption = element('span', details, 'cnl-app-result-caption');
    const use = element('button', details, 'cnl-app-result-use', '用作底图');
    use.type = 'button';
    use.hidden = true;
    const library = element('div', footer, 'cnl-app-result-library');

    const menu = element('div', panel, 'cnl-app-result-menu');
    menu.popover = 'auto';
    const deleteSelection = element('button', menu);
    deleteSelection.type = 'button';
    const releaseMenu = bindCreativeButton(deleteSelection);
    const notifications = element('div', panel, 'cnl-app-result-notifications');
    const closeNotifications = new Set();
    const marked = new Set();
    let anchor, contextTile, currentGroups, currentStage;

    let records = [], selected, orderSignature, pickedKey, onUse;
    let resize, resizeStage;
    let releases = [];
    const recordKey = (stage, image) => stage + ':' + imageKey(image);
    function pick(key, event = {}) {
        const toggle = event.ctrlKey || event.metaKey;
        const start = records.findIndex(record => record.key === anchor);
        if (!toggle) marked.clear();
        if (event.shiftKey && start >= 0) {
            const end = records.findIndex(record => record.key === key);
            for (const record of records.slice(Math.min(start, end), Math.max(start, end) + 1)) {
                marked.add(record.key);
            }
        } else {
            if (toggle && marked.has(key)) marked.delete(key);
            else marked.add(key);
            anchor = key;
        }
        pickedKey = key;
        showSelection();
    }

    function focusCurrent() {
        (library.querySelector('[data-current]') || empty).focus({ preventScroll: true });
    }

    function notifyRemoved(keys) {
        const toast = element('div', notifications, 'cnl-app-result-toast');
        const message = element('span', toast);
        message.setAttribute('role', 'status');
        const undo = element('button', toast, '', '撤销');
        undo.type = 'button';
        const release = bindCreativeButton(undo);
        let timer;
        function close() {
            clearTimeout(timer);
            release();
            toast.remove();
            closeNotifications.delete(close);
        }
        function expire() {
            if (toast.matches(':hover, :focus-within')) timer = setTimeout(expire, 1000);
            else close();
        }
        closeNotifications.add(close);
        timer = setTimeout(expire, 8000);
        message.textContent = `已从结果列表删除 ${keys.length} 张图片`;
        undo.onclick = () => {
            close();
            if (!live()) return;
            const marker = graph.extra[REGION_KEY];
            const restored = new Set(keys);
            marker.removedResultKeys = (marker.removedResultKeys ?? []).filter(key => !restored.has(key));
            captureHistory();
            view.update(currentGroups, currentStage, onUse);
            focusCurrent();
        };
    }

    function remove(keys) {
        if (!live() || !keys.length) return;
        const marker = graph.extra[REGION_KEY];
        const previous = Array.isArray(marker.removedResultKeys) ? marker.removedResultKeys : [];
        const alreadyRemoved = new Set(previous);
        keys = keys.filter(key => !alreadyRemoved.has(key));
        if (!keys.length) return;
        marker.removedResultKeys = [...previous, ...keys];
        for (const key of keys) marked.delete(key);
        menu.hidePopover();
        captureHistory();
        view.update(currentGroups, currentStage, onUse);
        notifyRemoved(keys);
        focusCurrent();
    }

    empty.tabIndex = -1;
    menu.onkeydown = event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        menu.hidePopover();
        contextTile?.focus({ preventScroll: true });
    };
    deleteSelection.onclick = () => remove([...marked]);
    library.oncontextmenu = event => {
        const item = event.target.closest('[data-result-item]');
        if (!item && !marked.size) return;
        event.preventDefault();
        event.stopPropagation();
        if (item && !marked.has(item.dataset.resultItem)) pick(item.dataset.resultItem);
        contextTile = item?.querySelector('button[data-result-key]') || library.querySelector('[data-current]');
        deleteSelection.textContent = '删除选中结果（' + marked.size + '）';
        if (!menu.matches(':popover-open')) menu.showPopover();
        const bounds = menu.getBoundingClientRect();
        menu.style.left = Math.max(0, Math.min(event.clientX, innerWidth - bounds.width)) + 'px';
        menu.style.top = Math.max(0, Math.min(event.clientY, innerHeight - bounds.height)) + 'px';
        deleteSelection.focus({ preventScroll: true });
    };

    const displayImage = (parent, image) => {
        const img = element('img', parent);
        img.src = imageURL(buildImageViewPath(image));
        img.alt = image.filename;
        img.title = '拖到工作流的图片输入';
        img.draggable = true;
        img.ondragstart = event => writeResultDrag(event, image, imageURL);
        img.addEventListener('error', () => { img.draggable = false; }, { once: true });
        return img;
    };
    use.onclick = () => {
        if (live() && selected && onUse) onUse(selected.image);
    };
    const releaseUse = bindCreativeButton(use);
    library.addEventListener('wheel', event => {
        if (event.ctrlKey || event.metaKey || event.deltaX || !event.deltaY) return;
        const strip = event.target.closest('.cnl-app-result-strip');
        if (!strip || strip.scrollWidth <= strip.clientWidth) return;
        const previousLeft = strip.scrollLeft;
        strip.scrollLeft += event.deltaY;
        if (strip.scrollLeft !== previousLeft) event.preventDefault();
    }, { passive: false });
    library.onkeydown = event => {
        const horizontal = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
        const vertical = { ArrowUp: 'previousElementSibling', ArrowDown: 'nextElementSibling' }[event.key];
        const tile = event.target;
        if ((!horizontal && !vertical) || !tile.matches('button[data-result-key]')) return;
        event.preventDefault();
        event.stopPropagation();
        const strip = tile.parentElement.parentElement;
        const column = Array.from(strip.children).indexOf(tile.parentElement);
        const nextStrip = vertical ? strip.parentElement[vertical]?.querySelector('.cnl-app-result-strip') : strip;
        if (!nextStrip) return;
        const next = nextStrip.children[vertical ? Math.min(column, nextStrip.children.length - 1) : column + horizontal];
        const button = next?.querySelector('button[data-result-key]');
        if (!button) return;
        button.focus();
        pick(button.dataset.resultKey, event);
    };

    function showSelection() {
        selected = records.find(record => record.key === pickedKey);
        empty.hidden = Boolean(selected);
        previewArea.hidden = !selected;
        footer.hidden = !selected;
        use.hidden = !selected || !onUse;
        for (const tile of library.querySelectorAll('button[data-result-key]')) {
            tile.setAttribute('aria-pressed', String(marked.has(tile.dataset.resultKey)));
            tile.toggleAttribute('data-current', tile.dataset.resultKey === pickedKey);
        }
        if (!selected) {
            delete frame.dataset.resultKey;
            resize?.dispose();
            resizeStage = undefined;
            frame.replaceChildren();
            return;
        }
        if (frame.dataset.resultKey === selected.key) return;
        library.querySelector('button[data-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        frame.dataset.resultKey = selected.key;
        frame.replaceChildren();
        const { image, title } = selected;
        const label = `${title} · ${image.filename}`;
        caption.textContent = label;
        caption.title = label;
        const img = displayImage(frame, image);
        img.addEventListener('load', () => {
            if (img.parentElement !== frame) return;
            img.style.setProperty('--cnl-result-aspect', img.naturalWidth / img.naturalHeight);
            caption.textContent = `${img.naturalWidth} × ${img.naturalHeight} | ${label}`;
        }, { once: true });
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

    const view = {
        update(groups, activeStage, apply) {
            currentGroups = groups;
            currentStage = activeStage;
            const removedKeys = graph.extra[REGION_KEY].removedResultKeys;
            const removed = new Set(Array.isArray(removedKeys) ? removedKeys : []);
            groups = groups.map(group => ({ ...group, images: group.images.filter(image =>
                !removed.has(recordKey(group.stage, image))) })).filter(group => group.images.length);
            const useChanged = apply !== onUse;
            onUse = apply;
            const signature = JSON.stringify(groups);
            const imagesChanged = signature !== orderSignature;
            if (imagesChanged) {
                const existed = new Set(records.map(record => record.key));
                records = groups.flatMap(({ stage, title, images }) => images.map(image =>
                    ({ stage, title, image, key: recordKey(stage, image) })));
                const remaining = new Set(records.map(record => record.key));
                for (const key of marked) if (!remaining.has(key)) marked.delete(key);
                const latest = orderSignature && records.find(record => !existed.has(record.key));
                if (latest || !records.some(record => record.key === pickedKey)) {
                    pickedKey = (latest || records.find(record => record.stage === activeStage) || records[0])?.key;
                    if (!marked.size && pickedKey) {
                        marked.add(pickedKey);
                        anchor = pickedKey;
                    }
                }
                orderSignature = signature;
                releases.forEach(release => release());
                releases = [];
                const offsets = new Map(Array.from(library.children, group =>
                    [group.dataset.stage, group.querySelector('.cnl-app-result-strip').scrollLeft]));
                library.replaceChildren();
                for (const { stage, title, images } of groups) {
                    const group = element('div', library, 'cnl-app-result-group');
                    group.dataset.stage = stage;
                    group.setAttribute('role', 'group');
                    group.setAttribute('aria-label', title);
                    const label = element('span', group, 'cnl-app-result-group-label', title);
                    label.setAttribute('aria-hidden', 'true');
                    const strip = element('div', group, 'cnl-app-result-strip');
                    for (const image of images) {
                        const key = recordKey(stage, image);
                        const item = element('div', strip, 'cnl-app-result-item');
                        item.dataset.resultItem = key;
                        const tile = element('button', item);
                        tile.type = 'button';
                        tile.dataset.resultKey = key;
                        tile.setAttribute('aria-label', '查看 ' + image.filename);
                        const thumbnail = displayImage(tile, image);
                        thumbnail.loading = 'lazy';
                        tile.onclick = event => pick(key, event);
                        const removeTile = element('button', item, 'cnl-app-result-delete');
                        removeTile.type = 'button';
                        removeTile.title = '删除此结果';
                        removeTile.setAttribute('aria-label', '删除 ' + image.filename);
                        removeTile.onclick = () => remove([key]);
                        releases.push(bindCreativeButton(tile), bindCreativeButton(removeTile));
                    }
                    strip.scrollLeft = offsets.get(stage) ?? 0;
                }
            }
            if (imagesChanged || useChanged) showSelection();
        },
        dispose() {
            resize?.dispose();
            releases.forEach(release => release());
            releaseUse();
            releaseMenu();
            closeNotifications.forEach(close => close());
            host.removeAttribute('data-cnl-app-results');
            panel.remove();
        },
    };
    return view;
}
