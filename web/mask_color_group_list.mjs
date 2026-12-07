import { bindCompactGroupSelection, createCompactColorControl, createCompactThresholdControl } from './compact_color_group_controls.mjs';
import { createIconButton, LIST_EDITOR_ICONS } from './list_editor_controls.mjs?v=20260901-1';

export function styleMaskGroupPanel(panel) {
    panel.classList.add('dae-mask-group-panel');
    const id = 'dae-mask-group-list-style';
    if (!document.getElementById(id)) {
        const link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.href = new URL('./mask_color_group_list.css?v=20261208-threshold-fill', import.meta.url).href;
        document.head.append(link);
    }
}

export function createMaskGroupToolbar({ addLabel, removeLabel, onAdd, onRemove }) {
    const element = document.createElement('div');
    element.className = 'dae-mask-group-toolbar';
    const add = createIconButton(LIST_EDITOR_ICONS.addRoot, addLabel, onAdd);
    const remove = createIconButton(LIST_EDITOR_ICONS.remove, removeLabel, onRemove);
    add.className = remove.className = 'dae-mask-group-action';
    element.append(add, remove);
    return { element, update(addDisabled, removeDisabled) {
        add.disabled = addDisabled;
        remove.disabled = removeDisabled;
    } };
}

export function createMaskGroupList(label) {
    const list = document.createElement('div');
    list.className = 'dae-mask-group-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', label);
    return list;
}

export function createMaskGroupRow({ id, group, name, invertLabel, invertName = invertLabel, select, update, getCurrentColor }) {
    const row = document.createElement('div');
    row.className = 'dae-mask-group-row';
    row.dataset.colorGroupId = id;
    row.tabIndex = 0;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-label', name);
    bindCompactGroupSelection(row, select);

    const first = document.createElement('div');
    first.className = 'dae-mask-group-fields';
    const label = document.createElement('span');
    label.textContent = name;
    const color = createCompactColorControl({
        color: group.color, label: name, getCurrentColor,
        onCommit: value => update({ color: value })?.color,
    });
    const threshold = createCompactThresholdControl({
        threshold: group.threshold,
        onCommit: value => update({ threshold: value })?.threshold,
    });
    first.append(label, color, threshold);

    const second = document.createElement('div');
    second.className = 'dae-mask-group-invert-row';
    const hint = document.createElement('span');
    hint.textContent = '蒙版';
    const invert = document.createElement('label');
    invert.className = 'dae-mask-group-invert';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('role', 'switch');
    checkbox.setAttribute('aria-label', invertName);
    checkbox.checked = Boolean(group.invert);
    checkbox.addEventListener('change', () => {
        const updated = update({ invert: checkbox.checked });
        if (updated) checkbox.checked = Boolean(updated.invert);
    });
    const caption = document.createElement('span');
    caption.textContent = invertLabel;
    invert.append(checkbox, caption);
    second.append(hint, invert);

    row.append(first, second);
    return { row, picker: color.querySelector('[type=color]') };
}
