import { drawBrushStrokes } from './badge_selection_render.mjs';
import { ensurePolygon } from './image_editing_model.mjs?v=20261119-local-edit';
import { attachImageColorLoupe, COLOR_SAMPLE_CURSOR } from './image_color_loupe.mjs?v=20261127-card-proportions';

const MARK = '#ff3555';
const vertexRadius = 10;
const edgeRadius = 6;
const isMaskBrush = tool => tool === 'brush' || tool === 'eraser';

function polygonEdge(points, at, width, height) {
    let hit;
    let distance = edgeRadius;
    for (let index = 0; index < points.length; index++) {
        const [x, y] = points[index];
        const [u, v] = points[(index + 1) % points.length];
        const dx = (u - x) * width, dy = (v - y) * height;
        const projection = ((at[0] - x) * width * dx + (at[1] - y) * height * dy) / (dx * dx + dy * dy || 1);
        const factor = Math.max(0, Math.min(1, projection));
        const point = [x + (u - x) * factor, y + (v - y) * factor];
        const next = Math.hypot((at[0] - point[0]) * width, (at[1] - point[1]) * height);
        if (next <= distance) {
            hit = {index, point};
            distance = next;
        }
    }
    return hit;
}

function containsPoint(points, [x, y]) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [a, b] = points[i], [c, d] = points[j];
        if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside;
    }
    return inside;
}

function translatePolygon(points, dx, dy) {
    const xs = points.map(([x]) => x);
    const ys = points.map(([,y]) => y);
    dx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
    dy = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
    return points.map(([x, y]) => [x + dx, y + dy]);
}

function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function trace(ctx, points, width, height) {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x * width, y * height);
}

function drawStroke(ctx, stroke, width, height, color) {
    ctx.fillStyle = ctx.strokeStyle = color;
    drawBrushStrokes(ctx, [{diameter:stroke.size,points:stroke.points.map(([x,y])=>({x,y}))}], width, height);
}

export function createSelectionEditor(canvas, { update, sample }) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const events = new AbortController();
    canvas.style.setProperty('--cnl-color-sample-cursor',COLOR_SAMPLE_CURSOR);
    const brushOutline = document.createElement('span');
    brushOutline.className = 'cnl-edit-brush-outline';
    brushOutline.hidden = true;
    brushOutline.setAttribute('aria-hidden', 'true');
    canvas.after(brushOutline);
    let image, draft, tool, editing, colorMask, colorSignature;
    let brushSize = .018;
    const commit = () => { draw(); update(); };
    const loupe = attachImageColorLoupe(canvas,event=>image && tool==='sample' ? readPixel(event) : null);

    function hideBrushOutline() {
        brushOutline.hidden = true;
    }

    function showBrushOutline(event) {
        if (!image || (!isMaskBrush(tool) && tool !== 'annotation') || event.pointerType === 'touch') {
            hideBrushOutline();
            return;
        }
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height || event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) {
            hideBrushOutline();
            return;
        }
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        const diameter = (editing?.stroke?.size ?? brushSize) * Math.min(canvas.width, canvas.height);
        brushOutline.style.left = canvas.offsetLeft + (event.clientX - rect.left) * width / rect.width + 'px';
        brushOutline.style.top = canvas.offsetTop + (event.clientY - rect.top) * height / rect.height + 'px';
        brushOutline.style.width = diameter * width / canvas.width + 'px';
        brushOutline.style.height = diameter * height / canvas.height + 'px';
        brushOutline.hidden = false;
    }

    const layers = new Map();
    let frame = 0, damage;
    function scratch(name, width, height) {
        let layer = layers.get(name);
        if (!layer || width !== layer.width || height !== layer.height) {
            layer = makeCanvas(width,height); layers.set(name,layer);
        }
        return layer;
    }
    function schedule(region) {
        if (!frame) damage = region;
        else if (!region || !damage) damage = null;
        else damage = [Math.min(damage[0],region[0]),Math.min(damage[1],region[1]),
            Math.max(damage[2],region[2]),Math.max(damage[3],region[3])];
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(damage); damage = null; });
    }
    function clip(target, bounds) {
        if (bounds) { target.beginPath(); target.rect(bounds[0],bounds[1],bounds[2]-bounds[0],bounds[3]-bounds[1]); target.clip(); }
    }
    function mask(bounds, exporting = false) {
        const { width, height } = canvas;
        const selection = exporting ? makeCanvas(width,height) : scratch("mask",width,height);
        const sc = selection.getContext('2d', { willReadFrequently: true });
        sc.save(); clip(sc,bounds); sc.clearRect(0,0,width,height);
        if (draft.maskKind === 'color') {
            const signature = JSON.stringify(draft.colors);
            if (colorSignature !== signature || !colorMask) {
                colorSignature = signature;
                const colorContext = makeCanvas(width, height).getContext('2d', { willReadFrequently: true });
                colorContext.drawImage(image, 0, 0, width, height);
                const pixels = colorContext.getImageData(0, 0, width, height);
                const groups = draft.colors.map(({color, threshold, invert}) => [
                    Number.parseInt(color.slice(1,3),16), Number.parseInt(color.slice(3,5),16),
                    Number.parseInt(color.slice(5,7),16), threshold ** 2, Boolean(invert),
                ]);
                for (let i = 0; i < pixels.data.length; i += 4) {
                    const r = pixels.data[i], g = pixels.data[i+1], b = pixels.data[i+2];
                    pixels.data[i+3] = groups.some(([x,y,z,t,invert]) => (((x-r)**2 + (y-g)**2 + (z-b)**2 <= t) !== invert)) ? 255 : 0;
                    pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = 255;
                }
                colorMask = pixels;
            }
            if (bounds) sc.putImageData(colorMask,0,0,bounds[0],bounds[1],bounds[2]-bounds[0],bounds[3]-bounds[1]);
            else sc.putImageData(colorMask,0,0);
        } else {
            sc.fillStyle = 'white';
            for (const points of [editing?.polygon ?? draft.polygon, ...(draft.extraPolygons ?? [])]) {
                if (!points || points.length < 3) continue;
                trace(sc, points, width, height);
                sc.closePath();
                sc.fill();
            }
        }
        const strokes = draft.strokes[draft.maskKind];
        const pending = editing?.kind === 'stroke' && isMaskBrush(tool) ? [editing.stroke] : [];
        for (const stroke of [...strokes, ...pending]) {
            sc.globalCompositeOperation = stroke.erase === true ? 'destination-out' : 'source-over';
            drawStroke(sc, stroke, width, height, 'white');
        }
        sc.restore();
        if (exporting) {
            const pixels = sc.getImageData(0,0,width,height);
            for (let i=3; i<pixels.data.length; i+=4) pixels.data[i] = pixels.data[i]>=128 ? 255 : 0;
            sc.putImageData(pixels,0,0);
        }
        return selection;
    }

    function overlay(selection, target, opacity, bounds) {
        const {width, height} = selection;
        const color = scratch("color",width,height);
        const cc = color.getContext('2d');
        cc.save(); clip(cc,bounds); cc.clearRect(0,0,width,height);
        cc.drawImage(selection, 0, 0);
        cc.globalCompositeOperation = 'source-in';
        cc.fillStyle = MARK;
        cc.fillRect(0, 0, width, height);
        cc.restore();
        target.save();
        target.globalAlpha = opacity;
        target.drawImage(color, 0, 0);
        target.restore();
    }

    function previewMask(selection) {
        const {width, height} = selection;
        const shade = makeCanvas(width, height);
        const dark = shade.getContext('2d');
        dark.fillStyle = 'rgba(0, 0, 0, .58)';
        dark.fillRect(0, 0, width, height);
        dark.globalCompositeOperation = 'destination-out';
        dark.drawImage(selection, 0, 0);
        ctx.drawImage(shade, 0, 0);
    }

    function drawSAM() {
        const {width,height} = canvas;
        for (const {start,end,negative} of [...draft.sam.boxes, ...(editing?.kind === 'box' ? [editing.box] : [])]) {
            ctx.strokeStyle = negative ? MARK : '#36ccae';
            ctx.lineWidth = Math.max(3, width / 200);
            ctx.strokeRect(start[0]*width, start[1]*height, (end[0]-start[0])*width, (end[1]-start[1])*height);
        }
        if (draft.sam.mode !== 'interactive') return;
        for (const {at,negative} of draft.sam.points) {
            ctx.fillStyle = negative ? MARK : '#36ccae';
            ctx.beginPath(); ctx.arc(at[0]*width, at[1]*height, Math.max(4,width/120),0,2*Math.PI); ctx.fill();
        }
    }

    function draw(bounds) {
        if (!image || !draft) return;
        ctx.save(); clip(ctx,bounds);
        try { paint(bounds); } finally { ctx.restore(); }
    }
    function paint(bounds) {
        const { width, height } = canvas;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0);
        if (tool === 'preview' || tool === 'sample') return;
        if (tool === 'sam') { drawSAM(); return; }
        if (draft.position === 'annotation') {
            for (const stroke of draft.strokes.annotation) drawStroke(ctx, stroke, width, height, MARK);
            if (editing?.kind === 'stroke') drawStroke(ctx, editing.stroke, width, height, MARK);
            return;
        }
        const selection = mask(bounds);
        if (tool === 'mask-preview') {
            previewMask(selection);
            return;
        }
        overlay(selection, ctx, .55, bounds);
        if (draft.maskKind === 'polygon') {
            const rect = canvas.getBoundingClientRect();
            const radius = Math.max(3, 4 * width / Math.max(rect.width, 1));
            for (const [x, y] of editing?.polygon ?? draft.polygon ?? []) {
                ctx.fillStyle = '#fff';
                ctx.beginPath(); ctx.arc(x*width,y*height,radius,0,2*Math.PI); ctx.fill();
            }
        }
    }

    function coordinates(event) {
        const rect = canvas.getBoundingClientRect();
        const unit = (value, origin, size) => Math.max(0, Math.min(1, (value-origin)/Math.max(1,size)));
        return [unit(event.clientX, rect.left, rect.width), unit(event.clientY, rect.top, rect.height)];
    }

    function readPixel(event) {
        const [u,v] = coordinates(event);
        const x = Math.min(canvas.width-1,Math.floor(u*canvas.width));
        const y = Math.min(canvas.height-1,Math.floor(v*canvas.height));
        const [red,green,blue] = ctx.getImageData(x,y,1,1).data;
        return {x,y,value:'#'+[red,green,blue].map(n=>n.toString(16).padStart(2,'0')).join('')};
    }

    function vertex(at) {
        const rect = canvas.getBoundingClientRect();
        return draft.polygon?.findIndex(([x,y]) => Math.hypot((x-at[0])*rect.width, (y-at[1])*rect.height) <= vertexRadius) ?? -1;
    }

    function begin(event) {
        if (editing || !image || !draft || ['preview','mask-preview','none'].includes(tool) || ![0,2].includes(event.button)) return;
        event.preventDefault();
        if (tool === 'sample') {
            sample(readPixel(event).value);
            return;
        }
        const at = coordinates(event);
        if (tool === 'sam') {
            const negative = event.shiftKey || event.button === 2;
            if (draft.sam.mode === 'interactive') { draft.sam.points.push({at,negative}); commit(); return; }
            if (negative) return;
            editing = { kind:'box', box:{start:at,end:at,negative:false} };
        } else if (isMaskBrush(tool) || draft.position === 'annotation') {
            if (event.button !== 0) return;
            const stroke = {points:[at],size:brushSize};
            if (tool === 'eraser') stroke.erase = true;
            editing = {kind:'stroke', stroke};
        } else if (tool === 'polygon') {
            const index = vertex(at);
            if (event.button === 2) {
                if (index >= 0 && draft.polygon.length > 3) { draft.polygon.splice(index,1); commit(); }
                return;
            }
            ensurePolygon(draft);
            const points = draft.polygon;
            const polygon = points.map(point => [...point]);
            const rect = canvas.getBoundingClientRect();
            const edge = index < 0 && polygonEdge(points, at, rect.width, rect.height);
            if (index >= 0) {
                editing = {kind:'vertex', index, polygon};
            } else if (edge) {
                polygon.splice(edge.index + 1, 0, edge.point);
                editing = {kind:'vertex', index:edge.index + 1, polygon};
            } else if (containsPoint(points, at)) {
                editing = {kind:'polygon', start:at, points, polygon};
            } else return;
        } else return;
        editing.pointer = event.pointerId;
        canvas.setPointerCapture?.(event.pointerId);
        draw();
    }

    function move(event) {
        showBrushOutline(event);
        if (editing?.pointer !== event.pointerId) return;
        const at = coordinates(event);
        if (editing.kind === 'stroke') {
            const previous = editing.stroke.points.at(-1);
            if (Math.hypot(at[0]-previous[0],at[1]-previous[1]) < .002) return;
            editing.stroke.points.push(at);
            const pad = Math.ceil(editing.stroke.size * Math.min(canvas.width, canvas.height) + 3);
            schedule([Math.floor(Math.min(at[0],previous[0])*canvas.width)-pad, Math.floor(Math.min(at[1],previous[1])*canvas.height)-pad,
                Math.ceil(Math.max(at[0],previous[0])*canvas.width)+pad, Math.ceil(Math.max(at[1],previous[1])*canvas.height)+pad]);
            return;
        } else if (editing.kind === 'vertex') editing.polygon[editing.index] = at;
        else if (editing.kind === 'polygon') {
            editing.polygon = translatePolygon(editing.points, at[0] - editing.start[0], at[1] - editing.start[1]);
        } else editing.box.end = at;
        schedule(null);
    }

    function end(event) {
        if (editing?.pointer !== event.pointerId) return;
        if (event.type !== 'pointerup') {
            editing = null;
            hideBrushOutline();
            draw();
            return;
        }
        if (editing.kind === 'stroke') {
            const kind = draft.position === 'annotation' ? 'annotation' : draft.maskKind;
            draft.strokes[kind].push(editing.stroke);
        } else if (editing.polygon) {
            draft.polygon = editing.polygon;
        } else if (editing.kind === 'box') {
            const {start,end} = editing.box;
            if (Math.abs(start[0]-end[0]) >= .005 && Math.abs(start[1]-end[1]) >= .005) draft.sam.boxes.push(editing.box);
        }
        editing = null;
        commit();
    }

    for (const [name,callback] of [
        ['pointerdown',begin],['pointermove',move],['pointerup',end],
        ['pointerenter',showBrushOutline],['pointerleave',hideBrushOutline],
        ['pointercancel',end],['lostpointercapture',end],['contextmenu',event=>event.preventDefault()],
    ]) canvas.addEventListener(name,callback,{signal:events.signal});

    const resize = new ResizeObserver(() => {
        hideBrushOutline();
        draw();
    });
    resize.observe(canvas);

    return {
        draw,
        setImage(next) {
            hideBrushOutline();
            loupe.hide();
            editing = null;
            image = next;
            colorMask = null;
            if (next) {
                canvas.width = next.naturalWidth;
                canvas.height = next.naturalHeight;
                canvas.style.setProperty('--cnl-preview-aspect', canvas.width / canvas.height);
                draw();
            }
        },
        setView(next, nextTool, size) {
            if (draft !== next || tool !== nextTool) editing = null;
            if (tool !== nextTool || brushSize !== size) hideBrushOutline();
            if (nextTool !== 'sample') loupe.hide();
            draft = next;
            tool = nextTool;
            brushSize = size;
            draw();
        },
        exports() {
            const {width,height} = canvas;
            if (!image) throw new Error('请先载入底图。');
            const guide = makeCanvas(width,height);
            const gc = guide.getContext('2d');
            gc.drawImage(image,0,0);
            if (draft.position === 'annotation') {
                if (!draft.strokes.annotation.length) throw new Error('请先在图中圈注要修改的对象。');
                for (const line of draft.strokes.annotation) drawStroke(gc,line,width,height,MARK);
                return {guide,width,height};
            }
            const selection = mask(null,true);
            overlay(selection,gc,.70);
            const sc = selection.getContext('2d', {willReadFrequently:true});
            const data = sc.getImageData(0,0,width,height);
            let selected = false;
            for (let i=0; i<data.data.length; i+=4) {
                const value = data.data[i+3] >= 128 ? 255 : 0;
                selected ||= value === 255;
                data.data[i] = data.data[i+1] = data.data[i+2] = value;
                data.data[i+3] = 255;
            }
            if (!selected) throw new Error('当前遮罩没有选中像素。');
            sc.putImageData(data,0,0);
            return {mask:selection, guide,width,height};
        },
        dispose() { if(frame) cancelAnimationFrame(frame); layers.clear(); events.abort(); resize.disconnect(); brushOutline.remove(); loupe.dispose(); },
    };
}
