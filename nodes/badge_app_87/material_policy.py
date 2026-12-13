"""Content-owned material policies. Never consumed by region geometry."""
import json
from .prompt_assembler import CONTENT, join, render

def generation_policy(config):
    catalog = json.loads((CONTENT / 'material_execution.json').read_text(encoding='utf-8'))
    material = config.get('material_id','baked_enamel')
    material = catalog.get('aliases',{}).get(material,material)
    default, override = catalog['default'], catalog['materials'].get(material,{})
    result = {**default, **override}
    for key in ('optical_constraints', 'validation'):
        result[key] = {**default.get(key, {}), **override.get(key, {})}
    return result

def material_config(config):
    result = dict(config or {})
    result['color_policy'] = generation_policy(result)['color_policy']
    return result


def bind_region_mask_transport(inputs, mask, config, graph=None, name=None):
    """Send opaque locator geometry instead of an alpha inpainting mask.

    Alpha masks from the current image model can become black holes and can
    affect pixels outside the requested region. The locator image keeps the
    original surface visible while defining the same geometry for the model.
    """
    from .intrinsic_guide import Badge87IntrinsicGuide

    base = inputs['model.images.image_1']
    locator_color = generation_policy(config).get('locator_color', '#ff2f8f')
    if graph is None:
        inputs['model.images.image_2'] = Badge87IntrinsicGuide().prepare(base, mask, locator_color)[0]
    else:
        inputs['model.images.image_2'] = graph.node(
            'DAELAB.Badge87IntrinsicGuideV1',
            id=f'{name}_locator_guide',
            image=base,
            mask=mask,
            color=locator_color,
        ).out(0)
    if config.get('color_policy') != 'material_intrinsic':
        inputs['prompt'] = join(render('references/region_locator'), inputs['prompt'], separator='\n')
        return

    from . import node as legacy

    material_id, _ = legacy.resolve_material(legacy.load_materials(), config.get('material_id', 'baked_enamel'))
    color = legacy.load_materials()[material_id]['intrinsic_color_hex']
    if graph is None:
        inputs['model.images.image_1'] = Badge87IntrinsicGuide().prepare(base, mask, color)[0]
    else:
        inputs['model.images.image_1'] = graph.node(
            'DAELAB.Badge87IntrinsicGuideV1',
            id=f'{name}_intrinsic_guide',
            image=base,
            mask=mask,
            color=color,
        ).out(0)
    inputs['prompt'] = join(render('references/intrinsic_locator'), inputs['prompt'], separator='\n')
