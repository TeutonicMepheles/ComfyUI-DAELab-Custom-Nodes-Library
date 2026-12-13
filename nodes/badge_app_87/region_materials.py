"""Badge 8.7 region masks; reuse the 8.8 execution engine without changing its defaults."""
import math
import json
import re
import numpy as np
import torch
from . import node as legacy, material_crop
from .material_policy import bind_region_mask_transport, generation_policy, material_config
from ..badge_app_88.node import BadgeApp88V1

def validate_groups(config):
    groups = config.get('groups') if isinstance(config, dict) else None
    if not isinstance(groups, list) or not 1 <= len(groups) <= 16:
        raise ValueError('Add 1–16 local material regions.')
    ids = set()
    catalog = legacy.load_materials()
    for group in groups:
        if not isinstance(group, dict):
            raise ValueError('Invalid local material region.')
        group_id = group.get('id')
        if not isinstance(group_id, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', group_id) or group_id in ids:
            raise ValueError('Local material regions need unique stable IDs.')
        ids.add(group_id)
        if not re.fullmatch(r'#[0-9a-fA-F]{6}', str(group.get('color', ''))):
            raise ValueError('Invalid local region color.')
        samples = group.get('samples', [])
        if not isinstance(samples, list) or len(samples) > 15 or any(not re.fullmatch(r'#[0-9a-fA-F]{6}', str(c)) for c in samples):
            raise ValueError('Invalid local region samples.')
        if group.get('material_pending'):
            raise ValueError('Choose a material before executing this region.')
        for key, default, minimum, maximum in [('threshold', 30, 0, 255), ('material_strength', 1, .25, 1.5)]:
            value = group.get(key, default)
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not minimum <= value <= maximum:
                raise ValueError(f'Invalid region {key}.')
        revision = group.get('reroll_revision', 0)
        if type(revision) is not int or not 0 <= revision <= 2147483647:
            raise ValueError('Invalid region reroll revision.')
        material = group.get('material_id')
        if material not in catalog:
            raise ValueError('Unknown local material.')
        policy = group.get('color_policy', 'preserve')
        if policy not in ('preserve', 'material_intrinsic') or (policy == 'material_intrinsic' and material not in ('satin_gold', 'satin_silver')):
            raise ValueError('Unsupported local material color policy.')
    return groups


def prepare(request):
    from .region_geometry import color_seeds, resolve, definition
    from .prompts import material_strength_prompt
    if request.get('stage') != 'local':
        raise ValueError('Region materials require local selection.')
    single = request.get('edit_mode') == 'material'
    if single:
        config = dict(request.get('material', {}), id='manual', color='#808080')
        config['material_id'], _ = legacy.resolve_material(legacy.load_materials(), config.get('material_id','baked_enamel'))
        groups = [material_config(config)]
    else:
        groups = [material_config(group) for group in validate_groups(request.get('local_regions'))]
    target = legacy.load_source(request['image'])
    if request.get('interaction_revision') == 2:
        request.update(width=target.shape[1], height=target.shape[0])
    base_request = {**request, 'edit_mode':'semantic', 'prompt':legacy.render('tasks/region_prepare')}
    if not single:
        base_request['colors'] = {'groups':[{'color':'#808080','threshold':255}]}
    prepared = legacy.prepare(base_request)
    source = legacy.load_source(request['color_map']) if request.get('use_map') else target
    if request.get('selection') == 'polygon':
        # Existing brush/Polygon rasterizer owns explicit boundaries.
        seed_mask = prepared['mask'][0].numpy() > .5
        fitted = legacy.contain(target, legacy.dimensions(request), False, 0)
        geometry = resolve(fitted, np.where(seed_mask,0,-1).astype(np.int16),1,
                           request.get('region_geometry'), expand=False)
    else:
        seed_groups = request.get('colors', {}).get('groups', []) if single else groups
        assigned = color_seeds(source, target[...,3]>127, seed_groups,
                               'nearest' if single else request['local_regions'].get('overlap_policy','error'))
        if single:
            assigned[assigned >= 0] = 0
        geometry = resolve(target, assigned, len(groups), request.get('region_geometry'))
    regions, definitions = [], {}
    # Only the target-sized local path owns crop resolution. Older requests
    # with explicit output dimensions keep their existing transport.
    crop = request.get('interaction_revision') == 2 and legacy.selected_model(request) == 'gpt-image-2.5-sunburst'
    for index, group in enumerate(groups):
        region = geometry['regions'][index]
        mask = legacy.tensor(legacy.contain(region['mask'].astype(np.uint8)*255, legacy.dimensions(request), True, 0))
        if int((mask > .5).sum()) < 16:
            raise ValueError(f'Region {index+1} ({group["id"]}) is empty or below 16 pixels; adjust its color or tolerance.')
        # Coverage must be derived on the final canvas, never resized independently.
        fitted_definition = definition(mask[0].numpy() > .5)
        definitions[group['id']] = fitted_definition
        group['crop_material'] = crop
        group['crop_xywh'] = ','.join(map(str, material_crop.box(mask))) if crop else ''
        if crop:
            group['crop_diagnostics'] = {}
            group['crop_locator'], selection = material_crop.guide(prepared['base'], mask)
            prompt = material_crop.prompt(group['material_id'], selection)
        elif generation_policy(group).get('transport') == 'opaque_locator_image':
            prompt = legacy.opaque_material_prompt(group['material_id'])
        else:
            prompt = material_strength_prompt(legacy.masked_prompt(legacy.material_prompt(group)),group.get('material_strength',1))
            prompt = legacy.join(prompt,legacy.render('constraints/region_boundary'))
        if not crop and request.get('sampling_policy') == 'target_only':
            prompt = legacy.join(prompt, legacy.render('constraints/local_repair_88'))
        regions.append((mask, prompt, group))
    prepared['regions'] = regions
    prepared['mask'] = torch.stack([mask for mask,_,_ in regions]).amax(dim=0)
    prepared['manual_region'] = request.get('selection') == 'polygon'
    prepared['region_geometry'] = geometry
    prepared['region_definitions'] = definitions
    return prepared



class Badge87RegionExecutor(BadgeApp88V1):
    workflow_version = '8.7'

    def execute_panel_mask(self, request):
        """The independent badge panel supplies a user-drawn binary mask directly."""
        from comfy_execution.graph_utils import GraphBuilder
        from .region_geometry import definition

        if (request.get('apply') is not True or request.get('count') != 1
                or request.get('model') != 'gpt-image-2.5-sunburst'
                or request.get('quality') not in ('low', 'medium', 'high')):
            raise ValueError('Invalid masked material request.')
        material = request['material_id']
        base = legacy.tensor(legacy.load_source(request['image'])[..., :3].copy())
        mask = torch.from_numpy(legacy.load_source(request['panel_mask_v1'])[..., 0] > 127)[None].float()
        if mask.shape != base.shape[:3]:
            raise ValueError('Material mask and image dimensions must match.')
        locator, location = material_crop.guide(base, mask)
        text = material_crop.prompt(material, location)
        if request.get('additional_text'):
            text = legacy.join(text, request['additional_text'])
        inputs = {'model': self.generation_model(request), 'prompt': text, 'model.images.image_1': base,
                  'model.quality': request['quality'], 'model.background': 'opaque',
                  'n': 1, 'seed': request['seed']}
        graph = GraphBuilder()
        report = {'stage': 'local', 'model': inputs['model'], 'selected_pixels': int(mask.sum()),
                  'size': [base.shape[2], base.shape[1]], 'model_calls': 1}
        config = material_config({'id': 'panel', 'material_id': material, 'crop_material': True,
                                  'crop_xywh': ','.join(map(str, material_crop.box(mask))),
                                  'crop_diagnostics': {}})
        candidate = material_crop.generate(graph, 'material_panel', inputs, mask, material, report,
                                           locator=locator, diagnostics=config['crop_diagnostics'])
        graph.node('SaveImage', id='raw_panel', images=config['crop_diagnostics']['model_original'],
                   filename_prefix=f'DAELab/LocalEditCandidates/{material}')
        prepared = {'base': base, 'support': mask,
                    'region_definitions': {'panel': definition(mask[0].numpy() > .5)}}
        final = self.finish_region(graph, 'panel', request, config, prepared, base, candidate, mask)
        return {'result': (final, json.dumps(report)), 'expand': graph.finalize(),
                'ui': {'badge87_report': [report]}}

    def prepare_regions(self, request):
        return prepare(request)

    def generation_model(self, request):
        return legacy.selected_model(request)

    def bind_region_mask(self, inputs, mask, config, graph=None, name=None):
        if self.mask_transport(config) != 'opaque_locator_image':
            return super().bind_region_mask(inputs, mask, config)
        return bind_region_mask_transport(inputs, mask, config, graph=graph, name=name)


    def mask_transport(self, config):
        from .material_policy import generation_policy
        return 'crop_selection_reference' if config.get('crop_material') else generation_policy(config)['transport']

    def finish_reference(self, prepared):
        # The target already contains its approved colors. A second image generation
        # after masked material editing can redraw the texture and selected geometry.
        # Keep the optical color constraint and exact mask composite instead.
        return None

    def constraint_options(self, config=None):
        from .material_policy import generation_policy
        policy = generation_policy(config or {})
        options = dict(policy.get('optical_constraints', {}))
        if policy['color_policy'] == 'preserve':
            options['source_hue_optics'] = True
        if config and config.get('crop_material'):
            options['material_crop_xywh'] = config['crop_xywh']
        return options

    def inspect_region(self, graph, key, request, config, base, raw, corrected, composite, mask):
        from .material_policy import generation_policy
        policy = {**generation_policy(config).get('validation', {}), 'material_id': config['material_id']}
        return graph.node('DAELAB.Badge87MaterialDiagnosticsV1', id=f'diagnostics_{key}',
                          base=base, raw=raw, corrected=corrected, composite=composite, mask=mask,
                          policy_json=json.dumps(policy), save_stages=request.get('diagnostics') is True,
                          **(config['crop_diagnostics'] if config['crop_material'] else {})).out(0)

    def geometry_report(self, prepared):
        g = prepared['region_geometry']
        return {'effective_prompt':str(prepared['regions'][0][1]), 'region_geometry': {'version':g['version'], 'fingerprint':g['fingerprint'],
                                   'regions':g['stats'], 'generation_context':'selection_crop' if prepared['regions'][0][2].get('crop_material') else 'full_target_image',
                                   'mode':'manual' if prepared.get('manual_region') else 'bounded_structure_completion'}}

    def geometry_fingerprint(self, prepared):
        return prepared['region_geometry']['fingerprint']

    def composite_region(self, graph, key, prepared, current, candidate, mask, config):
        coverage = torch.from_numpy(prepared['region_definitions'][config['id']]['coverage']).unsqueeze(0)
        candidate = graph.node('DAELAB.Badge87BoundaryCompositeV1', id=f'boundary_{key}',
                              original=prepared['base'], previous_master=current, edit_candidate=candidate,
                              edit_mask=mask, coverage=coverage).out(0)
        return super().composite_region(graph,key,prepared,current,candidate,mask,config)
