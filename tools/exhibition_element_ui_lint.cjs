// UI-LINT-01 through UI-LINT-04: Exercise real App Mode with disposable browser state.
// Requires Playwright and local ComfyUI. COMFY_URL defaults to http://127.0.0.1:8000.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

const base = new URL(process.env.COMFY_URL || 'http://127.0.0.1:8000');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Use a local ComfyUI instance.');
const readWorkflow = (file, name) => JSON.parse(readFileSync(
    file || path.join(__dirname, '..', 'tests', 'fixtures', 'workflows', name), 'utf8').replace(/^\uFEFF/, ''));
const workflow = readWorkflow(process.env.CNL_EXHIBITION_WORKFLOW, 'CNL-展厅设计-分割独立描述版.json');
const badgeWorkflow = readWorkflow(process.env.CNL_BADGE_WORKFLOW, 'CNL-徽章设计-v8.8.json');
const configuredV2Workflow = process.env.CNL_EXHIBITION_V2_WORKFLOW;
const v2WorkflowPath = configuredV2Workflow || path.join(
    __dirname, '..', 'tests', 'fixtures', 'workflows', 'CNL-展厅设计-AppMode-v2.json',
);
// Provide deterministic image bytes without uploading anything or needing local assets.
const imageNames = new Set([
    ...workflow.nodes.filter(node => [674, 735].includes(node.id)),
    ...badgeWorkflow.nodes.filter(node => [1, 2].includes(node.id)),
].map(node => node.widgets_values[0]).filter(Boolean));
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><path fill="#17678b" d="M0 0h320v200H0z"/><circle cx="160" cy="100" r="48" fill="#fff"/></svg>';
const referenceEmptyText = '拖入或从上方选项按钮上传参考图';
const uploadedName = 'ui-lint-reference.png';
imageNames.add(uploadedName);
const uploadReference = scope => scope.locator('input[type="file"]').setInputFiles({
    name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
});
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const visible = (locator) => locator.waitFor({ state: 'visible' });
const hidden = (locator) => locator.waitFor({ state: 'hidden' });
const stage = (page, name) => page.getByRole('tab', { name, exact: true });
const generationSettings = scope => scope.getByRole('button', { name: /^生成配置(?:，|$)/ });
const readyToEdit = scope => visible(scope.getByRole('button', { name: '开始修改', exact: true, disabled: false }));

async function dragPreview(page, handle, delta) {
    await handle.evaluate(element => element.scrollIntoView({ block: 'center' }));
    const bounds = await handle.boundingBox();
    const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + delta, { steps: 8 });
    await page.mouse.up();
}

async function assertHeight(frame, expected) {
    await frame.evaluate((element, expected) => {
        const height = element.getBoundingClientRect().height;
        if (Math.abs(height - expected) > 1) throw new Error(`Expected preview height ${expected}px, got ${height}px.`);
    }, expected);
}

async function checkFullWidthPrimary(panel, label) {
    const action = button(panel, label);
    await visible(action);
    assert.ok(await action.evaluate(control => {
        const container = control.parentElement;
        const card = container.querySelector(':scope > .cnl-edit-card');
        if (!container.matches('.cnl-image-editing') || !card ||
            !control.nextElementSibling?.matches('.cnl-edit-status[role="status"]')) return false;
        const actionBounds = control.getBoundingClientRect();
        const cardBounds = card.getBoundingClientRect();
        return Math.abs(actionBounds.left - cardBounds.left) <= 1 &&
            Math.abs(actionBounds.right - cardBounds.right) <= 1;
    }), `${label} must sit directly in the panel, align with its cards, and retain its status line.`);
}

async function checkLocalGeneration(panel) {
    const config = panel.locator(':scope > .cnl-generation-panel');
    const action = button(config, '开始修改');
    await visible(action);
    await visible(generationSettings(config));
    await visible(config.getByRole('combobox', { name: '模型', exact: true }));
    assert.ok(await action.evaluate(control => {
        const container = control.closest('.cnl-generation-panel');
        const card = container.parentElement.querySelector(':scope > .cnl-edit-card');
        const estimate = control.previousElementSibling;
        const status = container.querySelector(':scope > .cnl-generation-status[role="status"]');
        if (!card || !status || !estimate?.matches('.cnl-generation-price')) return false;
        const descriptions = control.getAttribute('aria-describedby')?.split(/\s+/);
        const bounds = container.getBoundingClientRect();
        const {left, right} = card.getBoundingClientRect();
        const submit = control.getBoundingClientRect(), price = estimate.getBoundingClientRect();
        return descriptions?.includes(status.id) && descriptions.includes(estimate.id)
            && Math.abs(bounds.left - left) <= 1 && Math.abs(bounds.right - right) <= 1
            && container.scrollWidth <= container.clientWidth + 1
            && price.width > 0 && price.left >= left && price.right <= submit.left && submit.right <= right
            && price.top < submit.bottom && price.bottom > submit.top;
    }), 'The local generation panel must align with its cards and keep the price, action and status together.');
}

async function checkCutoutModel(editor, name, description) {
    const methods = editor.getByRole('tablist', { name: '抠图方式' });
    const selected = methods.getByRole('tab', { name, exact: true });
    const details = editor.getByRole('tabpanel', { name, exact: true });
    await visible(details.getByText(description));
    assert.equal(await selected.getAttribute('aria-selected'), 'true');
    assert.equal(await selected.getAttribute('aria-controls'), await details.getAttribute('id'));
    assert.ok(await methods.evaluate(group => {
        const tabs = [...group.querySelectorAll('[role="tab"]')];
        const [first, second] = tabs.map(tab => tab.getBoundingClientRect());
        return group.matches('.cnl-edit-segmented-choices') && group.scrollWidth <= group.clientWidth + 1 &&
            Math.abs(first.width - second.width) <= 1 && Math.abs(first.top - second.top) <= 1 &&
            tabs.every(tab => getComputedStyle(tab).borderInlineStartWidth === '0px');
    }), 'Cutout modes must share one segmented control and fit the sidebar.');
    assert.ok(await details.evaluate(panel => {
        const card = panel.closest('.cnl-edit-card');
        return card.querySelector('[role="tablist"]') && card.nextElementSibling?.querySelector('.cnl-edit-base-preview') &&
            panel.scrollWidth <= panel.clientWidth + 1;
    }), 'Cutout mode and model details must share one card above the upload.');
    const picker = details.getByRole('combobox', { name: '模型文件' });
    if (name === '识别物体抠图') {
        await hidden(picker);
        await visible(details.getByText(/模型文件 · sam3\.safetensors/));
    } else {
        await visible(picker);
        await hidden(details.getByText(/sam3\.safetensors/));
    }
}

async function checkSamMarkActions(editor, mode) {
    const methods = editor.getByRole('tablist', { name: 'SAM3 物体选取' });
    const actions = editor.getByRole('group', { name: '标记操作' });
    const selected = methods.getByRole('tab', { name: mode, exact: true });
    assert.ok(await methods.evaluate(group =>
        group.matches('.cnl-edit-method-choices') && group.scrollWidth <= group.clientWidth + 1 &&
        [...group.querySelectorAll('[role="tab"]')].every(tab => getComputedStyle(tab).borderTopWidth === '0px')),
    'SAM3 selection must use a shared tray with borderless tabs.');
    await visible(actions);
    assert.equal(await selected.getAttribute('aria-selected'), 'true');
    const method = await selected.boundingBox();
    const actionBar = await actions.boundingBox();
    assert.ok(actionBar.y >= method.y + method.height, 'Mark actions must sit below the selection methods.');
    for (const label of ['撤销标记', '清除标记']) {
        assert.ok(await button(actions, label).evaluate((control, height) => {
            const style = getComputedStyle(control);
            return style.borderTopColor === 'rgba(0, 0, 0, 0)' && control.getBoundingClientRect().height < height;
        }, method.height), label + ' must read as a compact secondary action.');
    }
    const hint = editor.getByText('按住 Shift 键添加排除点', { exact: true });
    if (mode === '点选') await visible(hint);
    else await hidden(hint);
    assert.equal(await methods.getByText('按住 Shift 键添加排除点', { exact: true }).count(), 0);
    return actions;
}

async function openAppMode(page, data, localEditor = false, workflowPath = null) {
    if (workflowPath) {
        await openAppMode(page, data, localEditor);
        await page.evaluate(async ({data, workflowPath}) => {
            const app = globalThis.comfyAPI.app.app;
            const store = app.extensionManager.workflow;
            await store.syncWorkflows();
            const workflow = store.getWorkflowByPath(workflowPath);
            if (!workflow?.isPersisted) throw Error('Expected a saved workflow: ' + workflowPath);
            await app.loadGraphData(data, true, true, workflow);
        }, {data, workflowPath});
        await page.waitForFunction(path=>globalThis.comfyAPI.app.app.extensionManager.workflow.activeWorkflow?.path===path,workflowPath);
    } else {
        // rootGraph exists before the host's canvas and first workflow are ready.
        await page.waitForFunction(() => Boolean(globalThis.comfyAPI?.app?.app?.extensionManager?.workflow?.activeWorkflow
            && globalThis.comfyAPI.app.app.rootGraph?.getNodeById), undefined, { timeout: 60000 });
        await page.evaluate(async data => {
            const app = globalThis.comfyAPI.app.app;
            const probe = data.nodes[0].id;
            const previous = app.rootGraph.getNodeById(probe);
            await app.loadGraphData(data, true, true);
            if (previous && app.rootGraph.getNodeById(probe) === previous) {
                throw new Error('The host did not replace the previous graph.');
            }
        }, data);
    }
    // Reopening a serialized workflow in a second tab can give it a fresh graph ID.
    // Verify the workflow contract and the actual restored nodes on both loads.
    const marker = data.extra?.daelabImageEditingV1;
    if (localEditor) assert.ok(marker, 'An editor workflow needs its local node marker.');
    await page.waitForFunction(({nodes, kind, local, id}) => {
        const app = globalThis.comfyAPI.app.app;
        const graph = app.rootGraph;
        const actual = graph.extra?.daelabImageEditingV1;
        return !app.configuringGraph && (kind ? actual?.kind === kind && actual.local === local : graph.id === id)
            && nodes.every(([nodeId, type]) => graph.getNodeById(nodeId)?.type === type);
    }, {nodes: data.nodes.map(({id, type}) => [id, type]), kind: marker?.kind, local: marker?.local, id: data.id});
    if (!(await page.getByTestId('linear-widgets').isVisible())) {
        await toggleAppMode(page);
    }
    const agentIntro = page.getByRole('button', { name: /^(暂时跳过|Skip for now)$/i });
    await agentIntro.waitFor({ state: 'visible', timeout: 1200 }).catch(() => {});
    if (await agentIntro.isVisible()) await agentIntro.click();
    const agent = page.getByText('Comfy Agent', { exact: true }).last().locator('..').locator('..').locator('..');
    const close = agent.getByRole('button', { name: /^(关闭|Close)$/i });
    if (await close.count() === 1 && await close.isVisible()) await close.click();
    const skip = page.getByRole('button', { name: /^(跳过|Skip)$/ });
    const build = stage(page, '效果图生成');
    await Promise.race([visible(skip), visible(build)]);
    await skip.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
    if (await skip.isVisible()) await skip.click();
    await visible(build);
    await page.locator('[role="region"][aria-label^="通知"]').evaluateAll(nodes => {
        for (const node of nodes) node.remove();
    });
    const templates = page.getByRole('dialog').filter({ hasText: /从模板开始|Start from a template/i });
    if (await templates.isVisible()) {
        await page.keyboard.press('Escape');
        await hidden(templates);
    }
}

const toggleAppMode = page => page.evaluate(() =>
    globalThis.comfyAPI.app.app.extensionManager.command.execute('Comfy.ToggleLinear'));

async function resizeSidebar(page, width) {
    const sidebar = page.getByTestId('linear-right-panel');
    const handle = sidebar.locator('..').locator(':scope > [role="separator"][data-orientation="horizontal"]').last();
    await visible(handle);
    const matchesWidth = actual => Math.abs(actual - width) <= 8 ||
        (width === 340 && actual >= 300 && actual < width);
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const [panel, grip] = await Promise.all([sidebar.boundingBox(), handle.boundingBox()]);
        if (matchesWidth(panel.width)) return;
        const x = grip.x + grip.width / 2;
        const y = grip.y + Math.min(100, grip.height / 2);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + panel.width - width, y, { steps: 10 });
        await page.mouse.up();
    }
    const panel = await sidebar.boundingBox();
    assert.ok(matchesWidth(panel.width), `Sidebar width expected ${width}px, got ${panel.width}px.`);
}

async function checkPreview(preview, methods, minWidth, maxWidth) {
    await visible(preview);
    const result = await preview.evaluate(img => {
        const box = img.getBoundingClientRect();
        const frame = img.closest('[data-testid="drop-zone-indicator"]').getBoundingClientRect();
        const insideFrame = box.left >= frame.left - 1 && box.right <= frame.right + 1 &&
            box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
        return { width: box.width, height: box.height, naturalWidth: img.naturalWidth,
            naturalHeight: img.naturalHeight, frameWidth: frame.width, frameX: frame.x, insideFrame };
    });
    const { width, height, naturalWidth, naturalHeight, frameWidth, frameX, insideFrame } = result;
    const { width: available, x } = await methods.boundingBox();
    assert.ok(available >= minWidth && available <= maxWidth, 'Sidebar width did not reach the test range: ' + available);
    assert.ok(Math.abs(frameX - x) <= 2 && Math.abs(frameWidth - available) <= 2,
        `The preview frame must span the same content width as the method selector (frame ${frameWidth}px, available ${available}px).`);
    assert.ok(naturalWidth && naturalHeight, 'The Element Reference image must load.');
    assert.ok(Math.abs(height - width * naturalHeight / naturalWidth) <= 1, 'The preview must retain its aspect ratio.');
    assert.ok(insideFrame && width >= frameWidth - 16, 'The preview must fill its frame without clipping.');
}

async function checkExhibitionLayoutRecovery(page) {
    const root = page.getByTestId('linear-widgets');
    const reference = root.locator('.cnl-expo-original');
    const features = root.getByRole('group', { name: '功能列表' });
    const featureHeading = root.getByRole('heading', { name: '功能列表' });
    const generation = root.locator('.cnl-generation-panel');
    const nativeUpload = root.locator('[data-widget-key$=":674:image"]');
    const hierarchyKey = ':928:boolean_hierarchy_editor';
    await stage(page, '效果图生成').click();
    await visible(featureHeading);
    const template = button(features, '提示词模板');
    if (await template.getAttribute('aria-expanded') === 'false') await template.press('Enter');
    const settings = generationSettings(generation);
    const popup = generation.locator('.cnl-generation-settings');
    const prompt = generation.getByRole('textbox', { name: '基础提示词' });
    const details = root.locator('[data-widget-key$=":790:style_thumbnail_dom_selector"]');
    await visible(details);
    const promptText = await prompt.inputValue();
    await settings.press('Enter');
    await visible(popup);
    await visible(prompt);
    await visible(featureHeading);
    await template.press('Enter');
    await hidden(details);
    const collapsed = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await openAppMode(page, collapsed);
    await visible(prompt);
    await hidden(popup);
    await visible(featureHeading);
    await hidden(details);
    assert.equal(await prompt.inputValue(), promptText);
    await template.press('Enter');
    await visible(details);
    assert.equal(await template.getAttribute('aria-expanded'), 'true');
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());

    // The host can remove extension-owned children without replacing its scroll container.
    await root.evaluate(element => {
        element.querySelectorAll(':scope > [data-cnl-expo-row]:not([data-widget-key]), :scope > .cnl-generation-panel')
            .forEach(row => row.remove());
    });
    await featureHeading.waitFor({ state: 'visible', timeout: 4000 });
    await visible(reference);
    await visible(generation);
    await hidden(nativeUpload);
    assert.equal(await template.getAttribute('aria-expanded'), 'true');

    const setHierarchyMode = mode => page.evaluate(value => {
        globalThis.comfyAPI.app.app.rootGraph.getNodeById(928).mode = value;
    }, mode);
    await setHierarchyMode(4);
    await hidden(featureHeading);
    await visible(nativeUpload);
    await setHierarchyMode(0);
    await visible(featureHeading);
    await hidden(nativeUpload);
    assert.equal(await template.getAttribute('aria-expanded'), 'true');

    // Omitting the native editor from the App Mode inputs must not prevent a fresh mount.
    const withoutHierarchyRow = structuredClone(saved);
    withoutHierarchyRow.extra.linearData.inputs =
        withoutHierarchyRow.extra.linearData.inputs.filter(([key]) => !key.endsWith(hierarchyKey));
    await toggleAppMode(page);
    await openAppMode(page, withoutHierarchyRow);
    assert.equal(await root.locator('[data-widget-key$="' + hierarchyKey + '"]').count(), 0);
    await visible(featureHeading);
    await visible(reference);
    await hidden(nativeUpload);
    assert.equal(await template.getAttribute('aria-expanded'), 'true');

    await toggleAppMode(page);
    await openAppMode(page, saved);
    await visible(featureHeading);
    await hidden(root.locator('[data-widget-key$="' + hierarchyKey + '"]'));
    assert.equal(await template.getAttribute('aria-expanded'), 'true');
    console.log('PASS 展厅布局恢复：同容器控件脱离、无原生选项挂载点、旁路、模式往返和保存后重开。');
}

async function checkNativeChrome(page, section) {
    const root = page.getByTestId('linear-widgets');
    const rows = root.getByTestId('app-mode-widget-item').filter({ visible: true });
    const keys = await rows.evaluateAll(items => items.map(item => item.dataset.widgetKey));
    for (const key of keys) {
        const row = root.locator('[data-widget-key=' + JSON.stringify(key) + ']');
        const box = await row.evaluate(element => {
            if (!element.getClientRects().length) return null;
            element.scrollIntoView({ block: 'nearest' });
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
        });
        if (!box) continue;
        for (const x of [box.x + 3, box.x + box.width - 14]) {
            await page.mouse.move(x, box.y + Math.min(16, box.height / 2));
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
            const exposed = row.locator(
                ':is(.lg-slot, [data-testid="widget-actions-menu"], button:has(.icon-\\[comfy--mask\\])):visible',
            );
            assert.equal(await exposed.count(), 0, section + ' exposes host controls at ' +
                await row.getAttribute('data-widget-key'));
        }
    }
}

async function checkExhibitionStages(page) {
    const root = page.getByTestId('linear-widgets');
    const selectFeature = async (name, row) => {
        const heading = button(root, name);
        if (await heading.getAttribute('aria-expanded') !== 'true') await heading.click();
        await visible(root.locator('[data-widget-key$="' + row + '"]'));
        await checkNativeChrome(page, name);
    };
    await stage(page, '效果图生成').click();
    await visible(root.getByRole('heading', { name: '功能列表' }));
    await selectFeature('提示词模板', ':790:style_thumbnail_dom_selector');
    await hidden(button(root, '指定编辑区域'));
    await hidden(root.locator('[data-widget-key$=":673:polygon_canvas"]'));
    const camera = root.getByRole('switch', { name: '视角转换启用', exact: true });
    if (!(await camera.isChecked())) await camera.check();
    assert.ok(await camera.isChecked());
    await selectFeature('视角转换', ':699:camera_preview');
    await hidden(root.locator('[data-widget-key$=":699:horizontal_angle"]'));
    for (const [name, options] of [
        ['局部修改', ['图片替换', '语义描述'].map(option => button(root, option))],
        ['抠图', [stage(page, '识别物体抠图'), stage(page, '主体物抠图')]],
    ]) {
        await stage(page, name).click();
        await visible(root.locator('.cnl-image-editing'));
        if (name === '局部修改') {
            const material = button(root, '材质替换');
            await visible(material);
            assert.ok(await material.isDisabled(), 'Exhibition does not offer material replacement.');
        }
        assert.equal(await root.getByTestId('app-mode-widget-item').filter({ visible: true }).count(), 0,
            name + ' must render its own controls.');
        for (const option of options) {
            await option.click();
            assert.equal(await root.getByTestId('app-mode-widget-item').filter({ visible: true }).count(), 0,
                name + ' options must not reveal native widget rows.');
        }
    }
    console.log('PASS UI-LINT-04 展厅：模板、视角转换、独立局部修改与抠图无多余原生控件。');
}

async function checkBadgeNativeChrome(page) {
    const root = page.getByTestId('linear-widgets');
    const reference = button(root, '底图选择');
    const referenceCard = root.locator('.badge-base-original');
    const featureCard = root.locator('.badge-feature-list');
    const featureTitle = featureCard.getByRole('heading', { name: '功能列表' });
    const featureEnd = featureCard.locator('.badge-feature-end');
    const featureSwitch = name => root.getByRole('switch', { name: name + '启用', exact: true });
    const background = button(featureCard, '背景 / 镂空剔除');
    const heightFeature = button(featureCard, '高度建立');
    const download = button(featureCard, '下载图片');
    const maskRow = root.locator('[data-widget-key$=":47:multi_color_mask_v1_panel"]');
    const maskPanel = maskRow.locator('.daelab-multi-color-mask-v1-panel');
    const resize = featureCard.locator('.badge-feature-content:not([hidden]) .badge-reference-resize');
    const checkInsets = async (card, end, first, last, ...controls) => {
        for (const control of [card, end, first, last, ...controls]) await visible(control);
        const [top, bottom, ...content] = await Promise.all(
            [card, end, first, last, ...controls].map(control => control.boundingBox()));
        const insets = [content[0].y - top.y, bottom.y + bottom.height - content[1].y - content[1].height];
        for (const box of content) insets.push(box.x - top.x, top.x + top.width - box.x - box.width);
        assert.ok(insets.every(inset => Math.abs(inset - 13) <= 1),
            `Badge section controls must share the 12px content inset plus border, got ${insets}.`);
    };
    const assertNoNativeRows = async name => {
        const panel = root.locator('.cnl-image-editing');
        await visible(panel);
        await panel.hover();
        assert.equal(await root.getByTestId('app-mode-widget-item').filter({ visible: true }).count(), 0,
            '徽章局部修改 exposes native inputs in ' + name);
        assert.ok(await panel.evaluate(element => Array.from(element.querySelectorAll(':scope > .cnl-edit-card')).every(card =>
            getComputedStyle(card).padding === '12px' && card.scrollWidth <= card.clientWidth + 1)),
            'Badge local editing cards must retain the shared inset and fit all edit modes.');
    };

    for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
        await stage(page, '效果图生成').click();
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        if (await reference.getAttribute('aria-expanded') !== 'true') await reference.press('Enter');
        await visible(reference.and(page.locator('[aria-expanded="true"]')));
        await checkSectionTitle(reference);
        await checkSectionTitle(featureTitle);
        await checkInsets(referenceCard, referenceCard, reference, referenceCard.locator('.cnl-preview-resize'));
        const referenceHandle = referenceCard.getByRole('separator', { name: '调整底图预览高度' });
        const referenceFrame = referenceCard.locator('.badge-base-reference-frame');
        await referenceHandle.press('Home');
        await assertHeight(referenceFrame, 96);
        await referenceHandle.dblclick();
        assert.equal(await referenceFrame.getAttribute('data-cnl-preview-sized'), null);
        const firstSwitch = await featureSwitch('背景 / 镂空剔除').boundingBox();
        const secondSwitch = await featureSwitch('高度建立').boundingBox();
        const backgroundTitle = await background.boundingBox();
        const heightTitle = await heightFeature.boundingBox();
        assert.ok(firstSwitch.y < secondSwitch.y && Math.abs(firstSwitch.x - secondSwitch.x) <= 1);
        assert.ok(firstSwitch.x + firstSwitch.width < backgroundTitle.x);
        assert.equal(backgroundTitle.x, heightTitle.x);
        assert.equal(backgroundTitle.width, heightTitle.width);
        await reference.hover();
        await checkBuildCardOrder(root);
        for (const name of ['背景 / 镂空剔除', '高度建立']) {
            const enabled = featureSwitch(name);
            if (!(await enabled.isChecked())) await enabled.click();
            const section = button(root, name);
            if (await section.getAttribute('aria-expanded') !== 'true') await section.press('Enter');
            await visible(section.and(page.locator('[aria-expanded="true"]')));
            if (name.startsWith('背景')) {
                await visible(maskPanel);
                const [panel, nextRow, title] = await Promise.all([maskRow, heightFeature, background].map(locator => locator.boundingBox()));
                assert.ok(panel.y + panel.height <= nextRow.y + 1, 'Mask controls must appear between the two feature headings.');
                assert.equal(await maskRow.evaluate(el => getComputedStyle(el).paddingInlineStart), '54px');
                assert.ok(panel.x < title.x && (await maskPanel.boundingBox()).x >= title.x);
                await hidden(download);
                await hidden(maskRow.getByText('标注背景与镂空区域，避免模型误判'));
                await hidden(maskRow.getByRole('combobox', { name: '输出蒙版' }));
                await hidden(maskRow.locator('.daelab-multi-color-mask-v1-count'));
                const preview = button(maskPanel, '预览遮罩');
                await visible(preview);
                await preview.click();
                await hidden(featureCard.getByText('预览已更新'));
                await preview.click();
            } else {
                await visible(featureCard.locator('.badge-height-add-tier'));
                await visible(featureEnd);
                await visible(resize);
                assert.ok((await resize.boundingBox()).x >= (await heightFeature.boundingBox()).x);
                await hidden(maskRow);
                await visible(download);
            }
            const settings = root.locator('#' + await section.getAttribute('aria-controls'));
            await visible(settings);
            assert.ok(await settings.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
            await enabled.press('Space');
            await hidden(settings);
            assert.equal(await section.getAttribute('aria-expanded'), 'false');
            assert.ok(await section.isDisabled());
            assert.ok(await enabled.evaluate(node => node.matches(':focus-visible')));
            await enabled.press('Space');
            await visible(settings);
            assert.equal(await section.getAttribute('aria-expanded'), 'true');
            await section.hover();
            await checkNativeChrome(page, '徽章 ' + name);
        }
        await hidden(root.locator('.cnl-generation-settings'));
        await reference.press('Enter');
        await visible(reference.and(page.locator('[aria-expanded="false"]')));
        assert.equal(await heightFeature.getAttribute('aria-expanded'), 'true');
        await checkInsets(referenceCard, referenceCard, reference, reference);
        await checkNativeChrome(page, '徽章收折配置');

        await stage(page, '局部修改').click();
        await visible(root.locator('.cnl-image-editing'));
        await checkLocalGeneration(root.locator('.cnl-image-editing[data-stage="local"]'));
        for (const name of ['选择修改位置', '修改内容']) await checkSectionTitle(root.getByRole('heading', { name }));
        await button(root, '遮罩').click();
        for (const name of ['颜色', '多边形', '标注']) {
            await button(root, name).click();
            await assertNoNativeRows(name);
        }
        await button(root, '遮罩').click();
        for (const name of ['图片替换', '材质替换', '语义描述']) {
            await button(root, name).click();
            await assertNoNativeRows(name);
        }
    }
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await openAppMode(page, saved);
    await stage(page, '效果图生成').click();
    await visible(heightFeature.and(page.locator('[aria-expanded="true"]')));
    console.log('PASS UI-LINT-04 徽章：宽窄侧栏分区标题、内边距、展开控件及局部修改均符合规格。');
}

async function checkSectionTitle(title) {
    await visible(title);
    const type = await title.evaluate(node => {
        const style = getComputedStyle(node);
        return [style.fontSize, style.lineHeight, style.fontWeight];
    });
    assert.deepEqual(type, ['16px', '24px', '600'], 'Section titles must use the shared typography.');
}

async function checkExhibitionCards(page) {
    const root = page.getByTestId('linear-widgets');
    const reference = button(root, '底图选择');
    const features = root.getByRole('heading', { name: '功能列表' });
    const featureEnd = root.locator('.cnl-expo-card-end');
    const nativePrompt = root.locator('[data-widget-key$=":790:base_prompt"]');
    const text = root.locator('.cnl-generation-prompt textarea');
    const cards = [
        root.locator('.cnl-expo-original'),
        root.locator('[data-cnl-expo-row="features-heading"]'),
        root.locator('.cnl-generation-panel'),
    ];
    async function fold(heading, open) {
        if (await heading.getAttribute('aria-expanded') !== String(open)) await heading.press('Enter');
        await visible(heading.and(page.locator('[aria-expanded="' + open + '"]')));
    }

    await stage(page, '效果图生成').click();
    await fold(reference, false);
    const expandedFeature = root.locator('.cnl-feature-title[aria-expanded="true"]');
    if (await expandedFeature.count()) await expandedFeature.press('Enter');
    await hidden(expandedFeature);
    for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        const boxes = await Promise.all(cards.map(card => card.boundingBox()));
        const bottom = await featureEnd.boundingBox();
        boxes[1].height = bottom.y + bottom.height - boxes[1].y;
        for (const [index, box] of boxes.entries()) {
            const name = ['底图选择', '功能列表', '生成'][index];
            if (index < 2) await checkSectionTitle(index === 0 ? reference : features);
            assert.ok(box && Math.abs(box.x - boxes[0].x) <= 1 &&
                Math.abs(box.width - boxes[0].width) <= 1, name + ' must align with the reference card.');
            if (index > 0) {
                const previous = boxes[index - 1];
                const gap = box.y - previous.y - previous.height;
                assert.ok(Math.abs(gap - 12) <= 1, name + ' must have a 12px gap above it, got ' + gap);
            }
        }
        await visible(text);
        await hidden(nativePrompt);
        await checkBuildCardOrder(root);
    }
    console.log('PASS UI-LINT-04 展厅：宽窄侧栏的标题、卡片对齐与间距、合并卡片控件顺序与折叠。');
}

async function checkBuildCardOrder(root) {
    const panel = root.locator('.cnl-generation-panel[data-generation-stage="build"]');
    assert.equal(await panel.count(), 1);
    const prompt = panel.getByRole('textbox', { name: '基础提示词' });
    const trigger = generationSettings(panel);
    const popup = panel.locator('.cnl-generation-settings');
    const count = popup.getByRole('spinbutton', { name: '张数' });
    const price = panel.locator('.cnl-generation-submit-group > .cnl-generation-price');
    await checkSectionTitle(panel.locator('.cnl-generation-prompt-heading > :first-child'));
    const padding = await panel.evaluate(card => getComputedStyle(card).padding);
    assert.equal(padding, '12px', 'The generation card must use the shared inset on all sides.');
    const controls = [
        prompt,
        panel.getByRole('combobox', { name: /^(生成)?模型$/ }),
        trigger,
        price,
        button(panel, '生成'),
    ];
    for (const control of controls) await visible(control);
    await visible(price.and(panel.getByLabel(/本批预计 .+ 积分|暂无法估算/)));
    await hidden(popup);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await hidden(button(panel, '模型输出配置'));
    assert.ok(await panel.evaluate(card => {
        const selectors = ['textarea', 'select', '.cnl-generation-settings-trigger', '.cnl-generation-price', '.cnl-generation-submit'];
        const nodes = selectors.map(selector => card.querySelector(selector));
        return nodes.every((node, index) => node && (!index ||
            nodes[index - 1].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
    }), 'Generation controls must use the visual order in the DOM.');
    assert.equal(await panel.locator('.lg-slot,[data-testid="widget-actions-menu"]').count(), 0);
    assert.ok(await panel.evaluate(card => card.scrollWidth <= card.clientWidth + 1), 'The generation card must fit the sidebar.');
    await trigger.press('Enter');
    await visible(count);
    await visible(popup.locator('.cnl-generation-choice-group').first());
    await visible(popup.getByRole('radiogroup', { name: '质量' }));
    assert.equal(await popup.locator('.cnl-generation-price').count(), 0);
    await visible(price);
    assert.ok(await price.evaluate(output => {
        const button = output.nextElementSibling;
        if (!button?.matches('button.cnl-generation-submit')) return false;
        const estimate = output.getBoundingClientRect(), submit = button.getBoundingClientRect();
        return estimate.right <= submit.left && estimate.top < submit.bottom && estimate.bottom > submit.top;
    }), 'The credit estimate and generate button must stay together.');
    await panel.page().waitForFunction(id => {
        const popover = document.getElementById(id);
        if (!popover?.matches(':popover-open')) return false;
        const inputs = [...popover.querySelectorAll('[data-number-group="dimensions"] input')]
            .filter(input => input.getClientRects().length > 0);
        const canvas = document.createElement('canvas').getContext('2d');
        return inputs.every(input => {
            const style = getComputedStyle(input);
            canvas.font = style.font;
            return canvas.measureText(input.value).width <= input.clientWidth -
                parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        });
    }, await popup.getAttribute('id'), { timeout: 3000 }).catch(error => {
        throw new Error('The full dimension values must fit inside the popover.', { cause: error });
    });
    assert.ok(await popup.evaluate(node => {
        const r = node.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1 &&
            node.scrollWidth <= node.clientWidth + 1;
    }), 'The open settings must fit the viewport.');
    await trigger.focus();
    await panel.page().keyboard.press('Tab');
    assert.ok(await popup.evaluate(node => node.contains(document.activeElement)));
    await count.focus();
    await count.press('Escape');
    await hidden(popup);
    assert.ok(await trigger.evaluate(node => node === document.activeElement));
    await trigger.click();
    await visible(popup);
    // The menu can cover the textarea. Click the opposite App Mode pane.
    await panel.page().mouse.click(100, 350);
    await hidden(popup);
    await visible(prompt);
}

async function checkTypography(page, name) {
    const root = page.getByTestId('linear-widgets');
    const trigger = generationSettings(root);
    const popup = root.locator('.cnl-generation-settings');
    const prompt = root.locator('.cnl-generation-prompt textarea');
    const support = root.locator('.cnl-generation-submit-group > .cnl-generation-price');
    // Expectations are independent of the CSS tokens so a token regression also fails.
    const samples = [
        ['提示词', prompt, [14, 21]],
        ['控件', trigger, [14, 21]],
        ['辅助信息', support, [12, 18]],
    ];

    for (const [size, viewport, target, min, max] of [
        ['宽', { width: 1440, height: 940 }, 680, 550, Infinity],
        ['窄', { width: 960, height: 720 }, 340, 240, 385],
    ]) {
        await stage(page, '效果图生成').click();
        await page.setViewportSize(viewport);
        await resizeSidebar(page, target);
        await visible(trigger);
        const { width } = await page.getByTestId('linear-right-panel').boundingBox();
        assert.ok(width >= min && width <= max, `UI-LINT-02 ${name}${size}侧栏宽度未达到测试区间：${width}px`);
        const measured = [];
        for (const [role, locator, expected] of samples) {
            await visible(locator);
            const actual = await locator.evaluate(element => {
                const { fontSize, lineHeight } = getComputedStyle(element);
                return [parseFloat(fontSize), parseFloat(lineHeight)];
            });
            assert.deepEqual(actual, expected, `UI-LINT-02 ${name}${size}侧栏 ${role} 的字号／行高`);
            measured.push(`${role} ${actual.join('/')}`);
        }
        await hidden(popup);
        console.log(`PASS UI-LINT-02 ${name}${size}侧栏 (${Math.round(width)}px): ${measured.join(' · ')} px`);
    }
}

async function checkCopy(page, name) {
    const root = page.getByTestId('linear-widgets');
    const generation = root.locator('.cnl-generation-panel');
    const trigger = generationSettings(generation);
    await visible(trigger);
    await visible(button(generation, '生成'));
    const assertIdleCopy = async () => {
        const copy = await generation.locator(':scope > .cnl-generation-status').evaluate(status =>
            status.dataset.error === 'true' ? '' : status.textContent.trim());
        assert.equal(copy, '', 'UI-LINT-03 ' + name + '空闲生成面板无需重复提示下一步。');
    };
    await assertIdleCopy();

    if (name === '徽章') {
        const section = generation.locator('.cnl-generation-prompt');
        const prompt = section.getByRole('textbox', { name: '基础提示词' });
        const toggle = generation.getByRole('switch', { name: '是否仅使用提示词', includeHidden: true });
        const assertPromptCopy = async () => {
            await visible(prompt);
            const required = await toggle.isChecked();
            assert.equal(await prompt.getAttribute('aria-required'), String(required));
            assert.equal(await prompt.getAttribute('placeholder'), required ? '请输入基础提示词' : '基础提示词（选填）');
            const copy = await section.evaluate(section => section.innerText.split('\n').map(line => line.trim()).filter(Boolean));
            assert.deepEqual(copy, required ? ['生成', '必填'] : ['生成'],
                'UI-LINT-03 基础提示词区域只显示标题及适用的必填状态。');
        };
        await assertPromptCopy();
        await hidden(toggle);
        await trigger.click();
        const initial = await toggle.isChecked();
        await toggle.click();
        assert.equal(await toggle.isChecked(), !initial);
        await assertPromptCopy();
        await assertIdleCopy();
        await toggle.click();
        await assertIdleCopy();
        await trigger.click();
    }
    console.log('PASS UI-LINT-03 ' + name + '：空闲生成' + (name === '徽章' ? '和提示词' : '') + '没有冗余文案。');
}

async function checkEmptyReference(scope, preview, clear) {
    await hidden(preview);
    await visible(scope.getByText(referenceEmptyText, { exact: true }));
    assert.ok(await clear.isDisabled());
    assert.equal(await scope.locator('.cnl-reference-filename').textContent(), '');
}

async function prepareBadgeReference(card) {
    const original = badgeWorkflow.nodes.find(node => node.id === 1).widgets_values[0];
    const preview = card.getByRole('img', { name: '底图' });
    if (!original) {
        // Shipped templates start blank. Exercise the empty state and the actual file input.
        await checkEmptyReference(card, preview, button(card, '移除'));
        await uploadReference(card);
    }
    await visible(preview);
    return original || uploadedName;
}

async function checkReferenceControls(page, card, exhibition) {
    const title = button(card, '底图选择');
    await visible(title);
    if (await title.getAttribute('aria-expanded') === 'false') await title.press('Enter');
    await visible(button(card, '上传 / 替换图片'));
    await hidden(button(card, '下载图片'));
    const original = exhibition ? workflow.nodes.find(node => node.id === 674).widgets_values[0]
        : await prepareBadgeReference(card);
    if (exhibition) {
        // The legacy fixture's synthetic /view asset must also be available for reselection.
        await page.evaluate(name => {
            const widget = globalThis.comfyAPI.app.app.rootGraph.getNodeById(674).widgets.find(w => w.name === 'image');
            if (widget.value !== name) throw new Error('Unexpected initial space reference.');
            if (!widget.options.values.includes(name)) widget.options.values.push(name);
        }, original);
    }
    const browse = button(card, '浏览已上传图片');
    await browse.click();
    const dialog = card.getByRole('dialog', { name: '选择已上传图片' });
    const search = dialog.getByRole('searchbox', { name: '搜索已上传图片' });
    await visible(search);
    assert.equal(await search.evaluate(el => el === document.activeElement), true);
    await search.fill(original);
    await visible(button(dialog, original).and(dialog.locator('[aria-pressed="true"]')));
    await search.press('Escape');
    await hidden(dialog);
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '浏览已上传图片');
    if (!exhibition) return;

    const preview = card.getByRole('img', { name: '空间参考图' });
    await visible(preview);
    const expectedWidth = await card.locator('.cnl-expo-reference-frame').evaluate(frame => frame.clientWidth);
    assert.ok(Math.abs((await preview.boundingBox()).width - expectedWidth) <= 2, 'Space reference must fill its frame.');
    await title.press('Enter');
    await hidden(preview);
    await title.press('Enter');
    await visible(preview);
    const choosing = page.waitForEvent('filechooser');
    await button(card, '上传 / 替换图片').click();
    await (await choosing).setFiles({ name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image) });
    await page.waitForFunction(name => globalThis.comfyAPI.app.app.rootGraph.getNodeById(674)
        .widgets.find(widget => widget.name === 'image').value === name, uploadedName);
    await visible(card.locator('img[src*="' + uploadedName + '"]'));
    await browse.click();
    await search.fill(original);
    await button(dialog, original).click();
    await hidden(dialog);
    await page.waitForFunction(name => globalThis.comfyAPI.app.app.rootGraph.getNodeById(674)
        .widgets.find(widget => widget.name === 'image').value === name, original);
    console.log('PASS 展厅参考图：折叠、素材库、上传后预览及重新选图。');
}

async function checkFeatureSelection(root) {
    const features = root.getByRole('group', { name: '功能列表' });
    const template = button(features, '提示词模板');
    const elements = button(features, '元素参考');
    const visual = control => control.evaluate(el => ({
        background: getComputedStyle(el).backgroundColor,
        glyph: getComputedStyle(el.querySelector('.cnl-feature-chevron'), '::before').content,
    }));
    const neutral = (await visual(template)).background;
    assert.equal((await visual(template)).glyph, '"▸"');
    assert.equal((await visual(elements)).background, neutral, 'Enabled, collapsed features must stay neutral.');
    await template.press('Enter');
    await template.page().waitForFunction(() => document.querySelector('.cnl-feature-title[aria-expanded="true"]')?.textContent === '提示词模板');
    assert.equal((await visual(template)).glyph, '"▾"');
    assert.notEqual((await visual(template)).background, neutral, 'The expanded feature must be highlighted.');
    assert.equal((await visual(elements)).background, neutral);
    await template.press('Enter');
    await template.page().waitForFunction(() => !document.querySelector('.cnl-feature-title[aria-expanded="true"]'));
}

async function checkBadge(page) {
    const root = page.getByTestId('linear-widgets');
    await openAppMode(page, badgeWorkflow);
    await checkBadgeStageTabs(page);
    await checkCopy(page, '徽章');
    await checkReferenceControls(page, root.locator('.badge-base-original'), false);
    await checkTypography(page, '徽章');
    await checkBadgeNativeChrome(page);
}

async function checkBadgeStageTabs(page) {
    const root = page.getByTestId('linear-widgets');
    const bar = root.locator('[data-daelab-app-layout-owned="tabs"]');
    const build = stage(page, '效果图生成');
    const local = stage(page, '局部修改');
    const workspace = root.locator('.cnl-generation-panel[data-generation-stage="build"]');
    const editor = root.locator('.cnl-image-editing');
    const measure = () => bar.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        return {
            height: bounds.height,
            background: getComputedStyle(el).backgroundColor,
            tabs: Array.from(el.querySelectorAll('[role="tab"]:not([hidden])'), tab => {
                const { x, y, width, height } = tab.getBoundingClientRect();
                const { fontFamily, fontSize, lineHeight, fontWeight, borderRadius } = getComputedStyle(tab);
                return { x: x - bounds.x, y: y - bounds.y, width, height,
                    fontFamily, fontSize, lineHeight, fontWeight, borderRadius };
            }),
        };
    });
    for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        await build.click();
        await visible(workspace);
        const initial = await measure();
        assert.equal(initial.tabs[0].fontSize, '14px');
        assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth),
            'Both Badge tabs and their focus outlines must fit the sidebar.');
        const selectedBackground = await build.evaluate(el => getComputedStyle(el).backgroundColor);
        assert.notEqual(selectedBackground, await local.evaluate(el => getComputedStyle(el).backgroundColor));

        await local.click();
        await visible(editor);
        await hidden(workspace);
        assert.equal(await local.getAttribute('aria-selected'), 'true');
        assert.equal(await local.evaluate(el => getComputedStyle(el).backgroundColor), selectedBackground);
        assert.deepEqual(await measure(), initial, 'Badge tabs must keep their geometry and typography in local editing.');
        await page.keyboard.press('ArrowLeft');
        assert.ok(await build.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'),
            'Badge tabs must show keyboard focus.');
        assert.equal(await local.getAttribute('aria-selected'), 'true');
        await page.keyboard.press('Enter');
        await visible(workspace);
        assert.equal(await build.getAttribute('aria-selected'), 'true');
        assert.deepEqual(await measure(), initial, 'Badge tab styles must survive the return to generation.');
    }
    const beforeReopening = await measure();
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await page.getByRole('button', { name: /^(进入节点图|Enter Node Graph|Graph Mode)$/ }).click();
    await hidden(bar);
    await openAppMode(page, saved);
    await build.click();
    await visible(workspace);
    assert.deepEqual(await measure(), beforeReopening, 'Badge tab styles must survive reopening the workflow.');
    console.log('PASS 徽章页签：宽窄侧栏切换和保存重开后，尺寸、间距和字体一致，键盘焦点可见。');
}

async function checkBadgeImageRemoval(page) {
    const root = page.getByTestId('linear-widgets');
    const build = stage(page, '效果图生成');
    const local = stage(page, '局部修改');
    const reference = root.locator('.badge-base-original');
    const editBase = root.locator('.cnl-image-editing .cnl-edit-base-preview:not(.cnl-edit-replacement)');
    const buildPreview = reference.getByRole('img', { name: '底图' });
    const localPreview = editBase.locator('canvas');
    const buildClear = button(reference, '移除');
    const localClear = button(editBase, '移除');
    const localRun = button(root, '开始修改');

    await build.click();
    const heading = button(reference, '底图选择');
    if (await heading.getAttribute('aria-expanded') === 'false') await heading.press('Enter');
    await prepareBadgeReference(reference);
    await local.click();
    await uploadReference(editBase);
    await visible(localPreview);
    await button(root, '语义描述').click();
    await readyToEdit(root);
    for (const [tab, scope, clear] of [[build, reference, buildClear], [local, editBase, localClear]]) {
        await tab.click();
        await visible(clear);
        assert.ok(await clear.isEnabled());
        assert.ok(await scope.locator('.cnl-reference-toolbar').evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    }
    await localClear.press('Enter');
    await checkEmptyReference(editBase, localPreview, localClear);
    assert.ok(await localRun.isDisabled());
    assert.ok(await button(editBase, '上传底图').evaluate(node => node.matches(':focus-visible')));
    await build.click();
    await visible(buildPreview);
    await buildClear.press('Enter');
    await checkEmptyReference(reference, buildPreview, buildClear);
    assert.ok(await button(reference, '上传 / 替换图片').evaluate(node => node.matches(':focus-visible')));

    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await openAppMode(page, saved);
    await build.click();
    await checkEmptyReference(reference, buildPreview, buildClear);
    await uploadReference(reference);
    await visible(buildPreview);
    assert.ok(await buildClear.isEnabled());
    await local.click();
    await checkEmptyReference(editBase, localPreview, localClear);
    await uploadReference(editBase);
    await visible(localPreview);
    assert.ok(await localClear.isEnabled());
    await readyToEdit(root);
    console.log('PASS 徽章：生成底图与局部修改底图可独立移除，保存重开后保持清空并能重新选图。');
}

async function checkVerticalFeatures(page, root, theme, themeSwitch, template) {
    const people = root.getByRole('switch', { name: '人物参考启用' });
    const peopleEnabled = await people.isChecked();
    const detail = template.locator('textarea');
    await hidden(detail);
    const prompt = root.locator('.cnl-generation-prompt textarea');
    const generate = button(root, '生成');
    const savedPrompt = await prompt.inputValue();
    try {
        await prompt.fill('短提示词');
        const short = await prompt.boundingBox();
        const shortAction = await generate.boundingBox();
        await prompt.fill('换行测试\n'.repeat(12));
        const tall = await prompt.boundingBox();
        const tallAction = await generate.boundingBox();
        assert.ok(tall.height > short.height);
        assert.ok(tallAction.y - tall.y > shortAction.y - short.y);
        assert.equal(await prompt.evaluate(el => getComputedStyle(el).resize), 'none');
        await prompt.fill('短提示词');
        assert.ok(Math.abs((await prompt.boundingBox()).height - short.height) <= 1);
    } finally {
        await prompt.fill(savedPrompt);
    }
    const boxes = await Promise.all([people, themeSwitch, theme, template].map(control => control.boundingBox()));
    const [peopleBox, switchBox, titleBox, templateBox] = boxes;
    assert.ok(peopleBox.y < switchBox.y && Math.abs(peopleBox.x - switchBox.x) <= 1);
    assert.ok(switchBox.x + switchBox.width < titleBox.x && templateBox.x >= titleBox.x);
    await theme.press('Tab');
    assert.ok(await template.evaluate(node => node.contains(document.activeElement)));
    const panel = theme.locator('..');
    const workingColor = await theme.evaluate(node => getComputedStyle(node).color);
    await themeSwitch.press('Space');
    await hidden(template);
    await visible(theme.and(page.locator(':disabled[aria-expanded="false"]')));
    assert.equal(await theme.getAttribute('aria-expanded'), 'false');
    assert.equal(await panel.getAttribute('data-disabled'), '');
    assert.notEqual(await theme.evaluate(node => getComputedStyle(node).color), workingColor);
    assert.ok(await themeSwitch.evaluate(node => node === document.activeElement && node.matches(':focus-visible')));
    assert.equal(await people.isChecked(), peopleEnabled);
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await openAppMode(page, saved);
    await hidden(template);
    assert.equal(await themeSwitch.isChecked(), false);
    await themeSwitch.press('Space');
    await visible(template);
    await hidden(detail);
    await theme.press('Enter');
    await hidden(template);
    assert.equal(await themeSwitch.isChecked(), true);
    await theme.press('Enter');
    await visible(template);
    console.log('PASS 展厅功能列表：开关左对齐，关闭自动折叠和置灰，重载后恢复开关和配置。');
}

async function checkThemeReopen(page, data) {
    await openAppMode(page, data);
    const root = page.getByTestId('linear-widgets');
    const theme = button(root, '主题模板');
    const themeSwitch = root.getByRole('switch', { name: '主题模板启用' });
    const row = root.locator('[data-widget-key$=":790:style_thumbnail_dom_selector"]');
    const thumbnails = row.locator('.gpt-image-preset-thumbnails');
    if (!(await themeSwitch.isChecked())) await themeSwitch.click();
    if (await theme.getAttribute('aria-expanded') === 'false') await theme.press('Enter');
    await visible(thumbnails);
    for (let cycle = 0; cycle < 2; cycle++) {
        await themeSwitch.click();
        await hidden(thumbnails);
        await visible(theme.and(page.locator(':disabled[aria-expanded="false"]')));
        await themeSwitch.click();
        await visible(thumbnails);
    }
    // Exercise recovery from a host detach after the expanded row is stable.
    await row.locator('.gpt-image-preset-selector').evaluate(element => element.remove());
    await visible(thumbnails);
    await theme.press('Enter');
    await hidden(thumbnails);
    await theme.press('Enter');
    await visible(thumbnails);
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await toggleAppMode(page);
    await hidden(thumbnails);
    await toggleAppMode(page);
    await visible(thumbnails);
    return saved;
}

async function checkExhibitionV2(page) {
    assert.ok(existsSync(v2WorkflowPath),
        'The v2 workflow is unavailable. Set CNL_EXHIBITION_V2_WORKFLOW to the delivered template path.');
    const data = readWorkflow(v2WorkflowPath);
    await openAppMode(page, data);
    const root = page.getByTestId('linear-widgets');
    const labels = ['效果图生成', '局部修改', '元素抠图', '转视角'];
    const tabs = page.getByRole('tablist', { name: '展厅阶段' });
    const tab = label => tabs.getByRole('tab', { name: label, exact: true });
    const assertSelected = async label => {
        const selected = tab(label);
        assert.equal(await selected.getAttribute('aria-selected'), 'true');
        assert.equal(await tabs.locator('[tabindex="0"]').count(), 1);
        const content = page.getByRole('tabpanel', { name: label, exact: true });
        await visible(content);
        assert.equal(await content.getAttribute('id'), await selected.getAttribute('aria-controls'));
        assert.equal(await content.getAttribute('aria-labelledby'), await selected.getAttribute('id'));
    };
    assert.deepEqual(await tabs.getByRole('tab').allTextContents(), labels, 'V2 must render the four tabs in order.');
    await assertSelected(labels[0]);
    for (const [from, key, to] of [[0, 'ArrowRight', 1], [1, 'End', 3], [3, 'ArrowLeft', 2], [2, 'Home', 0]]) {
        await tab(labels[from]).press(key);
        await assertSelected(labels[to]);
        assert.ok(await tab(labels[to]).evaluate(element => element === document.activeElement));
    }

    const pair = root.locator('.cnl-expo-reference-pair');
    const reference = label => pair.locator(':scope > section').filter({ has: button(page, label) });
    const referenceLabels = ['空间参考图', '其他参考图'];
    const cards = referenceLabels.map(reference);
    const previews = cards.map((card, index) => card.getByAltText(referenceLabels[index], { exact: true }));
    for (const card of cards) {
        await uploadReference(card);
        await visible(card.locator('img[src*="' + uploadedName + '"]'));
    }
    const theme = button(root, '主题模板');
    const themeSwitch = root.getByRole('switch', { name: '主题模板启用' });
    const template = root.locator('[data-cnl-expo-row="detail"] .gpt-image-preset-selector');
    if (!(await themeSwitch.isChecked())) await themeSwitch.click();
    if (await theme.getAttribute('aria-expanded') === 'false') await theme.press('Enter');
    await visible(template);
    for (const [width, height, sidebar, sideBySide] of [[1440, 940, 680, true], [960, 720, 340, false], [800, 720, 312, false]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        const [space, other] = await Promise.all(cards.map(card => card.boundingBox()));
        assert.ok(sideBySide
            ? Math.abs(space.y - other.y) <= 1 && other.x >= space.x + space.width
            : Math.abs(space.x - other.x) <= 1 && other.y >= space.y + space.height,
            'The space and other references must follow the input order at ' + sidebar + 'px.');
        assert.ok(await pair.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
        for (const [index, card] of cards.entries()) await checkSectionTitle(button(card, referenceLabels[index]));
        await checkSectionTitle(root.getByRole('heading', { name: '功能列表' }));
        const insets = await root.evaluate(element => {
            const bounds = selector => element.querySelector(selector).getBoundingClientRect();
            const pair = bounds('.cnl-expo-reference-pair');
            const firstReference = bounds('.cnl-expo-reference-pair > section:first-child .cnl-expo-reference-heading');
            const secondReference = bounds('.cnl-expo-reference-pair > section:last-child .cnl-expo-reference-heading');
            const handles = [...element.querySelectorAll('.cnl-expo-reference-pair .cnl-preview-resize')];
            const lastHandleBottom = Math.max(...handles.map(handle => handle.getBoundingClientRect().bottom));
            const template = element.querySelector('.gpt-image-preset-selector');
            const config = bounds('.cnl-feature-title[aria-expanded="true"]');
            const thumbnails = bounds('.gpt-image-preset-thumbnails');
            const detailBottom = bounds('.cnl-expo-detail-end').bottom;
            const generation = bounds('.cnl-generation-panel');
            const prompt = bounds('.cnl-generation-prompt textarea');
            if (thumbnails.top - config.bottom > 16) throw new Error('The configuration must begin below its title.');
            const controls = template.querySelectorAll('button, select, input, textarea, .gpt-image-preset-color-opacity');
            for (const control of controls) {
                const rect = control.getBoundingClientRect();
                // V2 uses the generation prompt. Its superseded details field is intentionally hidden.
                if (control.matches('textarea[id^="seedream-additional-details-"]')) {
                    if (control.getClientRects().length) throw new Error('V2 exposed the redundant details field.');
                    continue;
                }
                if (!rect.width || !rect.height) throw new Error('Missing template control: ' + control.outerHTML.slice(0, 90));
                if (rect.left < config.left || rect.right > config.right || rect.bottom > detailBottom) {
                    throw new Error(`Template control ${control.ariaLabel || control.name || control.textContent || control.type} overflows the configuration card.`);
                }
            }
            return [firstReference.left - pair.left, firstReference.top - pair.top, pair.right - secondReference.right,
                pair.bottom - lastHandleBottom, prompt.left - generation.left, generation.right - prompt.right];
        });
        assert.ok(insets.every(inset => Math.abs(inset - 13) <= 1),
            `References and generation must share the 12px content inset plus border, got ${insets}.`);
        assert.ok(await template.evaluate(element => element.scrollWidth <= element.clientWidth + 1),
            'The expanded theme controls must fit within the card inset.');
        for (const [index, preview] of previews.entries()) {
            const key = index === 0 ? 'exhibition.space' : 'exhibition.other';
            const height = data.extra.daelabGenerationUiV1?.previewHeights?.[key];
            if (height) await assertHeight(cards[index].locator('.cnl-expo-reference-frame'), height);
            assert.ok(await preview.evaluate(img => {
                const rect = img.getBoundingClientRect();
                const frame = img.parentElement.getBoundingClientRect();
                if (!img.naturalWidth || !img.naturalHeight || !rect.width || !rect.height ||
                    rect.left < frame.left - 1 || rect.right > frame.right + 1 ||
                    rect.top < frame.top - 1 || rect.bottom > frame.bottom + 1) return false;
                // A resized frame letterboxes the image inside a full-size CSS box.
                if (img.parentElement.hasAttribute('data-cnl-preview-sized')) {
                    const style = getComputedStyle(img);
                    return style.objectFit === 'contain' && style.objectPosition === '50% 50%' &&
                        Math.abs(rect.width - frame.width) <= 2 && Math.abs(rect.height - frame.height) <= 2;
                }
                return Math.abs(rect.height - rect.width * img.naturalHeight / img.naturalWidth) <= 1;
            }), 'The reference image must fit without stretching at ' + sidebar + 'px.');
        }
        await checkBuildCardOrder(root);
    }
    await checkVerticalFeatures(page, root, theme, themeSwitch, template);
    const firstHandle = cards[0].getByRole('separator', { name: '调整空间参考图预览高度' });
    const secondHandle = cards[1].getByRole('separator', { name: '调整其他参考图预览高度' });
    const firstFrame = cards[0].locator('.cnl-expo-reference-frame');
    const secondHeight = await secondHandle.getAttribute('aria-valuenow');
    const firstHeight = Number(await firstHandle.getAttribute('aria-valuenow'));
    await dragPreview(page, firstHandle, 80);
    await assertHeight(firstFrame, firstHeight + 80);
    assert.equal(await secondHandle.getAttribute('aria-valuenow'), secondHeight);
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await toggleAppMode(page);
    await hidden(template);
    await openAppMode(page, saved);
    await visible(template);
    await assertHeight(firstFrame, firstHeight + 80);
    await theme.press('Enter');
    await hidden(template);
    await button(cards[0], '移除').click();
    await hidden(previews[0]);
    await visible(previews[1]);

    await tab(labels[1]).click();
    await assertSelected(labels[1]);
    const localEditor = root.locator('.cnl-image-editing[data-stage="local"]');
    await checkLocalGeneration(localEditor);
    const localSettings = generationSettings(localEditor);
    await visible(localSettings);
    assert.match(await localSettings.getAttribute('aria-label'), /4 张/);
    await localSettings.click();
    const localCount = localEditor.getByRole('spinbutton', { name: '张数' });
    assert.equal(await localCount.getAttribute('max'), '4');
    await localCount.fill('2');
    await localCount.press('Enter');
    assert.match(await localSettings.getAttribute('aria-label'), /2 张/);
    await localCount.press('Escape');
    await button(root, '图片替换').click();
    const replacementEmpty = root.locator('.cnl-edit-replacement-empty').filter({ hasText: referenceEmptyText });
    await visible(replacementEmpty);
    assert.equal(await replacementEmpty.evaluate(node => getComputedStyle(node.parentElement).backgroundImage.startsWith('repeating-conic-gradient')), true);
    assert.ok(await button(root, '开始修改').isDisabled());
    await root.locator('.cnl-edit-replacement input[type="file"]').setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    await visible(root.locator('.cnl-edit-replacement-preview img'));
    await hidden(replacementEmpty);
    await root.getByRole('separator', { name: '调整替换图预览高度' }).press('Home');
    await assertHeight(root.locator('.cnl-edit-replacement-preview'), 96);
    const replacementClear = button(root.locator('.cnl-edit-replacement'), '移除');
    await replacementClear.press('Enter');
    await hidden(root.locator('.cnl-edit-replacement-preview img'));
    await visible(replacementEmpty);
    assert.equal(await replacementEmpty.evaluate(node => getComputedStyle(node.parentElement).backgroundImage.startsWith('repeating-conic-gradient')), true);
    assert.ok(await button(root, '开始修改').isDisabled());
    assert.ok(await replacementClear.isDisabled());
    await tab(labels[2]).click();
    await assertSelected(labels[2]);
    await visible(stage(page, '识别物体抠图'));
    assert.equal(await stage(page, '识别物体抠图').getAttribute('aria-selected'), 'true');
    const cutoutEditor = root.locator('.cnl-image-editing[data-stage="cutout"]');
    await checkCutoutModel(cutoutEditor, '识别物体抠图', /Meta SAM3 按框选或点选/);
    await checkFullWidthPrimary(cutoutEditor, '抠图');
    await stage(page, '识别物体抠图').press('ArrowLeft');
    await checkCutoutModel(cutoutEditor, '主体物抠图', /自动去除背景，由 ComfyUI-RMBG 插件加载/);
    await checkFullWidthPrimary(cutoutEditor, '抠图');
    await stage(page, '识别物体抠图').click();
    await root.locator('.cnl-edit-base-preview input[type="file"]').setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    const cutoutFrame = root.locator('.cnl-edit-base-frame');
    await visible(cutoutFrame.locator('canvas'));
    const markActions = await checkSamMarkActions(cutoutEditor, '框选');
    const cutoutHandle = root.getByRole('separator', { name: '调整底图预览高度' });
    await cutoutHandle.press('Home');
    await cutoutHandle.press('Shift+ArrowDown');
    await assertHeight(cutoutFrame, 126);
    const cutoutCanvas = cutoutFrame.locator('canvas');
    await cutoutCanvas.evaluate(element => element.scrollIntoView({ block: 'center' }));
    const box = await cutoutCanvas.boundingBox();
    await page.mouse.move(box.x + box.width * .2, box.y + box.height * .2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .8, box.y + box.height * .8);
    await page.mouse.up();
    const readMarks = type => page.evaluate(type => {
        const state = globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.cutout;
        return Object.values(state.drafts).flatMap(draft => draft.sam[type]);
    }, type);
    const [selection] = await readMarks('boxes');
    assert.ok(selection?.start.every(value => Math.abs(value - .2) < .02) &&
        selection.end.every(value => Math.abs(value - .8) < .02), 'SAM3 selection must follow the resized image.');
    await button(markActions, '撤销标记').press('Enter');
    assert.equal((await readMarks('boxes')).length, 0);
    await cutoutEditor.getByRole('tab', { name: '点选', exact: true }).click();
    await checkSamMarkActions(cutoutEditor, '点选');
    await cutoutCanvas.click({ modifiers: ['Shift'] });
    assert.equal((await readMarks('points'))[0]?.negative, true);
    await button(markActions, '清除标记').click();
    assert.equal((await readMarks('points')).length, 0);
    await tab(labels[3]).click();
    await assertSelected(labels[3]);
    const camera = root.locator('[data-widget-key$=":699:camera_preview"]');
    const baseCard = root.locator(':scope > .cnl-expo-camera');
    const baseHeading = button(baseCard, '转视角底图');
    const baseFrame = baseCard.locator('.cnl-expo-reference-frame');
    for (const [width, height, sidebar] of [[800, 720, 312], [1440, 940, 680]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        await checkSectionTitle(baseHeading);
        assert.ok(await baseHeading.evaluate(heading => {
            const card = heading.parentElement;
            const bounds = card.getBoundingClientRect();
            const title = heading.getBoundingClientRect();
            const style = getComputedStyle(heading);
            return card.matches('.cnl-expo-original') && card.firstElementChild === heading &&
                style.borderTopWidth === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
                Math.abs(title.left - bounds.left - 13) <= 1 &&
                Math.abs(bounds.right - title.right - 13) <= 1 &&
                card.scrollWidth <= card.clientWidth + 1;
        }), 'The camera reference heading must sit on the outer shared card.');
        await visible(baseFrame);
        await baseHeading.press('Enter');
        await hidden(baseFrame);
        await visible(camera.locator('canvas').first());
        assert.ok(await baseHeading.evaluate(heading => heading.matches(':focus-visible')));
        await baseHeading.press('Enter');
        await visible(baseFrame);
    }
    const sceneHandle = camera.getByRole('separator', { name: '调整三维预览高度' });
    const scene = camera.locator('[id^="qwen-multiangle-widget-"]');
    await sceneHandle.press('Home');
    await assertHeight(scene, 220);
    await sceneHandle.press('Shift+ArrowDown');
    await assertHeight(scene, 250);
    await camera.hover();
    await hidden(camera.locator('[data-testid="builder-widget-label"]'));
    await checkNativeChrome(page, '新版展厅转视角');
    assert.ok(await button(root, '生成视角').isDisabled(), 'An empty angle input must not run.');
    console.log('PASS UI-LINT-04 展厅新版：四页关联、键盘焦点、双图宽窄布局、生成设置与独立工具。');
    await checkExhibitionMissingEditorAnchors(page, root, tab);
}

async function checkExhibitionMissingEditorAnchors(page, root, tab) {
    const data = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    const marker = data.extra.daelabImageEditingV1;
    const anchorIds = new Set([marker.local, marker.cutout]);
    const readGraph = () => page.evaluate(() => {
        const graph = globalThis.comfyAPI.app.app.rootGraph;
        const marker = graph.extra.daelabImageEditingV1;
        return {
            bases: Object.fromEntries(['local', 'cutout'].map(stage => [
                stage, marker.workspaces[stage].base,
            ])),
            references: Object.fromEntries(['local', 'cutout'].map(stage => [
                stage, graph.getNodeById(marker.sources[stage]).widgets.find(widget => widget.name === 'image').value,
            ])),
        };
    });
    const snapshot = await readGraph();
    data.nodes = data.nodes.filter(node => !anchorIds.has(node.id));
    await openAppMode(page, data);
    assert.ok(await page.evaluate(ids => ids.every(id => !globalThis.comfyAPI.app.app.rootGraph.getNodeById(id)),
        [...anchorIds]), 'This check requires both auxiliary nodes to be absent.');
    await tab('局部修改').click();
    await visible(root.getByRole('heading', { name: '选择修改位置' }));
    await root.locator('.cnl-edit-base-preview input[type="file"]').first().setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    await visible(root.locator('.cnl-edit-base-frame canvas'));
    await tab('元素抠图').click();
    await visible(root.getByRole('tablist', { name: '抠图方式' }));
    await visible(root.locator('.cnl-edit-base-frame canvas'));
    const restored = await readGraph();
    assert.ok(restored.bases.local.filename === uploadedName, 'The independent local editor must still accept an image.');
    assert.deepEqual(restored.bases.cutout, snapshot.bases.cutout, 'The saved cutout image must survive recovery.');
    assert.deepEqual(restored.references, snapshot.references, 'Editor recovery must preserve the build reference images.');
    const clearBase = button(root.locator('.cnl-edit-base-preview').first(), '移除');
    for (const [stageName, label] of [['cutout', '元素抠图'], ['local', '局部修改']]) {
        await tab(label).click();
        await clearBase.press('Enter');
        await hidden(root.locator('.cnl-edit-base-frame canvas'));
        await visible(root.locator('.cnl-edit-base-frame .cnl-reference-empty').filter({ hasText: referenceEmptyText }));
        assert.ok(await clearBase.isDisabled());
        assert.equal((await readGraph()).bases[stageName], null);
    }
    const cleared = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await openAppMode(page, cleared);
    for (const label of ['局部修改', '元素抠图']) {
        await tab(label).click();
        await visible(root.locator('.cnl-edit-base-frame .cnl-reference-empty').filter({ hasText: referenceEmptyText }));
        assert.ok(await clearBase.isDisabled());
    }
    assert.deepEqual((await readGraph()).references, snapshot.references, 'Clearing an editor image must preserve the build references.');
    console.log('PASS 展厅新版：底图辅助节点缺失时，局部修改和元素抠图仍能打开并保留各自的底图。');
}

async function checkEditorModes(page, workflow, editor, polygon) {
    const marker = workflow.extra.daelabImageEditingV1;
    const hasAnchor = workflow.nodes.some(node => node.id === marker.local);
    if (!hasAnchor) assert.equal(marker.kind, 'exhibition', 'The badge editor needs its local node.');
    const target = hasAnchor ? marker.local : marker.sources.local;
    // V2 uses the space source, whose group controller reverts direct mode edits.
    const setMode = async mode => {
        await page.evaluate(({target, hasAnchor, mode}) => {
            const graph = globalThis.comfyAPI.app.app.rootGraph;
            if (hasAnchor) {
                graph.getNodeById(target).mode = mode;
            } else {
                const hierarchy = graph.getNodeById(928).daelabBooleanHierarchyV1;
                if (!hierarchy.setItemValue('48d30b91-fe23-4a5c-b766-904f29b2dd5d', mode === 0)) {
                    throw new Error('The space group did not change.');
                }
            }
        }, {target, hasAnchor, mode});
        await page.waitForFunction(({target, mode}) =>
            globalThis.comfyAPI.app.app.rootGraph.getNodeById(target).mode === mode, {target, mode});
    };
    for (const mode of hasAnchor ? [4, 2] : [4]) {
        await setMode(mode);
        await hidden(editor);
        await setMode(0);
        await visible(editor);
        assert.equal(await polygon.getAttribute('aria-pressed'), 'true');
    }
}

async function checkLocalMaskToolbar(page, workflow, name) {
    await openAppMode(page, workflow);
    const local = stage(page, '局部修改');
    await local.click();
    const editor = page.locator('.cnl-image-editing[data-stage="local"]');
    const bar = editor.locator('.cnl-edit-method-bar');
    const methods = bar.getByRole('group', { name: '遮罩方式' });
    const position = editor.getByRole('group', { name: '位置选择' });
    const editOptions = editor.getByRole('group', { name: '修改方式' });
    const semantic = button(editOptions, '语义描述');
    const replace = button(editOptions, '图片替换');
    const material = button(editOptions, '材质替换');
    const materialList = editor.getByRole('listbox', { name: '替换材质' });
    const materialOptions = materialList.getByRole('option');
    const checkEditSegments = async expectedCount => {
        const metrics = group => group.evaluate(node => {
            const bounds = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            const buttons = [...node.querySelectorAll('button:not([hidden])')];
            const widths = buttons.map(button => button.getBoundingClientRect().width);
            return {
                style: [style.backgroundColor, style.borderRadius, style.columnGap],
                count: buttons.length,
                fits: node.scrollWidth <= node.clientWidth + 1 && buttons.every(button => {
                    const rect = button.getBoundingClientRect();
                    return rect.left >= bounds.left && rect.right <= bounds.right &&
                        getComputedStyle(button).borderInlineStartWidth === '0px' &&
                        Math.abs(rect.width - widths[0]) <= 1;
                }),
                selected: buttons.filter(button => button.getAttribute('aria-pressed') === 'true').length,
            };
        });
        const [target, reference] = await Promise.all([metrics(editOptions), metrics(position)]);
        assert.deepEqual(target.style, reference.style);
        assert.ok(target.fits && target.count === expectedCount && target.selected === 1);
    };
    const color = button(methods, '颜色');
    const polygon = button(methods, '多边形');
    const preview = button(bar, '预览遮罩');
    const brush = editor.getByRole('switch', { name: '补绘画笔' });
    const slider = editor.getByRole('slider', { name: '画笔大小' });
    const canvas = editor.locator('.cnl-edit-base-frame > canvas');
    const pressed = async (control, active) => assert.equal(await control.getAttribute('aria-pressed'), String(active));
    await visible(methods);
    assert.equal(await bar.getByText('遮罩方式', { exact: true }).count(), 0);
    const typography = control => control.evaluate(element => {
        const style = getComputedStyle(element.querySelector('.cnl-edit-button-label') ?? element);
        return {
            width: element.closest('.cnl-edit-drawing-tools')?.getBoundingClientRect().width,
            type: [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight],
        };
    });
    const checkToolbarType = async compact => {
        // Entering a stage can resize the sidebar. Sample the container and its
        // responsive label in the same frame after the layout has painted.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const {width, type} = await typography(brush);
        assert.ok(width > 0, 'Brush requires a visible drawing toolbar.');
        if (compact != null) assert.equal(width < 300, compact, 'Exercise both brush typography breakpoints.');
        const {type: [font, size, weight, line]} = await typography(preview);
        assert.match(font, /DAELab PuHuiTi 3/);
        assert.deepEqual([size, weight, line], ['14px', '500', '21px']);
        assert.deepEqual(type, width < 300
            ? [font, '12px', '500', '18px'] : [font, size, weight, line]);
    };
    await checkToolbarType();
    await editor.locator('.cnl-edit-base-preview:not(.cnl-edit-replacement) input[type="file"]').setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    await visible(canvas);
    const frame = editor.locator('.cnl-edit-base-frame');
    const resize = editor.getByRole('separator', { name: '调整底图预览高度' });
    await resize.press('Home');
    await resize.press('Shift+ArrowDown');
    await assertHeight(frame, 126);
    assert.ok(await canvas.evaluate(node =>
        Math.abs(node.getBoundingClientRect().width / node.getBoundingClientRect().height - node.width / node.height) < .01));

    for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        await visible(generationSettings(editor));
        await checkToolbarType(sidebar === 340);
        await checkEditSegments(3);
        await replace.press('Enter');
        await visible(editor.locator('.cnl-edit-replacement-empty').filter({ hasText: referenceEmptyText }));
        assert.ok(await button(editor, '开始修改').isDisabled());
        await pressed(replace, true);
        assert.ok(await replace.evaluate(node => node.matches(':focus-visible')));
        if (name === '展厅') {
            await visible(material);
            assert.ok(await material.isDisabled(), 'Exhibition material must be unavailable in mask mode.');
            await hidden(materialList);
        } else {
            await material.click();
            await visible(materialList);
            await visible(materialOptions.first());
            await pressed(material, true);
            assert.equal(await materialOptions.first().textContent(), '烤漆');
            assert.equal(await materialOptions.first().getAttribute('aria-selected'), 'true');
            assert.ok(await materialList.evaluate(list => {
                const options = [...list.children];
                const first = options[0].getBoundingClientRect();
                return getComputedStyle(list).overflowX === 'auto' && options.every((option, index) => {
                    const rect = option.getBoundingClientRect();
                    return Math.abs(rect.top - first.top) <= 1 &&
                        getComputedStyle(option).borderTopWidth === '0px' &&
                        (!index || rect.left >= options[index - 1].getBoundingClientRect().right);
                });
            }), 'Material options must form one horizontal rail without individual borders.');
            if (sidebar === 340) {
                const scroll = () => materialList.evaluate(list => list.scrollLeft);
                await materialList.evaluate(list => {
                    if (list.scrollWidth <= list.clientWidth) throw new Error('The narrow material rail must scroll.');
                    list.scrollLeft = 0;
                    list.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
                });
                assert.ok(await scroll() > 0, 'Scrolling backward at the start must wrap to the end.');
                await materialList.evaluate(list => list.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true })));
                assert.equal(await scroll(), 0, 'Scrolling forward at the end must wrap to the start.');
                assert.equal(await materialOptions.first().getAttribute('aria-selected'), 'true');
            }
        }
        await semantic.click();
        await visible(editor.getByRole('textbox', { name: '修改描述' }));
        await readyToEdit(editor);
        await checkEditSegments(3);
        for (const method of [color, polygon]) {
            await method.click();
            const [bounds, choices, previewBox, brushBox] = await Promise.all(
                [bar, methods, preview, brush].map(locator => locator.boundingBox()));
            assert.ok(Math.abs(bounds.x - choices.x) <= 1, 'Mask choices must start at the left edge.');
            assert.ok(Math.abs(bounds.x + bounds.width - previewBox.x - previewBox.width) <= 1 &&
                brushBox.y >= previewBox.y + previewBox.height, 'The brush must sit beneath the mask toolbar.');
            assert.ok(await bar.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
            await hidden(slider);
            await brush.press('Enter');
            assert.equal(await brush.getAttribute('aria-checked'), 'true');
            await visible(slider);
            const [track, activeBrush] = await Promise.all([slider, brush].map(locator => locator.boundingBox()));
            assert.ok(track.x >= activeBrush.x + activeBrush.width &&
                Math.abs(track.y + track.height / 2 - activeBrush.y - activeBrush.height / 2) <= 2,
                'The size slider must align to the right of the brush toggle.');
            await brush.press('Tab');
            assert.ok(await slider.evaluate(element => element.matches(':focus-visible')));
            await brush.press('Enter');
            await hidden(slider);
        }
    }

    const paint = async y => {
        await canvas.evaluate(element => element.scrollIntoView({ block: 'center' }));
        const box = await canvas.boundingBox();
        const x = box.x + box.width * .12;
        const top = box.y + box.height * y;
        assert.ok(await canvas.evaluate((element, [x, y]) => document.elementFromPoint(x, y) === element, [x, top]),
            'The brush stroke must start on the visible canvas.');
        await page.mouse.move(x, top);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * .27, top, { steps: 5 });
        await page.mouse.up();
    };
    await color.click();
    await brush.press('Enter');
    await visible(slider);
    await slider.press('ArrowRight');
    const brushSize = await slider.inputValue();
    await paint(.12);
    await polygon.click();
    assert.equal(await brush.getAttribute('aria-checked'), 'true');
    await paint(.22);
    await preview.click();
    assert.equal(await brush.getAttribute('aria-checked'), 'false');
    const maskPixels = () => canvas.evaluate(element => [.12, .22].map(y =>
        element.getContext('2d').getImageData(element.width * .2, element.height * y, 1, 1).data[2]));
    const [dark, polygonStroke] = await maskPixels();
    assert.ok(dark < polygonStroke, 'The polygon preview must include the polygon brush stroke.');
    await color.click();
    await pressed(preview, true);
    assert.deepEqual(await maskPixels(), [polygonStroke, dark], 'The color preview must include its own brush stroke.');
    await color.press('Escape');
    await pressed(preview, false);
    assert.ok(await preview.evaluate(element => element === document.activeElement));
    await button(editor, '标注').click();
    await checkEditSegments(3);
    await replace.click();
    await pressed(replace, true);
    await visible(editor.locator('.cnl-edit-replacement-empty'));
    if (name === '展厅') {
        await visible(material);
        assert.ok(await material.isDisabled(), 'Exhibition material must be unavailable in annotation mode.');
        await hidden(materialList);
    } else {
        await material.click();
        await visible(materialList);
        await pressed(material, true);
    }
    await semantic.click();
    await pressed(semantic, true);
    await hidden(methods);
    await hidden(preview);
    await hidden(brush);
    assert.equal(await editor.getByText('画笔标注', { exact: true }).count(), 0);
    assert.equal(await editor.getByText('标注方式', { exact: true }).count(), 0);
    await visible(slider);
    const annotationTools = editor.getByRole('group', { name: '画笔设置' });
    const annotationBoxes = await Promise.all([
        slider.boundingBox(), button(annotationTools, '撤销笔画').boundingBox(),
        button(annotationTools, '清除标记').boundingBox(),
    ]);
    const middle = box => box.y + box.height / 2;
    assert.ok(annotationBoxes.every(box => box && Math.abs(middle(box) - middle(annotationBoxes[0])) <= 2),
        'Annotation size, clear and undo must share a row.');
    assert.ok(await annotationTools.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert.equal(await slider.inputValue(), brushSize);
    assert.equal(await bar.getByRole('slider').count(), 0);
    await button(editor, '遮罩').click();
    await polygon.click();

    await checkEditorModes(page, workflow, editor, polygon);
    if (name === '徽章') {
        await material.click();
        await materialOptions.first().press('ArrowLeft');
        assert.equal(await materialOptions.last().getAttribute('aria-selected'), 'true');
        await materialOptions.last().press('ArrowRight');
        assert.equal(await materialOptions.first().getAttribute('aria-selected'), 'true');
        await materialOptions.first().press('ArrowRight');
        assert.equal(await materialOptions.nth(1).getAttribute('aria-selected'), 'true');
        assert.ok(await materialOptions.nth(1).evaluate(node => node.matches(':focus-visible')));
    } else {
        assert.ok(await material.isDisabled());
        await hidden(materialList);
    }
    await replace.click();
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await toggleAppMode(page);
    await hidden(editor);
    await openAppMode(page, saved);
    await local.click();
    await visible(canvas);
    await assertHeight(frame, 126);
    await pressed(polygon, true);
    await pressed(replace, true);
    await visible(editor.locator('.cnl-edit-replacement-empty').filter({ hasText: referenceEmptyText }));
    assert.ok(await button(editor, '开始修改').isDisabled());
    await checkEditSegments(3);
    if (name === '徽章') {
        await material.click();
        assert.equal(await materialOptions.nth(1).getAttribute('aria-selected'), 'true');
        assert.equal(await materialList.locator('[aria-selected="true"]').count(), 1);
    } else {
        assert.ok(await material.isDisabled());
        await hidden(materialList);
    }
    await preview.press('Enter');
    assert.deepEqual(await maskPixels(), [dark, polygonStroke]);
    await color.click();
    assert.deepEqual(await maskPixels(), [polygonStroke, dark]);
    console.log('PASS ' + name + '：遮罩工具栏、键盘焦点、两种补绘预览、节点停用恢复与工作流重载。');
}

async function checkColorGroupList(page, data, name) {
    await openAppMode(page, data);
    const local = stage(page, '局部修改');
    await local.click();
    const editor = page.locator('.cnl-image-editing[data-stage="local"]');
    await button(editor, '遮罩').click();
    await button(editor, '颜色').click();
    const list = editor.getByRole('listbox', { name: '颜色组' });
    const rows = list.getByRole('option');
    await visible(rows.first());
    const count = await rows.count();
    for (let index = count; index < 7; index++) await button(editor, '添加颜色').click();
    assert.equal(await rows.count(), 7);

    for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        assert.ok(await list.evaluate(element => {
            const panel = element.closest('.dae-mask-group-panel');
            return panel && panel.scrollWidth <= panel.clientWidth + 1 && [...element.children].every(option => {
                const bounds = option.getBoundingClientRect();
                return option.matches('.dae-mask-group-row') && option.scrollWidth <= option.clientWidth + 1 &&
                    [...option.querySelectorAll('input')].every(control => {
                        const rect = control.getBoundingClientRect();
                        return rect.left >= bounds.left && rect.right <= bounds.right;
                    });
            });
        }), 'Shared color rows and controls must fit within the panel.');
        assert.ok(await rows.evaluateAll(options => options.every(option => {
            const threshold = option.querySelector('.cnl-value-slider');
            const invert = option.querySelector('.dae-mask-group-invert');
            if (!threshold || !invert) return false;
            const row = option.getBoundingClientRect();
            const track = threshold.getBoundingClientRect();
            const toggle = invert.getBoundingClientRect();
            const style = getComputedStyle(option);
            const sameRow = Math.abs(track.top - toggle.top) < Math.max(track.height, toggle.height);
            const expectedRight = sameRow
                ? toggle.left - Number.parseFloat(style.columnGap || '0')
                : row.right - Number.parseFloat(style.paddingRight) - Number.parseFloat(style.borderRightWidth);
            return Math.abs(track.right - expectedRight) <= 2;
        })), 'Threshold sliders must use the remaining width of each color row.');
    }

    const third = list.getByRole('option', { name: '颜色 3', exact: true });
    const hex = third.getByRole('textbox', { name: '颜色 3十六进制值' });
    const threshold = third.getByRole('slider');
    await rows.nth(1).press('Tab');
    assert.ok(await list.evaluate(element => element.contains(document.activeElement) &&
        document.activeElement.matches(':focus-visible')));
    await hex.fill('#436EAA');
    await hex.press('Enter');
    await threshold.evaluate(control => {
        control.value = '46';
        control.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await threshold.press('ArrowRight');
    assert.equal(await threshold.inputValue(), '47');
    assert.equal(await third.locator('.cnl-value-slider-value').textContent(), '47');
    await threshold.press('Tab');
    await third.getByRole('switch').check();
    assert.equal(await third.getAttribute('aria-selected'), 'true');
    assert.equal(await list.locator('[aria-selected="true"]').count(), 1);
    await rows.last().click({ position: { x: 6, y: 16 } });
    await button(editor, '删除颜色').click();
    assert.equal(await rows.count(), 6);
    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await toggleAppMode(page);
    await hidden(list);
    await openAppMode(page, saved);
    await local.click();
    await visible(third);
    assert.equal(await rows.count(), 6);
    assert.equal(await hex.inputValue(), '#436EAA');
    assert.equal(await threshold.inputValue(), '47');
    assert.ok(await third.getByRole('switch').isChecked());
    await stage(page, '效果图生成').click();
    console.log('PASS ' + name + '：共用颜色组列表、行选中、编辑及重载。');
}

async function checkResultGallery(page, source, badge) {
    const data = structuredClone(source);
    const marker = data.extra.daelabImageEditingV1;
    const fake = name => {
        const filename = (badge ? 'badge-' : 'exhibition-') + name + '.png';
        imageNames.add(filename);
        return { filename, subfolder: 'ui-lint', type: 'output' };
    };
    const build = fake('build'), edit = fake('edit');
    const buildVariants = Array.from({ length: 10 }, (_, index) => fake('build-' + (index + 2)));
    const cutout = badge ? null : fake('cutout');
    const camera = badge ? null : fake('camera');
    marker.buildResults = [build, ...buildVariants];
    const badgeTargets = data.extra.daelabBadgePrototypeV1?.localTargets;
    if (badgeTargets) badgeTargets.results = [];
    marker.workspaces = {
        local: { base: null, drafts: {}, history: [{ id: 'edit', image: edit }] },
        ...(cutout && { cutout: { base: null, drafts: {}, history: [{ id: 'cutout', image: cutout, mode: 'rmbg' }],
            mode: 'sam', model: 'RMBG-2.0' } }),
    };
    if (camera) marker.cameraResults = [camera];
    await openAppMode(page, data);
    const sidebar = page.getByTestId('linear-right-panel');
    const root = page.getByTestId('linear-widgets');
    const left = page.getByTestId('linear-center-panel').getByRole('region', { name: '生成结果' });
    const preview = left.locator('.cnl-app-result-frame img');
    const caption = left.locator('.cnl-app-result-caption');
    const library = left.locator('.cnl-app-result-library');
    const buildStrip = left.getByRole('group', { name: '效果图', exact: true }).locator('.cnl-app-result-strip');
    const titles = await left.locator('.cnl-app-result-group-label').allTextContents();
    assert.deepEqual(titles, badge ? ['效果图', '局部修改图'] : ['效果图', '局部修改图', '抠图结果', '转视角结果']);
    const select = async image => {
        await button(left, '查看 ' + image.filename).click();
        await visible(preview.and(left.getByAltText(image.filename, { exact: true })));
        await preview.evaluate(img => img.decode());
    };
    const checkLeft = async () => {
        const [results, inputs] = await Promise.all([left.boundingBox(), sidebar.boundingBox()]);
        assert.ok(results.x + results.width <= inputs.x + 1 && results.height > 0, 'Results must stay in the left panel.');
        assert.equal(await sidebar.locator('.cnl-app-results').count(), 0);
        assert.ok(await left.evaluate(element => element.scrollWidth <= element.clientWidth + 1 &&
            element.scrollHeight <= element.clientHeight + 1));
        const gallery = await library.boundingBox();
        assert.ok(Math.abs(gallery.y + gallery.height - results.y - results.height) <= 1,
            'The result rows must stay at the bottom of the left panel.');
        assert.ok(await library.evaluate(element => {
            const rows = [...element.children];
            return rows.every((row, index) => {
                const tile = row.querySelector('button img').getBoundingClientRect();
                const prev = rows[index - 1];
                return tile.width === 40 && tile.height === 40 &&
                    (!prev || prev.getBoundingClientRect().bottom <= row.getBoundingClientRect().top + 1);
            });
        }), 'Each category must occupy its own row with 40 px thumbnails.');
    };
    const reference = badge ? root.locator('.badge-base-reference-frame') : root.locator('.cnl-expo-reference-frame').first();
    await checkLeft();
    await select(edit);
    assert.match(await caption.textContent(), /320 × 200 \| 局部修改图 · .*edit\.png$/);
    await preview.dragTo(reference);
    await visible(reference.locator('img[src*="' + edit.filename + '"]'));
    await page.setViewportSize({ width: 960, height: 720 });
    await checkLeft();
    assert.ok(await buildStrip.evaluate(element => element.scrollWidth > element.clientWidth));
    await buildStrip.hover();
    await page.mouse.wheel(0, 260);
    await page.waitForFunction(() => document.querySelector('[data-stage="build"].cnl-app-result-group .cnl-app-result-strip').scrollLeft > 0);
    const editStrip = left.getByRole('group', { name: '局部修改图' }).locator('.cnl-app-result-strip');
    assert.equal(await editStrip.evaluate(element => element.scrollLeft), 0);
    const editButton = button(left, '查看 ' + edit.filename);
    await editButton.press('ArrowLeft');
    assert.equal(await editButton.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('ArrowUp');
    assert.equal(await button(left, '查看 ' + build.filename).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.equal(await button(left, '查看 ' + buildVariants[0].filename).getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('ArrowDown');
    assert.equal(await editButton.getAttribute('aria-pressed'), 'true');
    assert.ok(await editButton.evaluate(element => element === document.activeElement &&
        getComputedStyle(element).outlineStyle === 'dashed'));
    const handle = left.getByRole('separator', { name: '调整结果预览高度' });
    const defaultHeight = Number(await handle.getAttribute('aria-valuenow'));
    await handle.press('ArrowUp');
    assert.ok(Number(await handle.getAttribute('aria-valuenow')) < defaultHeight);
    await handle.dblclick();
    assert.equal(Number(await handle.getAttribute('aria-valuenow')), defaultHeight);
    if (!badge) {
        await page.setViewportSize({ width: 960, height: 480 });
        await checkLeft();
        assert.ok(await library.evaluate(element => element.scrollHeight > element.clientHeight));
        await select(camera);
        assert.ok((await preview.boundingBox()).height >= 96);
        await page.setViewportSize({ width: 960, height: 720 });
    }

    await stage(page, '局部修改').click();
    await checkLeft();
    const base = root.locator('.cnl-edit-base-preview:not(.cnl-edit-replacement)');
    await select(camera ?? build);
    await preview.dragTo(base);
    await visible(base.locator('canvas'));
    const checkInput = (name, image, field = 'base') => page.evaluate(([name, expected, field]) => {
        const state = globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces[name];
        const value = field === 'base' ? state.base : state.drafts[JSON.stringify(state.base)]?.[field];
        return value?.filename === expected && value.type === 'output';
    }, [name, image.filename, field]);
    assert.ok(await checkInput('local', camera ?? build));
    await button(root, '图片替换').click();
    await select(cutout ?? edit);
    await preview.dragTo(root.locator('.cnl-edit-replacement-empty').filter({ hasText: referenceEmptyText }));
    await visible(root.locator('.cnl-edit-replacement-preview img'));
    assert.ok(await checkInput('local', cutout ?? edit, 'replacement'));

    if (!badge) {
        await stage(page, '元素抠图').click();
        await checkLeft();
        await select(edit);
        await preview.dragTo(base);
        await visible(base.locator('canvas'));
        assert.ok(await checkInput('cutout', edit));
        await stage(page, '转视角').click();
        await checkLeft();
        await select(build);
        const target = root.locator('.cnl-expo-camera .cnl-expo-reference-frame');
        await preview.dragTo(target);
        await visible(target.locator('img[src*="' + build.filename + '"]'));
    }

    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await page.getByRole('button', { name: /^(进入节点图|Enter Node Graph|Graph Mode)$/ }).click();
    await hidden(left);
    await openAppMode(page, saved);
    await checkLeft();
    await visible(button(left, '查看 ' + edit.filename));
    await visible(reference.locator('img[src*="' + edit.filename + '"]'));
    assert.ok(await checkInput('local', camera ?? build));
    if (!badge) {
        await stage(page, '转视角').click();
        await visible(root.locator('.cnl-expo-camera .cnl-expo-reference-frame img[src*="' + build.filename + '"]'));
        await stage(page, '效果图生成').click();
    }
    console.log('PASS ' + (badge ? '徽章' : '展厅') + '：结果分行、独立滚动、键盘切换、拖放替换和工作流重载。');
}

async function checkCameraPreviewSync(page) {
    const data = readWorkflow(v2WorkflowPath);
    await openAppMode(page, data);
    await page.evaluate(() => {
        const graph = globalThis.comfyAPI.app.app.rootGraph;
        const camera = graph.getNodeById(graph.extra.daelabExhibitionUiV1.pages.camera.camera);
        const widget = camera.widgets.find(item => item.name === 'camera_preview');
        const setPreview = widget.setPreviewImage.bind(widget);
        globalThis.cnlCameraPreviewCalls = [];
        widget.setPreviewImage = url => {
            globalThis.cnlCameraPreviewCalls.push(url);
            setPreview(url);
        };
    });
    await stage(page, '转视角').click();
    const card = page.locator('.cnl-expo-camera');
    await visible(card);
    const upload = card.locator('input[type="file"]');
    await upload.setInputFiles({ name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image) });
    await visible(card.locator('img[src*="' + uploadedName + '"]'));
    const calls = () => page.evaluate(() => globalThis.cnlCameraPreviewCalls);
    const afterUpload = await calls();
    assert.ok(afterUpload.at(-1)?.includes(uploadedName));
    await button(card, '移除').click();
    await hidden(card.locator('img[src*="' + uploadedName + '"]'));
    assert.equal((await calls()).at(-1), null);
    await stage(page, '效果图生成').click();
    await stage(page, '转视角').click();
    await visible(card);
    assert.equal((await calls()).at(-1), null);
    console.log('PASS 展厅转视角：上传底图立即刷新相机预览，清空与切换阶段同步。');
}

async function checkMaskGestures(page, workflow, name) {
    const local = stage(page, '局部修改');
    await openAppMode(page, workflow, true);
    await local.click();
    const editor = page.locator('.cnl-image-editing[data-stage="local"]');
    const brush = editor.getByRole('switch', {name: '补绘画笔'});
    const eraser = button(editor, '橡皮擦');
    const undo = button(editor, '撤销笔画');
    const polygon = button(editor, '多边形');
    const color = button(editor, '颜色');
    const preview = button(editor, '预览遮罩');
    const canvas = editor.locator('.cnl-edit-base-frame > canvas');
    await editor.locator('.cnl-edit-base-preview:not(.cnl-edit-replacement) input[type="file"]').setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    await visible(canvas);
    await page.setViewportSize(name === '徽章' ? {width:960,height:720} : {width:1440,height:940});
    await resizeSidebar(page, name === '徽章' ? 340 : 680);

    const gesture = async ([x, y], end) => {
        await canvas.evaluate(element => element.scrollIntoView({block: 'center'}));
        const box = await canvas.boundingBox();
        const point = (u, v) => [box.x + box.width * u, box.y + box.height * v];
        await page.mouse.move(...point(x, y));
        await page.mouse.down();
        if (end) await page.mouse.move(...point(...end), {steps: 6});
        await page.mouse.up();
    };
    const draft = () => page.evaluate(() => {
        const workspace = globalThis.comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.workspaces.local;
        return workspace.drafts[JSON.stringify(workspace.base)];
    });
    const blue = () => canvas.evaluate(element =>
        element.getContext('2d').getImageData(element.width * .2, element.height * .22, 1, 1).data[2]);

    await color.click();
    await brush.click();
    await gesture([.1, .22], [.3, .22]);
    await preview.click();
    const painted = await blue();
    await eraser.press('Enter');
    assert.equal(await eraser.getAttribute('aria-pressed'), 'true');
    assert.ok(await eraser.evaluate(control => control.matches(':focus-visible')));
    assert.ok(await editor.locator('.cnl-edit-drawing-tools').evaluate(tools =>
        tools.scrollWidth <= tools.clientWidth + 1));
    await gesture([.1, .22], [.3, .22]);
    await preview.click();
    const erased = await blue();
    assert.ok(erased < painted, 'Eraser must remove a previous color brush stroke locally.');
    await undo.click();
    assert.equal(await blue(), painted, 'Undo must restore the pixels removed by the eraser.');

    await preview.click();
    await eraser.click();
    await polygon.click();
    await button(editor, '重置多边形').click();
    const original = (await draft()).polygon;
    await gesture([.1, .1]);
    assert.deepEqual((await draft()).polygon, original, 'An outside click must not add a point.');
    await gesture([.5, .62]);
    const inserted = (await draft()).polygon;
    assert.equal(inserted.length, original.length + 1, 'An edge click must insert a vertex.');
    await gesture([.5, .49], [.56, .55]);
    const moved = (await draft()).polygon;
    assert.equal(moved.length, inserted.length, 'An interior drag must retain the vertex count.');
    assert.ok(moved.every(([x, y], i) => Math.abs(x - inserted[i][0] - .06) < .01 &&
        Math.abs(y - inserted[i][1] - .06) < .01), 'Every vertex must move by the same offset.');

    await eraser.click();
    await gesture([.56, .55]);
    const savedDraft = await draft();
    assert.equal(savedDraft.strokes.polygon.at(-1).erase, true);
    const pixels = await page.evaluate(async ({draft, image}) => {
        const path = '/extensions/ComfyUI-DAELab-Custom-Nodes-Library/image_editing_selection.mjs';
        const {createSelectionEditor} = await import(path);
        const source = new Image();
        source.src = 'data:image/svg+xml,' + encodeURIComponent(image);
        await source.decode();
        const canvas = document.createElement('canvas');
        const instance = createSelectionEditor(canvas, {update() {}, sample() {}});
        instance.setImage(source);
        instance.setView(draft, 'mask-preview', .018);
        try {
            const {mask} = instance.exports();
            const output = mask.getContext('2d');
            return [[.56, .55], [.56, .58]].map(([x, y]) =>
                output.getImageData(mask.width * x, mask.height * y, 1, 1).data[0]);
        } finally {
            instance.dispose();
        }
    }, {draft: savedDraft, image});
    assert.deepEqual(pixels, [0, 255], 'Export must contain a black erased pixel and a white adjacent selected pixel.');

    const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
    await toggleAppMode(page);
    await openAppMode(page, saved, true);
    await local.click();
    await visible(canvas);
    assert.deepEqual((await draft()).polygon, moved);
    assert.deepEqual((await draft()).strokes, savedDraft.strokes);
    console.log('PASS ' + name + '：遮罩擦除、撤销、边缘加点、内部拖动、二值导出及保存重载。');
}



async function checkReplacementTabs(page, data, kind) {
    await openAppMode(page, data, true);
    const local = stage(page, '局部修改');
    await local.click();
    const editor = page.locator('.cnl-image-editing[data-stage="local"]');
    const group = editor.getByRole('group', { name: '修改方式' });
    const semantic = button(group, '语义描述');
    const replace = button(group, '图片替换');
    const material = button(group, '材质替换');
    const materials = editor.getByRole('listbox', { name: '替换材质' });
    const silver = materials.getByRole('option', { name: '亚银', exact: true });
    const positions = editor.getByRole('group', { name: '位置选择' });
    await editor.locator('.cnl-edit-base-preview:not(.cnl-edit-replacement) input[type="file"]').setInputFiles({
        name: uploadedName, mimeType: 'image/png', buffer: Buffer.from(image),
    });
    await visible(editor.locator('.cnl-edit-base-frame > canvas'));
    for (const [width, height, sidebar] of [[1440, 940, 620], [960, 720, 340]]) {
        await page.setViewportSize({ width, height });
        await resizeSidebar(page, sidebar);
        for (const position of ['遮罩', '标注']) {
            await button(positions, position).click();
            await visible(material);
            assert.equal(await material.isDisabled(), kind === '展厅');
            assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
            await replace.press('Enter');
            await visible(editor.locator('.cnl-edit-replacement-empty'));
            assert.equal(await replace.getAttribute('aria-pressed'), 'true');
            assert.ok(await replace.evaluate(el => el.matches(':focus-visible')));
            if (kind === '徽章') {
                await material.click();
                await visible(materials);
                await silver.click();
                assert.equal(await silver.getAttribute('aria-selected'), 'true');
            } else {
                await hidden(materials);
            }
            await semantic.click();
            await visible(editor.getByRole('textbox', { name: '修改描述' }));
            await readyToEdit(editor);
            assert.equal(await semantic.getAttribute('aria-pressed'), 'true');
        }
    }
    if (kind === '徽章') {
        await material.click();
        const saved = await page.evaluate(() => globalThis.comfyAPI.app.app.rootGraph.serialize());
        await openAppMode(page, saved, true);
        await local.click();
        await visible(materials);
        assert.equal(await material.getAttribute('aria-pressed'), 'true');
        assert.equal(await silver.getAttribute('aria-selected'), 'true');
        await readyToEdit(editor);
    }
    console.log('PASS local material tabs, keyboard, wide/narrow, and annotation: ' + kind);
}

async function lint() {
    const browser = await chromium.launch({ headless: true });
    const pageErrors = [];
    try {
        let submissions = 0;
        const routeRequest = route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== base.origin) return route.abort();
            if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
                if (/^\/(?:api\/)?settings(?:\/|$)/.test(url.pathname)) {
                    return route.fulfill({ json: {} });
                }
                // Recovery uses POST even for reads. Blocking the read disables
                // editing and would make every missing-image assertion pass.
                if (request.method() === 'POST' && /^\/(?:api\/)?daelab\/cnl\/edit-recovery$/.test(url.pathname)
                    && request.postDataJSON().action === 'read') return route.continue();
                if (request.method() === 'POST' && url.pathname.endsWith('/upload/image')) {
                    return route.fulfill({ json: { name: uploadedName, subfolder: '', type: 'input' } });
                }
                if (url.pathname.endsWith('/prompt')) submissions++;
                return route.abort();
            }
            if (url.pathname.endsWith('/view') && imageNames.has(url.searchParams.get('filename'))) {
                return route.fulfill({ contentType: 'image/svg+xml', body: image });
            }
            return route.continue();
        };
        async function openTestPage() {
            const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
            page.on('pageerror', error => pageErrors.push(error.stack || error.message));
            await page.route('**/*', routeRequest);
            await page.goto(base.href);
            return page;
        }
        const page = await openTestPage();
        if (process.argv.includes('--camera-preview')) {
            await checkCameraPreviewSync(page);
            assert.equal(submissions, 0, 'Camera preview must not attempt generation.');
            return;
        }
        if (process.argv.includes('--results')) {
            await checkResultGallery(page, readWorkflow(v2WorkflowPath), false);
            await checkResultGallery(page, badgeWorkflow, true);
            assert.equal(submissions, 0, 'Result UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--color-list')) {
            await checkColorGroupList(page, readWorkflow(v2WorkflowPath), '展厅');
            await checkColorGroupList(page, badgeWorkflow, '徽章');
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--replacement-tabs')) {
            await checkReplacementTabs(page, readWorkflow(v2WorkflowPath), '展厅');
            await checkReplacementTabs(await openTestPage(), badgeWorkflow, '徽章');
            assert.equal(submissions, 0, 'Tab checks must not attempt generation.');
            return;
        }
        if (process.argv.includes('--mask-gestures')) {
            await checkMaskGestures(page, readWorkflow(v2WorkflowPath), '展厅');
            await checkMaskGestures(page, badgeWorkflow, '徽章');
            assert.equal(submissions, 0, 'Mask gestures must not attempt generation.');
            return;
        }
        if (process.argv.includes('--mask-toolbar')) {
            await checkLocalMaskToolbar(page, workflow, '展厅');
            await checkLocalMaskToolbar(await openTestPage(), readWorkflow(v2WorkflowPath), '展厅');
            await checkLocalMaskToolbar(page, badgeWorkflow, '徽章');
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--v2')) {
            await checkExhibitionV2(page);
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--theme-reopen')) {
            const saved = await checkThemeReopen(page, readWorkflow(v2WorkflowPath));
            await checkThemeReopen(await openTestPage(), saved);
            console.log('PASS 展厅主题模板：关闭、重新开启、折叠展开、切换应用模式及保存重载。');
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--badge-tabs')) {
            await openAppMode(page, badgeWorkflow);
            await checkBadgeStageTabs(page);
            await checkBadgeImageRemoval(page);
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--build-menu')) {
            for (const [name, data] of [['展厅', workflow], ['徽章', badgeWorkflow]]) {
                await openAppMode(page, data);
                await stage(page, '效果图生成').click();
                for (const [width, height, sidebar] of [[1440, 940, 680], [960, 720, 340]]) {
                    await page.setViewportSize({ width, height });
                    await resizeSidebar(page, sidebar);
                    await checkBuildCardOrder(page.getByTestId('linear-widgets'));
                }
                console.log('PASS ' + name + '：默认状态、配置选单、宽窄视口、键盘焦点和关闭。');
            }
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        if (process.argv.includes('--badge')) {
            await checkBadge(page);
            assert.equal(submissions, 0, 'UI lint must not attempt generation.');
            return;
        }
        await openAppMode(page, workflow);
        await checkCopy(page, '展厅');

        const root = page.getByTestId('linear-widgets');
        const row = suffix => root.locator('[data-widget-key$="' + suffix + '"]');
        const preview = row(':735:image').locator('img[data-testid="drop-zone-media"]');
        const methods = root.getByRole('group', { name: '元素分割方式' });
        const advanced = button(root, '高级设置');
        const sam = row(':741:sam3_complex_collector');
        const rmbg = row(':851:model');
        const samSetting = row(':737:precision');
        const rmbgSetting = row(':851:sensitivity');
        const feature = button(root, '元素参考');
        const choose = name => methods.getByText(name, { exact: true }).click();
        const settings = () => page.evaluate(() => [737, 748, 749, 851].map(id => {
            const graph = globalThis.comfyAPI.app.app.rootGraph;
            return graph.getNodeById(id).widgets.map(widget => [widget.name, widget.value]);
        }));
        const initialSettings = await settings();

        await visible(feature);
        await checkReferenceControls(page, root.locator('.cnl-expo-original'), true);
        await checkFeatureSelection(root);
        await hidden(methods);
        await hidden(sam);
        await hidden(rmbg);
        await feature.click();
        await visible(methods);
        await page.waitForFunction(() => document.querySelector('[data-cnl-expo-row="element-image"] img')?.naturalWidth > 0);
        await resizeSidebar(page, 680);
        await checkPreview(preview, methods, 510, Infinity);
        await checkNativeChrome(page, '元素参考');
        assert.ok((await preview.boundingBox()).y < (await methods.boundingBox()).y,
            'Put the reference image before the segmentation method.');

        for (const [name, main, other, setting, otherSetting] of [
            ['SAM3', sam, rmbg, samSetting, rmbgSetting],
            ['RMBG', rmbg, sam, rmbgSetting, samSetting],
        ]) {
            await choose(name);
            await visible(main);
            await hidden(other);
            await visible(advanced);
            await checkPreview(preview, methods, 510, Infinity);
            await checkNativeChrome(page, name);
            assert.ok((await methods.boundingBox()).y < (await main.boundingBox()).y &&
                (await main.boundingBox()).y < (await advanced.boundingBox()).y,
            'Place ' + name + ' controls between the method and advanced settings.');
            assert.equal(await advanced.getAttribute('aria-expanded'), 'false', name + ' advanced settings must start collapsed.');
            await hidden(setting);
            await hidden(otherSetting);
            if (name === 'SAM3') await page.waitForFunction(() =>
                [...document.querySelectorAll('[data-cnl-expo-row="element-core"] canvas')].some(canvas =>
                    canvas.getBoundingClientRect().width > 0 && canvas.width === 320 && canvas.height === 200));
            await advanced.click();
            await visible(setting);
            await hidden(otherSetting);
            await checkNativeChrome(page, name + '高级设置');
        }

        await choose('SAM3');
        await visible(samSetting);
        await hidden(rmbgSetting);
        await choose('不分割');
        for (const target of [sam, rmbg, advanced, samSetting, rmbgSetting]) await hidden(target);
        assert.deepEqual(await settings(), initialSettings, 'Switching and expanding must preserve parameter values.');
        await page.setViewportSize({ width: 960, height: 720 });
        await resizeSidebar(page, 340);
        await checkPreview(preview, methods, 1, 370);
        assert.ok(await methods.evaluate(group => group.scrollWidth <= group.clientWidth + 1),
            'Segmentation controls must fit the narrow sidebar.');
        console.log('PASS UI-LINT-01: Element Reference modes, advanced disclosure and full-width preview in wide and narrow sidebars.');
        await checkTypography(page, '展厅');
        await checkExhibitionLayoutRecovery(page);
        await checkExhibitionCards(page);
        await checkExhibitionStages(page);
        await toggleAppMode(page);
        await checkBadge(page);
        if (configuredV2Workflow || existsSync(v2WorkflowPath)) {
            await checkExhibitionV2(page);
        } else {
            console.log('SKIP UI-LINT-04 新版展厅：设置 CNL_EXHIBITION_V2_WORKFLOW 后可运行四页检查。');
        }
        assert.equal(submissions, 0, 'UI lint must not attempt generation.');
    } finally {
        await browser.close();
        assert.deepEqual(pageErrors, [], 'Uncaught exceptions in ComfyUI.');
    }
}

module.exports = {openAppMode, stage, button, visible, resizeSidebar};

if (require.main === module) lint().catch(error => {
    console.error('FAIL App Mode UI lint:', error);
    process.exitCode = 1;
});
