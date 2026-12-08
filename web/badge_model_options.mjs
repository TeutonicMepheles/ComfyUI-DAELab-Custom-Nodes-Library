export const BADGE_APP_MODE_EXCLUDED_MODELS = Object.freeze([
    'gpt-image-2.6-flare',
]);

const excluded = new Set(BADGE_APP_MODE_EXCLUDED_MODELS);

function modelId(access, value) {
    return access?.aliases?.[value] ?? value;
}

export function badgeAppModeAccess(access) {
    if (!access) return access;
    const models = (access.models ?? []).filter(model => !excluded.has(model.id));
    const unavailable = { ...access.unavailable };
    for (const id of excluded) {
        if (access.aliases?.[id] === id || (access.models ?? []).some(model => model.id === id)) {
            unavailable[id] = '徽章 App Mode 不提供 GPT-Image-2.6 Flare。';
        }
    }
    const defaultModel = excluded.has(modelId(access, access.defaultModel))
        ? models[0]?.id ?? null
        : access.defaultModel;
    return {
        ...access,
        models,
        defaultModel,
        unavailable,
        error: models.length ? access.error : access.error || '此阶段没有可用模型。',
    };
}

export function badgeAppModeSelectionRemoved(access, value) {
    return value != null && excluded.has(modelId(access, value));
}
