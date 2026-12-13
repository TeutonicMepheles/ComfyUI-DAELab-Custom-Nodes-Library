"""Local 8.7 Sunburst edits use an aligned crop, selection map and UI material sample."""
import colorsys
import math
from pathlib import Path

import numpy as np
import torch
from PIL import Image

from ..gpt_image2_material_prompt.node import MATERIAL_THUMB_DIR, load_materials
from . import node as legacy
from .prompt_assembler import describe, manifest, render


def _tone(rgb):
    hue, saturation, value = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
    if saturation < .12:
        return 'near-white' if value > .83 else 'gray' if value > .24 else 'near-black'
    names = ('red', 'orange', 'yellow', 'yellow-green', 'green', 'green-turquoise',
             'turquoise', 'blue-cyan', 'blue', 'violet', 'magenta', 'pink')
    return names[round(hue * len(names)) % len(names)]


def guide(base, mask):
    """Keep the exact source selection and dim the rest to monochrome."""
    x, y, width, height = box(mask)
    source = base[:, y:y+height, x:x+width, :3]
    selected = mask[:, y:y+height, x:x+width] > .5
    rgb = (source[selected].median(0).values * 255).round().int().tolist()
    gray = (source * source.new_tensor([.2126, .7152, .0722])).sum(-1, keepdim=True) * .22
    locator = torch.where(selected[..., None], source, gray)
    _, ys, xs = torch.where(selected)
    sample = '#' + ''.join(f'{c:02X}' for c in rgb)
    return locator, render('references/material_location', tone=_tone(rgb), color=sample,
                           left=round(int(xs.min()) * 100 / width), right=round((int(xs.max())+1) * 100 / width),
                           top=round(int(ys.min()) * 100 / height), bottom=round((int(ys.max())+1) * 100 / height))


def prompt(material_id, selection):
    if material_id not in manifest()['materials']:
        raise ValueError('Unknown local badge material.')
    return render('references/material_crop', selection=selection, surface=render(f'materials/{material_id}/crop'))


def box(mask):
    """Cover the whole selection, even on panoramas and canvases smaller than the crop."""
    if mask.ndim != 3 or mask.shape[0] != 1:
        raise ValueError('Expected a single local selection.')
    _, h, w = mask.shape
    ys, xs = np.nonzero(mask[0].cpu().numpy() > .5)
    if not len(xs):
        raise ValueError('Empty local material selection.')
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    extent = max(x1 - x0, y1 - y0)
    side = max(extent, min(w, h, max(256, math.ceil(1.6 * extent))))
    width, height = min(w, side), min(h, side)
    x = min(w - width, max(0, (x0 + x1 - width) // 2))
    y = min(h - height, max(0, (y0 + y1 - height) // 2))
    return x, y, width, height


def output_size(width, height):
    # The local model capability excludes auto. Avoid upscaling long, narrow
    # selections from 1024 when their source canvas already contains more detail.
    edge = 2048 if max(width, height) > 1024 else 1024
    if width == height:
        return f'{edge}x{edge}', edge, edge
    ratio = min(3., max(width, height) / min(width, height))
    if ratio > 1.5:
        edge = 2048
    short = max(math.ceil(edge / 48), round(edge / ratio / 16)) * 16
    return ('Custom', edge, short) if width > height else ('Custom', short, edge)


def reference(material_id):
    filename = Path(load_materials()[material_id]['thumbnail']).name
    path = MATERIAL_THUMB_DIR / filename
    with Image.open(path) as image:
        return torch.from_numpy(np.array(image.convert('RGB'), dtype=np.float32))[None] / 255.


def generate(graph, name, inputs, mask, material_id, report, *, locator, diagnostics=None):
    x, y, width, height = box(mask)
    base = inputs['model.images.image_1']
    captured = graph.node('ImageCrop', id=f'{name}_crop', image=base,
                          x=x, y=y, width=width, height=height).out(0)
    text = inputs['prompt']
    size, out_w, out_h = output_size(width, height)
    payload = {**inputs, 'prompt': str(text), 'model.size': size,
               'model.custom_width': out_w, 'model.custom_height': out_h,
               'model.images.image_1': captured,
               'model.images.image_2': locator,
               'model.images.image_3': reference(material_id)}
    report.setdefault('prompt_calls', []).append({
        'call': name, **describe(text), 'release': 'badge87-local-crop-v2',
        'crop_xywh': [x, y, width, height], 'material_id': material_id,
    })
    raw = legacy.image_node(graph, name, payload, stage='local').out(0)
    if diagnostics is not None:
        diagnostics['model_original'] = raw
    restored = graph.node('ImageScale', id=f'{name}_scale', image=raw,
                          width=width, height=height, upscale_method='lanczos', crop='disabled').out(0)
    return graph.node('ImageCompositeMasked', id=f'{name}_restore', destination=base, source=restored,
                      x=x, y=y, resize_source=False).out(0)
