import { bindCreativeButton } from './vendor/generation-ui-shared/creative_button.mjs';
import { bindCreativeField } from './vendor/generation-ui-shared/creative_field.mjs';

function loadStyles() {
    const href = new URL('./app_feature_list.css', import.meta.url).href;
    if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(link => link.href === href)) return;
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = href;
    document.head.append(style);
}

export function featureAfterToggle(current, key, checked, expandable = true) {
    if (checked && expandable) return key;
    return !checked && current === key ? null : current;
}

export function createFeatureRow({ label, expandable, controls, onToggle, onDisclosure }) {
    loadStyles();
    const row = document.createElement('div');
    row.className = 'cnl-feature-row';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'cnl-feature-switch';
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', label + '启用');
    toggle.onchange = () => onToggle(toggle.checked);
    const title = document.createElement(expandable ? 'button' : 'span');
    title.className = 'cnl-feature-title';
    title.textContent = label;
    const releaseToggle = bindCreativeField(toggle);
    let releaseTitle;
    if (expandable) {
        title.type = 'button';
        if (controls) title.setAttribute('aria-controls', controls);
        title.onclick = () => onDisclosure(title.getAttribute('aria-expanded') !== 'true');
        const chevron = document.createElement('span');
        chevron.className = 'cnl-feature-chevron';
        chevron.setAttribute('aria-hidden', 'true');
        title.append(chevron);
        releaseTitle = bindCreativeButton(title);
        row.append(toggle, title);
    } else {
        const wrapper = document.createElement('label');
        wrapper.className = 'cnl-feature-label';
        wrapper.append(toggle, title);
        row.append(wrapper);
    }

    return {
        element: row,
        update({ checked, expanded, available = true }) {
            toggle.checked = checked;
            const disabled = !checked || !available;
            row.toggleAttribute('data-disabled', disabled);
            if (expandable) {
                title.disabled = disabled;
                const state = String(!disabled && expanded);
                if (title.getAttribute('aria-expanded') !== state) title.setAttribute('aria-expanded', state);
            }
        },
        dispose() {
            releaseToggle();
            releaseTitle?.();
        },
    };
}
