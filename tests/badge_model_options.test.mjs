import test from 'node:test';
import assert from 'node:assert/strict';
import {
    badgeAppModeAccess,
    badgeAppModeSelectionRemoved,
} from '../web/badge_model_options.mjs';
import { accessModelReason, findAccessModel } from '../web/model_access.mjs';

const models = [
    { id: 'gpt-image-2.5-flare', label: 'GPT-Image-2.5 Flare' },
    { id: 'gpt-image-2.5-sunburst', label: 'GPT-Image-2.5 Sunburst' },
    { id: 'gpt-image-2.6-flare', label: 'GPT-Image-2.6 Flare' },
    { id: 'gpt-image-2', label: 'GPT-Image-2' },
];
const aliases = Object.fromEntries(models.flatMap(model => [
    [model.id, model.id],
    [model.label, model.id],
]));

test('badge App Mode omits only GPT-Image-2.6 Flare', () => {
    const filtered = badgeAppModeAccess({
        models, aliases, unavailable: {}, defaultModel: 'gpt-image-2.5-sunburst', error: '',
    });
    assert.deepEqual(filtered.models.map(model => model.id), [
        'gpt-image-2.5-flare',
        'gpt-image-2.5-sunburst',
        'gpt-image-2',
    ]);
    assert.equal(findAccessModel(filtered, 'GPT-Image-2.5 Flare').id, 'gpt-image-2.5-flare');
    assert.equal(findAccessModel(filtered, 'GPT-Image-2.6 Flare'), undefined);
    assert.match(accessModelReason(filtered, 'gpt-image-2.6-flare'), /不提供 GPT-Image-2.6 Flare/);
});

test('a removed default and saved selection migrate to the next available model', () => {
    const access = {
        models, aliases, unavailable: {}, defaultModel: 'gpt-image-2.6-flare', error: '',
    };
    const filtered = badgeAppModeAccess(access);
    assert.equal(filtered.defaultModel, 'gpt-image-2.5-flare');
    assert.equal(badgeAppModeSelectionRemoved(access, 'gpt-image-2.6-flare'), true);
    assert.equal(badgeAppModeSelectionRemoved(access, 'GPT-Image-2.6 Flare'), true);
    assert.equal(badgeAppModeSelectionRemoved(access, 'gpt-image-2.5-flare'), false);
});
