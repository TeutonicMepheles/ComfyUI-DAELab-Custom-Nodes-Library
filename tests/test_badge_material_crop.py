"""Sunburst local crop transport and protected-context registration."""
import importlib
import json
import sys
import types
import unittest
from unittest.mock import patch

import cv2
import numpy as np
import torch

import test_badge_local_regions_87 as fixture

crop = fixture.R.material_crop
target = importlib.import_module('badge88_test_package.nodes.badge_app_88.target_only')
strict = importlib.import_module('badge88_test_package.nodes.badge_strict_material.node')
transfer = importlib.import_module('badge88_test_package.nodes.badge_strict_material.optical_transfer')


class MaterialCropTests(unittest.TestCase):
    def test_box_keeps_all_pixels_at_borders_and_on_wide_canvases(self):
        for h, w, index in [(640, 640, (0, 0)), (320, 1280, (319, 1279)), (30, 40, (29, 0))]:
            mask = torch.zeros((1, h, w))
            mask[(0, *index)] = 1
            mask[:, 0:8, 0:12] = 1
            x, y, width, height = crop.box(mask)
            self.assertGreaterEqual(min(x, y), 0)
            self.assertLessEqual(x + width, w)
            self.assertLessEqual(y + height, h)
            self.assertEqual(mask[:, y:y+height, x:x+width].sum(), mask.sum())
        with self.assertRaises(ValueError):
            crop.box(torch.zeros(1, 64, 64))

    def test_model_dimensions_fit_local_capability(self):
        for w, h in [(482, 482), (1960, 1960), (100, 128), (1280, 320), (304, 900)]:
            size, width, height = crop.output_size(w, h)
            self.assertNotEqual(size, 'auto')
            self.assertEqual((width % 16, height % 16), (0, 0))
            self.assertGreaterEqual(width * height, 655360)
            self.assertLessEqual(max(width, height), 3 * min(width, height))
            self.assertGreaterEqual(max(width, height), max(w, h))

    def test_actual_target_only_workflow_shares_local_transport_and_links_previous_master(self):
        fx = fixture.Badge87RegionsTests()
        request = fx.request()
        request.update(model='gpt-image-2.5-sunburst', workflow_version='8.8')
        nodes = {}
        class Graph:
            def node(self, kind, id=None, **inputs):
                nodes[id] = (kind, inputs)
                return types.SimpleNamespace(out=lambda index: [id, index])

            def finalize(self):
                return nodes

        module = types.ModuleType('comfy_execution.graph_utils')
        module.GraphBuilder = Graph
        app = target.BadgeApp88TargetOnlyV1()
        with patch.dict(sys.modules, {'comfy_execution.graph_utils': module}), patch.object(
                fixture.R.legacy, 'load_source', return_value=fx.source()):
            preview = app.execute(json.dumps(request))['ui']['badge87_report'][0]
            self.assertFalse(nodes)
            self.assertEqual(preview['workflow_version'], '8.8')
            self.assertEqual(preview['regions'][0]['selection_transport'], 'crop_selection_reference')
            request.update(apply=True, preview_token=preview['preview_token'])
            report = app.execute(json.dumps(request))['ui']['badge87_report'][0]

        self.assertEqual(report['model_calls'], 2)
        self.assertEqual(nodes['material_0_b_crop'][1]['image'], ['diagnostics_0_a', 0])
        for key, record in zip(['0_a', '0_b'], report['prompt_calls']):
            name = 'material_' + key
            kind, model = nodes[name]
            self.assertEqual(kind, 'OpenAIGPTImageNodeV2')
            self.assertEqual(model['prompt'], record['text'])
            self.assertNotIn('model.mask', model)
            self.assertEqual(model['model.images.image_1'], [name + '_crop', 0])
            self.assertTrue(torch.equal(model['model.images.image_3'], crop.reference(record['material_id'])))
            args = nodes['constraint_' + key][1]
            self.assertEqual(args['candidate_image'], [name + '_restore', 0])
            x, y, w, h = record['crop_xywh']
            self.assertEqual(args['material_crop_xywh'], f'{x},{y},{w},{h}')
            mask = args['region_mask']
            image = model['model.images.image_2']
            original = nodes['material_0_a_crop'][1]['image'][:, y:y+h, x:x+w]
            selected = mask[:, y:y+h, x:x+w] > .5
            self.assertTrue(torch.equal(image[selected], original[selected]))
            self.assertEqual(selected.sum(), mask.sum())
            self.assertLessEqual(image[~selected].max(), .221)
            self.assertTrue(torch.equal(image[~selected][:, 0], image[~selected][:, 2]))
            self.assertIn('representative source color', record['text'])
            self.assertEqual(nodes['diagnostics_' + key][1]['model_original'], [name, 0])
        self.assertFalse(any(kind == 'DAELAB.Badge87IntrinsicGuideV1' for kind, _ in nodes.values()))

    def test_panel_upload_is_authoritative_with_arbitrary_target_dimensions(self):
        source = np.full((73, 135, 4), 255, np.uint8)
        source[..., 1] = 124
        selection = np.zeros_like(source)
        selection[:, :, 1:] = 255
        selection[9:28, 45:55, 0] = 255
        selection[12:16, 48:51, 0] = 0
        selection[31, 18, 0] = 255
        request = dict(stage='local', edit_mode='material', apply=True, panel_mask_v1='mask.png',
                       image='image.png', material_id='glitter', model='gpt-image-2.5-sunburst',
                       additional_text='保留细边', quality='medium', count=1, seed=752)
        module = types.ModuleType('comfy_execution.graph_utils')
        nodes = {}
        class Graph:
            def node(self, kind, id=None, **args):
                nodes[id] = (kind, args)
                return types.SimpleNamespace(out=lambda i: [id, i])

            def finalize(self):
                return nodes

        module.GraphBuilder = Graph
        with patch.dict(sys.modules, {'comfy_execution.graph_utils': module}), patch.object(
                fixture.R.legacy, 'load_source', side_effect=[source, selection]):
            response = fixture.R.legacy.BadgeApp87V1().execute(json.dumps(request))
        graph = response['expand']
        model = graph['material_panel'][1]
        self.assertIn('保留细边', model['prompt'])
        self.assertEqual(model['seed'], 752)
        self.assertEqual(len([v for v in graph.values() if v[0] == 'OpenAIGPTImageNodeV2']), 1)
        self.assertEqual(graph['raw_panel'][1]['images'], ['material_panel', 0])
        self.assertTrue(torch.equal(graph['constraint_panel'][1]['region_mask'],
                                    torch.from_numpy(selection[..., 0] > 127)[None].float()))
        self.assertEqual(graph['constraint_panel'][1]['base_image'].shape, (1, 73, 135, 3))
        self.assertEqual(json.loads(response['result'][1])['size'], [135, 73])

    def test_guide_keeps_original_colors_across_disconnected_areas(self):
        mask = torch.zeros(1, 96, 72)
        mask[:, 6:40, 4:27] = 1
        mask[:, 12:15, :] = 0
        mask[:, 72:76, 56:62] = 1
        base = torch.tensor([.24, .57, .51]).expand(1, 96, 72, 3).clone()
        base[:, 72:] = torch.tensor([.9, .2, .7])
        image, location = crop.guide(base, mask)
        x, y, w, h = crop.box(mask)
        base, mask = base[:, y:y+h, x:x+w], mask[:, y:y+h, x:x+w]
        self.assertTrue(torch.equal(image[mask > .5], base[mask > .5]))
        self.assertLessEqual(image[mask == 0].max(), .221)
        for material in crop.manifest()['materials']:
            text = crop.prompt(material, location)
            self.assertIn('turquoise', text)
            self.assertNotIn('{{', text)
            self.assertIn('image 3', text.lower())
            self.assertEqual(crop.reference(material).shape[-1], 3)

    def test_pale_glitter_tames_dark_patches_and_keeps_point_reflections(self):
        mask = torch.zeros(96, 96, dtype=torch.bool)
        mask[10:86, 10:86] = True
        mask[25:30, 45:50] = False
        body = torch.full((int(mask.sum()), 1), .95)
        light = torch.full(mask.shape, .91)
        light[40:80, 20:70] = .78
        light[51, 30] = .87
        finish = transfer.pale_glitter_response(body, light[mask][:, None], mask)
        out = torch.zeros_like(light)
        out[mask] = finish[:, 0]
        self.assertGreater(out[51, 31], .86)
        self.assertGreater(out[51, 30] - out[51, 31], .085)
        self.assertLess(out[17, 17] - out[51, 31], .045)

    def test_dark_enamel_highlights_lit_bevel_and_existing_bright_band(self):
        mask = torch.zeros((128, 128), dtype=torch.bool)
        mask[8:-8, 8:-8] = True
        source = torch.tensor([.5, -.05, .03]).repeat(int(mask.sum()), 1)
        light = torch.full(mask.shape, .5)
        light[:, 56:72] += .10
        _, finish = transfer.enamel_response(source, light[mask][:, None], mask)
        result = torch.zeros_like(light)
        result[mask] = finish.flatten()
        self.assertGreater(result[10, 32] - result[-11, 32], .18)
        self.assertGreater(result[64, 64], .68)
        self.assertLess(result[64, 32], .53)

    def test_enamel_softens_body_grain_without_rotating_hue_or_brightening_ivory(self):
        mask = torch.zeros(96, 96, dtype=torch.bool)
        mask[10:86, 10:86] = True
        mask[25:30, 45:50] = False
        source = torch.tensor([.7, .1, .12]).expand(int(mask.sum()), 3).clone()
        source[::2, 1:] *= .85
        light = source[:, :1].clone()
        light[::2] -= .04
        pigment, finish = transfer.enamel_response(source, light, mask)
        self.assertTrue(torch.allclose(pigment[:, 1] / pigment[:, 2], source[:, 1] / source[:, 2]))
        self.assertLess(pigment[:, 1].std(), source[:, 1].std())
        core = torch.zeros_like(mask)
        core[45:70, 32:64] = True
        self.assertLess(finish[core[mask]].std(), light[core[mask]].std())
        source[:, 0] = .95
        self.assertTrue(torch.equal(transfer.enamel_response(source, light, mask)[1], light))

    def test_clear_depth_only_changes_bright_substrates_and_never_changes_identical_pixels(self):
        base = torch.tensor([.93, .43, .12]).expand(1, 96, 96, 3).clone()
        mask = torch.zeros(1, 96, 96)
        mask[:, 10:85, 10:85] = 1
        raw = base.clone()
        raw[:, 10:20] = .2
        raw[:, 20:35] = 1.
        # This substrate is below the ivory threshold. The new inner rolloff
        # must never request a surface normal here.
        with patch.object(strict.np, 'gradient', side_effect=AssertionError('dark base entered ivory path')):
            out = strict.BadgeMaterialConstraintV1().constrain(
                base, raw, base, mask, mask, preserve_optics=True, source_hue_optics=True,
                material_id='transparent_lacquer', material_crop_xywh='0,0,96,96')[0]
        self.assertTrue(torch.equal(out[(raw == base).all(-1)], base[(raw == base).all(-1)]))
        base[:] = .98
        for material in ('transparent_lacquer', 'baked_enamel'):
            out = strict.BadgeMaterialConstraintV1().constrain(
                base, base, base, mask, mask, preserve_optics=True, source_hue_optics=True,
                material_id=material, material_crop_xywh='0,0,96,96')[0]
            self.assertTrue(torch.equal(out, base))

    def test_clear_lacquer_keeps_contact_on_ivory_without_flattening_the_base(self):
        base = torch.tensor([.99, .965, .93]).expand(1, 96, 96, 3).clone()
        mask = torch.zeros(1, 96, 96)
        mask[:, 10:85, 10:85] = 1
        raw = base.clone()
        raw[:, 10:13] = .7
        raw[:, 15:18] = 1.
        out = strict.BadgeMaterialConstraintV1().constrain(
            base, raw, base, mask, mask, preserve_optics=True, source_hue_optics=True,
            material_id='transparent_lacquer', material_crop_xywh='0,0,96,96')[0]
        self.assertTrue(torch.equal(out[mask == 0], base[mask == 0]))
        self.assertTrue(torch.equal(out[:, 30:70], base[:, 30:70]))
        self.assertLess(out[0, 10, 30].mean(), base[0, 10, 30].mean() - .04)
        self.assertGreater(out[0, 16, 30].mean(), base[0, 16, 30].mean())

    def test_recover_reduced_crop_when_ecc_rejects_it(self):
        base = np.random.default_rng(130).random((384, 384, 3), dtype=np.float32)
        base = cv2.GaussianBlur(base, (0, 0), 1.)
        mask = np.zeros(base.shape[:2], bool)
        mask[120:260, 100:285] = True
        raw = base.copy()
        raw[mask] = (.82, .68, .39)
        raw = cv2.warpAffine(raw, np.float32([[.86, 0, 0], [0, .86, 0]]), (384, 384))
        with patch.object(transfer, '_align', return_value=(raw, 'out_of_range')):
            aligned, status = transfer._verified_alignment(base, raw, mask)
        self.assertEqual(status, 'feature_aligned')
        self.assertLess(np.abs(aligned[125:255, 105:280] - (.82, .68, .39)).mean(), .01)

    def test_reject_local_mismatch_even_when_global_difference_is_small(self):
        base = torch.zeros(1, 256, 256, 3)
        raw = base.clone()
        raw[:, 92:164, 92:164] = 1.
        mask = torch.zeros(1, 256, 256, dtype=torch.bool)
        mask[:, 104:152, 104:152] = True
        with self.assertRaisesRegex(ValueError, 'flat_context'):
            transfer.register(base, raw, mask, '0,0,256,256')
        with self.assertRaises(ValueError):
            transfer.register(base, raw, torch.ones_like(mask), '0,0,256,256')

    def test_thin_embossed_line_does_not_transfer_to_metal(self):
        selected = torch.ones(1, 64, 64, dtype=torch.bool)
        base = torch.tensor([.6, 0., 0.]).expand(1, 64, 64, 3)
        for material, b in [('satin_gold', .08), ('satin_silver', 0.)]:
            anchor = torch.tensor([.7, 0., b])
            raw = anchor.expand_as(base).clone()
            raw[:, :, 32, 0] = .96
            result = transfer.metal_lightness(base, raw, selected, anchor, material)
            self.assertLess(float(result[..., 0].std()), .001)

    def test_large_zoom_needs_nearly_uniform_scale_and_strong_context_agreement(self):
        rng = np.random.default_rng(1234)
        image = rng.random((256, 256, 3), dtype=np.float32)
        image = cv2.GaussianBlur(image, (0, 0), 2.)
        mask = np.zeros((256, 256), dtype=bool)
        mask[80:170, 75:155] = True
        scale = np.array([[.89, 0, 0], [0, .89, 0]], np.float32)
        smaller = cv2.warpAffine(image, scale, (256, 256))
        with patch.object(cv2, 'findTransformECC', return_value=(.9, scale)):
            aligned, status = transfer._align(image, smaller, mask)
            self.assertEqual(status, 'aligned')
            self.assertLess(np.abs(image - aligned)[~mask].mean(), .015)
            self.assertEqual(transfer._align(image, image, mask)[1], 'no_improvement')
            scale[0, 1] = .04
            self.assertEqual(transfer._align(image, smaller, mask)[1], 'out_of_range')

    def test_registration_improves_misaligned_trim_and_skips_flat_context(self):
        y, x = np.indices((192, 192))
        selected = (x - 96) ** 2 + (y - 96) ** 2 < 42 ** 2
        source = np.zeros((192, 192, 3), dtype=np.float32)
        cv2.circle(source, (96, 96), 47, (.85, .7, .35), 5)
        cv2.line(source, (17, 20), (152, 154), (1., .9, .7), 4)
        raw = np.roll(source, shift=(5, -4), axis=(0, 1))
        aligned, status = transfer._align(source, raw, selected)
        self.assertEqual(status, 'aligned')
        self.assertLess(np.abs(aligned[~selected] - source[~selected]).mean(),
                        np.abs(raw[~selected] - source[~selected]).mean() * .45)
        untouched, status = transfer._align(np.zeros_like(source), raw, selected)
        self.assertEqual(status, 'flat_context')
        self.assertIs(untouched, raw)

    def test_metal_keeps_its_color_on_disconnected_islands_and_rejects_absent_signal(self):
        source = torch.tensor([.1, .55, .49]).expand(1, 96, 96, 3).clone()
        mask = torch.zeros(1, 96, 96)
        mask[:, 8:50, 8:50] = 1
        mask[:, 72:76, 74:79] = 1
        candidate = source.clone()
        constraint = strict.BadgeMaterialConstraintV1()
        def apply():
            return constraint.constrain(
                source, candidate, source, mask, mask, color_policy='material_intrinsic',
                intrinsic_color_hex='#c7cbd0', material_id='satin_silver',
                preserve_optics=True, material_crop_xywh='0,0,96,96')[0]
        with self.assertRaisesRegex(ValueError, 'Insufficient material response'):
            apply()
        candidate[:, 8:50, 8:50] = torch.linspace(.6, .8, 42)[None, None, :, None]
        output = apply()
        self.assertTrue(torch.equal(output[mask == 0], source[mask == 0]))
        self.assertLess((output[0, 73, 75].max() - output[0, 73, 75].min()).item(), .06)
        self.assertGreater(output[0, 73, 75].min().item(), .5)
