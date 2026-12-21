// Isolated Desktop only. Replace every browser prompt with a 32px CPU graph.
const { chromium } = require('playwright');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { openAppMode } = require('./exhibition_element_ui_lint.cjs');

const url = new URL(process.env.COMFY_URL);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && url.port && url.port !== '8000');
const host = url.origin;
const journal = '/daelab/cnl/edit-recovery';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, message) {
    const end = Date.now() + 30000;
    while (Date.now() < end) {
        if (await check()) return;
        await wait(80);
    }
    throw Error(message);
}
async function call(endpoint, body, expected = 200) {
    const response = await fetch(host + endpoint, {
        method:body ? 'POST' : 'GET', redirect:'error',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    });
    assert.equal(response.status, expected, endpoint);
    return response.json();
}

function template(kind) {
    const badge = kind === 'badge';
    const file = (badge ? '徽章设计' : '展厅空间') + '立体效果图生成系统.json';
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../user/default/workflows', file), 'utf8'));
    data.id = randomUUID();
    if (badge) {
        const m = data.extra.daelabBadgePrototypeV1;
        m.promptOnly = true;
        m.buildPrompt = 'Blue circle';
        m.generation.build.count = 1;
    } else {
        const flags = data.nodes.find(n => n.id === 928);
        const items = JSON.parse(flags.widgets_values[0]);
        for (const item of items) item.value = false;
        flags.properties.boolean_list_items = items;
        flags.widgets_values_named.config_json = flags.widgets_values[0] = JSON.stringify(items);
        const prompt = data.nodes.find(n => n.id === 790);
        prompt.widgets_values_named.base_prompt = prompt.widgets_values[4] = 'Empty room';
    }
    return data;
}

async function exercise(browser, kind) {
    const output = kind === 'badge' ? '113' : '1067';
    const file = 'workflows/receipt-' + randomUUID() + '.json';
    const graph = template(kind);
    const scope = ['file:' + file, 'build', kind];
    const read = async () => (await call(journal, {action:'read', scope})).task;
    const context = await browser.newContext({viewport:{width:1440, height:960}, serviceWorkers:'block'});
    const attempts = [], claims = [], errors = [];
    let conflicts = 0;
    const button = p => p.locator('.cnl-generation-panel[data-generation-stage="build"] .cnl-generation-submit:visible').first();
    const launch = async () => {
        const p = await context.newPage();
        p.on('pageerror', e => errors.push(e.message));
        await p.goto(host);
        await openAppMode(p, graph, true, file);
        await button(p).waitFor({state:'visible'});
        await until(() => button(p).isEnabled(), 'Generation is disabled');
        return p;
    };
    try {
        const saved = await fetch(host + '/api/userdata/' + encodeURIComponent(file) + '?overwrite=false', {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(graph), redirect:'error',
        });
        assert.ok(saved.ok, 'Cannot create a disposable workflow');
        context.on('response', response => {
            if (response.status() === 409 && new URL(response.url()).pathname.endsWith(journal) &&
                response.request().postDataJSON()?.action === 'build_claim') conflicts++;
        });
        await context.route('**/*', async route => {
            const req = route.request(), u = new URL(req.url());
            if (u.origin !== host) return route.abort();
            const endpoint = u.pathname.replace(/^\/api\//, '/');
            if (['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.continue();
            if (req.method() !== 'POST') return route.abort();
            if (endpoint === journal) {
                const body = req.postDataJSON();
                if (body.action === 'build_claim') claims.push(body);
                return route.continue();
            }
            if (endpoint !== '/prompt') return route.abort();
            // Never forward an original model, metadata, user credential or prompt.
            try {
                const original = req.postDataJSON();
                const id = original.extra_data.extra_pnginfo.workflow.daelabBuildIntent;
                assert.ok(id && original.prompt[output]);
                attempts.push(id);
                assert.equal(attempts.length, 1);
                await until(() => conflicts === 1, 'Second window must be rejected before native submission');
                const payload = {
                    prompt:{
                        '1':{class_type:'EmptyImage', inputs:{width:32, height:32, batch_size:1, color:0x224466}},
                        [output]:{class_type:'SaveImage', inputs:{images:['1', 0], filename_prefix:'receipt-' + id}},
                    },
                    extra_data:{extra_pnginfo:{workflow:{daelabBuildIntent:id}}},
                };
                assert.equal((await call('/prompt', payload)).prompt_id, id);
                await call('/prompt', payload, 400);
            } catch (error) { errors.push(error.message); }
            return route.abort('connectionreset');
        });
        const tabs = await Promise.all([launch(), launch()]);
        await Promise.all(tabs.map(p => button(p).click()));
        await until(async () => errors.length || (await read())?.phase === 'complete', 'Missing recovered completion');
        assert.deepEqual(errors, []);
        assert.equal(attempts.length, 1);
        assert.equal(claims.length, 2);
        assert.equal(conflicts, 1);
        for (const claim of claims) assert.deepEqual(claim.scope, scope);
        const [id] = attempts;
        const task = await read();
        assert.equal(task.promptId, id);
        const entry = (await call('/history/' + id))[id];
        assert.equal(entry.status.status_str, 'success');
        assert.equal(entry.prompt[3].extra_pnginfo.workflow.daelabBuildIntent, undefined);
        const images = entry.outputs[output].images;
        assert.equal(images.length, 1);
        assert.ok(images[0].filename.startsWith('receipt-' + id));
        await until(async () => (await Promise.all(tabs.map(p => p.evaluate(name =>
            comfyAPI.app.app.rootGraph.extra.daelabImageEditingV1.buildResults?.some(r => r.filename === name),
        images[0].filename)))).filter(Boolean).length === 1, 'Output must appear in the submitting tab only');
        assert.deepEqual(errors, []);
        console.log(kind, 'PASS two tabs, one dispatch, rejected replay, recovered result');
    } finally {
        await context.close();
    }
}

async function main() {
    const browser = await chromium.launch();
    try {
        for (const kind of ['badge', 'exhibition']) await exercise(browser, kind);
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
