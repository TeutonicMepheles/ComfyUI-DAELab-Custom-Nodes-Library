import { bindCreativeField } from './vendor/generation-ui-shared/creative_field.mjs';

export function createValueSlider({ label, min, max, step = 1, value, format = String }) {
    const styleId = 'cnl-value-slider-style';
    if (!document.getElementById(styleId)) {
        const stylesheet = document.createElement('link');
        stylesheet.id = styleId;
        stylesheet.rel = 'stylesheet';
        stylesheet.href = new URL('./value_slider.css?v=centered-thumb', import.meta.url).href;
        document.head.append(stylesheet);
    }

    const element = document.createElement('label');
    element.className = 'cnl-value-slider';
    const caption = document.createElement('span');
    caption.textContent = label;
    const readout = document.createElement('span');
    readout.className = 'cnl-value-slider-value';
    readout.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = value;
    input.setAttribute('aria-label', label);
    element.append(caption, readout, input);

    function refresh() {
        const start = Number(input.min);
        const end = Number(input.max);
        const current = input.valueAsNumber;
        element.style.setProperty('--cnl-slider-fill', (end > start ? (current - start) * 100 / (end - start) : 0) + '%');
        const text = format(current);
        readout.textContent = text;
        if (text !== String(current)) input.setAttribute('aria-valuetext', text);
        else input.removeAttribute('aria-valuetext');
    }

    const release = bindCreativeField(input);
    function onKeyDown(event) {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
            event.stopPropagation();
        }
    }
    input.addEventListener('keydown', onKeyDown);
    input.addEventListener('input', refresh);
    input.addEventListener('change', refresh);
    refresh();
    return { element, input, refresh, dispose() {
        release();
        input.removeEventListener('keydown', onKeyDown);
        input.removeEventListener('input', refresh);
        input.removeEventListener('change', refresh);
    } };
}
