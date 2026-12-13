import importlib.util
import json
import pathlib
import unittest

import torch


NODE_PATH = pathlib.Path(__file__).parents[1] / "nodes" / "badge_strict_material" / "node.py"
SPEC = importlib.util.spec_from_file_location("badge_strict_material_node", NODE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class BadgeStrictMaterialTests(unittest.TestCase):
    def test_clear_lacquer_preserves_substrate_and_adds_only_model_highlights(self):
        base, mask, height = self.make_square()
        base[..., ::2, :] = .35
        base[..., 1::2, :] = .65
        candidate = torch.full_like(base, .20)
        candidate[:, base.shape[1] // 2, :, :] = .95
        output = MODULE.BadgeMaterialConstraintV1().constrain(
            base, candidate, base, height, mask, material_id="transparent_lacquer",
            preserve_optics=True, preserve_base_lightness=True,
        )[0]
        torch.testing.assert_close(output[mask <= .5], base[mask <= .5])
        base_light = MODULE._rgb_to_oklab(base)[..., 0]
        output_light = MODULE._rgb_to_oklab(output)[..., 0]
        self.assertTrue(torch.all(output_light >= base_light - 1e-5))
        self.assertGreater((output_light - base_light).max().item(), .05)
        self.assertGreater(output[0, base.shape[1] // 2, :, 0].std().item(), .07)

    def test_black_metal_candidate_is_rejected_before_compositing(self):
        base, mask, height = self.make_square()
        with self.assertRaisesRegex(ValueError, '停止合成'):
            MODULE.BadgeMaterialConstraintV1().constrain(base, torch.zeros_like(base), base, height, mask,
                color_policy='material_intrinsic', preserve_optics=True)
    def test_optical_metals_replace_green_chroma_and_protect_outside(self):
        base, mask, height = self.make_square()
        base[:] = torch.tensor([.12, .55, .45])
        for color in ('#c8a86b', '#c7cbd0'):
            candidate = MODULE._parse_hex(color, device=base.device).view(1,1,1,3).expand_as(base).clone()
            candidate *= torch.linspace(.7, 1., base.shape[2])[None,None,:,None]
            output = MODULE.BadgeMaterialConstraintV1().constrain(base, candidate, base, height, mask,
                color_policy='material_intrinsic', intrinsic_color_hex=color, preserve_optics=True,
                preserve_base_lightness=True)[0]
            torch.testing.assert_close(output[mask <= .5], base[mask <= .5])
            torch.testing.assert_close(output[mask > .5], candidate[mask > .5], atol=1e-5, rtol=1e-5)

    def test_neutral_model_candidate_keeps_distinct_metal_body_colors(self):
        base, mask, height = self.make_square()
        base[:] = torch.tensor([.12, .14, .15])
        candidate = torch.linspace(.57, .97, base.shape[2])[None, None, :, None].expand_as(base)
        constraint = MODULE.BadgeMaterialConstraintV1()
        outputs = []
        for material, color in (("satin_gold", "#c8a86b"), ("satin_silver", "#c7cbd0")):
            result = constraint.constrain(
                base, candidate, base, height, mask, color_policy="material_intrinsic",
                material_id=material, intrinsic_color_hex=color, preserve_optics=True,
            )
            self.assertTrue(torch.equal(result[0][mask <= .5], base[mask <= .5]))
            outputs.append(MODULE._rgb_to_oklab(result[0]))
        gold, silver = outputs
        body = (mask > .5) & (candidate[..., 0] < .77)
        reflection = (mask > .5) & (candidate[..., 0] > .86)
        self.assertGreater((gold[..., 2] - silver[..., 2])[body].mean().item(), .04)
        self.assertLess(silver[..., 2][body].abs().mean().item(), .025)
        self.assertLess(gold[..., 2][reflection].mean().item(), gold[..., 2][body].mean().item())
        candidate_l = MODULE._rgb_to_oklab(candidate)[..., 0]
        for output in outputs:
            torch.testing.assert_close(output[..., 0][body], candidate_l[body], atol=1e-5, rtol=1e-5)

    def test_local_optical_metals_only_fall_back_on_an_unusable_candidate(self):
        base, mask, height = self.make_square()
        selected = mask > .5
        constraint = MODULE.BadgeMaterialConstraintV1()
        for material, color in (("satin_gold", "#c8a86b"), ("satin_silver", "#c7cbd0")):
            light = torch.linspace(.75, 1., base.shape[2])[None, None, :, None]
            candidate = MODULE._parse_hex(color, device=base.device).view(1, 1, 1, 3).expand_as(base) * light
            params = dict(color_policy="material_intrinsic", material_id=material,
                          intrinsic_color_hex=color, preserve_optics=True, intrinsic_optics_fallback=True,
                          minimum_visible_mean=.006, minimum_visible_p95=.025,
                          high_frequency_strength=1)
            for image, fallback in ((candidate, False), (base, True), (torch.zeros_like(base), True)):
                result = constraint.constrain(base, image, base, height, mask, **params)
                output = result[0]
                report = json.loads(result[-1])
                self.assertEqual(report["fallback"], fallback)
                self.assertTrue(torch.equal(output[~selected], base[~selected]))
                if fallback:
                    self.assertTrue(report["output_valid"])
                    self.assertEqual(report["output_source"], "deterministic_material_fallback")
                else:
                    self.assertTrue(report["accepted"])
                    torch.testing.assert_close(output[selected], candidate[selected], atol=1e-5, rtol=1e-5)

    def test_optical_edit_retains_broad_reflection_and_protects_outside(self):
        base, mask, height = self.make_square()
        lab = MODULE._rgb_to_oklab(base)
        candidate_lab = lab.clone()
        candidate_lab[..., 0] += torch.linspace(0, .18, 64)[None, None, :]
        candidate_lab[..., 1] += .15  # unrelated tint must be limited
        candidate = MODULE._oklab_to_rgb(candidate_lab)
        result = MODULE.BadgeMaterialConstraintV1().constrain(base, candidate, base, height, mask, preserve_optics=True)
        output = result[0]
        selected = mask > .5
        self.assertTrue(torch.equal(output[~selected], base[~selected]))
        out_lab = MODULE._rgb_to_oklab(output)
        self.assertGreater(float((out_lab[..., 0] - lab[..., 0])[selected].mean()), .05)
        candidate_error = torch.linalg.vector_norm((MODULE._rgb_to_oklab(candidate) - lab)[..., 1:], dim=-1)
        output_error = torch.linalg.vector_norm((out_lab - lab)[..., 1:], dim=-1)
        self.assertLess(float(output_error[selected].mean()), 1e-5)
        self.assertLess(float(output_error[selected].mean()), float(candidate_error[selected].mean()))
        report = json.loads(result[-1])
        self.assertEqual(report['processing'], 'preserve_optics')
        self.assertEqual(report['color_policy'], 'preserve')

    def test_nonmetals_never_borrow_candidate_hue_at_gamut_boundary(self):
        base, mask, height = self.make_square()
        base[:] = torch.tensor([.898, .435, .082])
        base_lab = MODULE._rgb_to_oklab(base)
        candidate_lab = base_lab.clone()
        candidate_lab[..., 0] += torch.linspace(0, .3, base.shape[2])[None, None, :]
        candidate_lab[..., 1] += .12
        candidate_lab[..., 2] -= .10
        candidate = MODULE._oklab_to_rgb(candidate_lab)
        selected = mask > .5
        for material in (
            "baked_enamel",
            "glitter",
            "rhinestone",
            "transparent_lacquer",
        ):
            with self.subTest(material=material):
                output = MODULE.BadgeMaterialConstraintV1().constrain(
                    base,
                    candidate,
                    base,
                    height,
                    mask,
                    material_id=material,
                    preserve_optics=True,
                )[0]
                output_lab = MODULE._rgb_to_oklab(output)
                chroma_error = torch.linalg.vector_norm(
                    output_lab[..., 1:] - base_lab[..., 1:], dim=-1
                )
                self.assertLess(float(chroma_error[selected].max()), 1e-5)
                self.assertTrue(torch.equal(output[~selected], base[~selected]))
                self.assertGreater(
                    float((output_lab[..., 0] - base_lab[..., 0])[selected].max()),
                    .01,
                )

    def test_optical_edit_does_not_invent_texture_for_unchanged_candidate(self):
        base, mask, height = self.make_square()
        result = MODULE.BadgeMaterialConstraintV1().constrain(base, base, base, height, mask, preserve_optics=True)
        self.assertTrue(torch.equal(result[0], base))
        self.assertEqual(json.loads(result[-1])['output_changed_pixel_ratio'], 0)

    def test_local_exposure_correction_keeps_texture_and_outside_exact(self):
        base, mask, height = self.make_square()
        lab = MODULE._rgb_to_oklab(base)
        edited = lab.clone()
        edited[..., 0] += torch.linspace(-.20, -.08, 64)[None,None,:]
        candidate = MODULE._oklab_to_rgb(edited)
        output = MODULE.BadgeMaterialConstraintV1().constrain(base, candidate, base, height, mask,
            preserve_optics=True, preserve_base_lightness=True)[0]
        selected = mask > .5
        delta = (MODULE._rgb_to_oklab(output) - lab)[..., 0][selected]
        self.assertLess(abs(float(delta.median())), .002)
        self.assertGreater(float(delta.std()), .01)
        self.assertTrue(torch.equal(output[~selected], base[~selected]))

    def test_local_hue_restores_reflections_and_preserves_source_hues_and_holes(self):
        base, mask, height = self.make_square()
        mask[:, 24:27, :] = 0
        base[:, :, :32] = torch.tensor([.9, .44, .08])
        base[:, :, 32:] = torch.tensor([.12, .58, .52])
        candidate = torch.full_like(base, .6)
        candidate[:, 30::5] = 1.
        candidate[:, 31::5] = torch.tensor([.1, .15, .8])
        selected = mask > .5
        for material in ('rhinestone', 'baked_enamel', 'glitter', 'transparent_lacquer'):
            with self.subTest(material=material):
                value = MODULE.BadgeMaterialConstraintV1().constrain(
                    base, candidate, base, height, mask, material_id=material,
                    preserve_optics=True, source_hue_optics=True)
                output = value[0]
                self.assertEqual(json.loads(value[-1])['processing'], 'source_hue_optics')
                self.assertTrue(torch.equal(output[~selected], base[~selected]))
                source = MODULE._rgb_to_oklab(base)[selected]
                final = MODULE._rgb_to_oklab(output)[selected]
                self.assertLess((source[:, 1] * final[:, 2] - source[:, 2] * final[:, 1]).abs().max(), 1e-5)
                self.assertGreaterEqual((source[:, 1:] * final[:, 1:]).sum(-1).min(), -1e-6)
                self.assertGreater((final[:, 0] - source[:, 0]).max(), .13)
                if material == 'transparent_lacquer':
                    self.assertGreaterEqual((final[:, 0] - source[:, 0]).min(), -1e-5)

    def test_local_hue_preserves_facet_depth_and_ignores_outside_context(self):
        base, mask, height = self.make_square()
        base[:] = torch.tensor([.98, .96, .91])
        raw = torch.full_like(base, .72)
        raw[:, :, 1::3] = .35
        raw[:, :, 2::3] = 1.
        def transfer(candidate):
            return MODULE.BadgeMaterialConstraintV1().constrain(
                base, candidate, base, height, mask, material_id='rhinestone',
                preserve_optics=True, source_hue_optics=True)[0]
        output = transfer(raw)
        raw[mask == 0] = 0.
        self.assertTrue(torch.equal(transfer(raw), output))
        self.assertTrue(torch.equal(transfer(base), base))
        l = MODULE._rgb_to_oklab(output)[mask > .5][:, 0]
        self.assertGreater(l.max() - l.min(), .4)
        self.assertLess((l > .99).float().mean(), .4)

    def test_local_exposure_tracks_source_gradient_per_batch(self):
        base, mask, height = self.make_square()
        base[:] = torch.linspace(.3, .7, 64)[None, None, :, None]
        raw = torch.stack((torch.full_like(base[0], .48), torch.full_like(base[0], .52)))
        value = MODULE.BadgeMaterialConstraintV1().constrain(
            base.expand(2, -1, -1, -1), raw, base, height, mask,
            preserve_optics=True, source_hue_optics=True, material_id='baked_enamel')[0]
        for sample in value:
            self.assertGreater(sample[30, 45].mean() - sample[30, 18].mean(), .05)

    def make_square(self, size=64):
        mask = torch.zeros((1, size, size), dtype=torch.float32)
        mask[:, 12:size - 12, 12:size - 12] = 1.0
        height = mask * 0.6
        flat = torch.ones((1, size, size, 3), dtype=torch.float32)
        flat[:, 12:size - 12, 12:size - 12] = torch.tensor([0.12, 0.62, 0.48])
        return flat, mask, height

    def test_material_canvas_normalize_matches_the_actual_base_size(self):
        flat, foreground, height = self.make_square(80)
        base = torch.zeros((1, 64, 64, 3), dtype=torch.float32)
        result = MODULE.BadgeMaterialCanvasNormalizeV1().normalize(
            base,
            flat,
            height,
            foreground,
        )
        self.assertEqual(tuple(result[0].shape), (1, 64, 64, 3))
        self.assertEqual(tuple(result[1].shape), (1, 64, 64))
        self.assertEqual(tuple(result[2].shape), (1, 64, 64))
        self.assertTrue(set(torch.unique(result[2]).tolist()).issubset({0.0, 1.0}))
        self.assertTrue(set(torch.unique(result[1]).tolist()).issubset({0.0, 0.6000000238418579}))
        report = json.loads(result[3])
        self.assertEqual(report["base_canvas"], [64, 64])
        self.assertEqual(report["source_sizes"]["flat_image"], [80, 80])
        self.assertEqual(report["output_sizes"]["height_map"], [64, 64])

    def test_height_alignment_preserves_legal_levels_and_passes_exact_reference(self):
        _, foreground, height = self.make_square()
        unmatched = torch.zeros_like(height)
        result = MODULE.BadgeHeightReferenceAlignV1().align(
            foreground, height, unmatched, 0.985, 1.5, 0.5, True
        )
        self.assertTrue(result[5])
        self.assertGreaterEqual(result[3], 0.985)
        self.assertLessEqual(result[4], 1.5)
        self.assertEqual(set(torch.unique(result[0]).tolist()), {0.0, 0.6000000238418579})
        self.assertEqual(json.loads(result[6])["legal_levels"], [0.0, 0.2, 0.4, 0.6, 0.8, 1.0])

    def test_height_alignment_blocks_unmatched_foreground_before_api(self):
        _, foreground, height = self.make_square()
        unmatched = foreground.clone()
        with self.assertRaisesRegex(ValueError, "before GPT execution"):
            MODULE.BadgeHeightReferenceAlignV1().align(
                foreground, height, unmatched, 0.985, 1.5, 0.5, True
            )

    def test_height_alignment_conforms_support_without_creating_illegal_levels(self):
        design = torch.zeros((1, 64, 64), dtype=torch.float32)
        design[:, 10:54, 10:54] = 1.0
        height = torch.zeros_like(design)
        height[:, 12:52, 12:52] = 0.6
        height[:, 26:30, 26:30] = 0.0
        result = MODULE.BadgeHeightReferenceAlignV1().align(
            design, height, torch.zeros_like(height), 0.985, 1.5, 0.5, True
        )
        self.assertEqual(result[3], 1.0)
        self.assertEqual(result[4], 0.0)
        torch.testing.assert_close((result[0] > 0).float(), design)
        self.assertEqual(set(torch.unique(result[0]).tolist()), {0.0, 0.6000000238418579})
        report = json.loads(result[6])
        self.assertLess(report["prerepair_iou"], 1.0)
        self.assertTrue(report["support_conformed_to_design"])

    def test_height_locked_base_is_deterministic_and_keeps_canvas(self):
        flat, foreground, height = self.make_square()
        node = MODULE.BadgeHeightLockedBaseV1()
        first = node.render(flat, height, foreground, 5.0, 0.78, 0.24, 0.08, False)
        second = node.render(flat, height, foreground, 5.0, 0.78, 0.24, 0.08, False)
        torch.testing.assert_close(first[0], second[0])
        self.assertEqual(tuple(first[0].shape), tuple(flat.shape))
        self.assertEqual(float(first[0][0, 0, 0].min()), 1.0)

    def test_material_constraint_repairs_dark_color_drift_and_has_zero_spill(self):
        flat, foreground, height = self.make_square(96)
        base = MODULE.BadgeHeightLockedBaseV1().render(
            flat, height, foreground, 5.0, 0.78, 0.24, 0.08, False
        )[0]
        region = torch.zeros_like(foreground)
        region[:, 22:74, 22:74] = 1.0
        candidate = torch.full_like(base, 0.03)
        candidate[:, 22:74, 22:74, 0] = 0.8
        result = MODULE.BadgeMaterialConstraintV1().constrain(
            base, candidate, flat, height, region, "preserve", "#808080",
            0.02, 0.05, 0.03, 0.35,
        )
        self.assertTrue(result[2], json.loads(result[7]))
        self.assertLessEqual(result[3], 0.02)
        self.assertLessEqual(result[4], 0.05)
        self.assertLessEqual(result[5], 0.03)
        self.assertEqual(result[6], 0.0)
        outside = (1.0 - region).unsqueeze(-1)
        self.assertEqual(float(((result[0] - base).abs() * outside).max()), 0.0)

    def test_invalid_candidate_uses_visible_deterministic_material_fallback(self):
        flat, foreground, height = self.make_square()
        base = flat.clone()
        candidate = flat.clone()
        candidate[0, 20, 20, 0] = float("nan")
        result = MODULE.BadgeMaterialConstraintV1().constrain(
            base, candidate, flat, height, foreground, "preserve", "#808080",
            0.02, 0.05, 0.03, 1.0, "glitter", 1.0,
        )
        self.assertFalse(result[2])
        report = json.loads(result[7])
        self.assertEqual(report["output_source"], "deterministic_material_fallback")
        self.assertEqual(report["fallback_reason"], "candidate_invalid")
        self.assertGreaterEqual(report["output_visible_mean"], report["required_visible_mean"])
        self.assertGreaterEqual(report["output_visible_p95"], report["required_visible_p95"])
        self.assertGreater(float((result[0] - base).abs().max()), 0.05)

    def test_unchanged_candidate_is_rejected_as_too_weak_without_losing_material(self):
        flat, foreground, height = self.make_square(96)
        base = MODULE.BadgeHeightLockedBaseV1().render(
            flat, height, foreground, 5.0, 0.78, 0.24, 0.08, False
        )[0]
        region = torch.zeros_like(foreground)
        region[:, 22:74, 22:74] = 1.0
        result = MODULE.BadgeMaterialConstraintV1().constrain(
            base, base.clone(), flat, height, region, "preserve", "#808080",
            0.02, 0.05, 0.03, 1.0, "rhinestone", 1.0,
        )
        report = json.loads(result[7])
        self.assertFalse(result[2])
        self.assertEqual(report["fallback_reason"], "candidate_material_signal_too_weak")
        self.assertEqual(report["output_source"], "deterministic_material_fallback")
        self.assertGreaterEqual(report["output_visible_mean"], report["required_visible_mean"])
        self.assertGreaterEqual(report["output_visible_p95"], report["required_visible_p95"])
        outside = (1.0 - region).unsqueeze(-1)
        self.assertEqual(float(((result[0] - base).abs() * outside).max()), 0.0)

    def test_material_strength_changes_visible_output_without_spill(self):
        flat, foreground, height = self.make_square(96)
        base = MODULE.BadgeHeightLockedBaseV1().render(
            flat, height, foreground, 5.0, 0.78, 0.24, 0.08, False
        )[0]
        region = torch.zeros_like(foreground)
        region[:, 22:74, 22:74] = 1.0
        low = MODULE.BadgeMaterialConstraintV1().constrain(
            base, base.clone(), flat, height, region, "preserve", "#808080",
            0.02, 0.05, 0.03, 1.0, "glitter", 0.5,
        )
        high = MODULE.BadgeMaterialConstraintV1().constrain(
            base, base.clone(), flat, height, region, "preserve", "#808080",
            0.02, 0.05, 0.03, 1.0, "glitter", 1.25,
        )
        low_report, high_report = json.loads(low[7]), json.loads(high[7])
        self.assertGreater(high_report["output_visible_p95"], low_report["output_visible_p95"])
        self.assertEqual(high_report["outside_max_abs_diff"], 0.0)

    def test_region_prompt_requires_normal_view_material_visibility(self):
        prompt = MODULE.build_region_edit_prompt(
            {"material_id": "glitter", "material_strength": 1.1},
            {"semantic": "fine glitter", "application": "follow light", "avoid": "spill"},
        )
        self.assertIn("MATERIAL VISIBILITY", prompt)
        self.assertIn("110%", prompt)
        self.assertIn("unmistakably recognizable", prompt)

    def test_region_preflight_blocks_five_billable_regions_and_skips_clear(self):
        groups = []
        masks = []
        for index in range(5):
            groups.append({
                "id": f"r{index}",
                "matched_pixels": 100,
                "material_id": "glitter",
            })
            masks.append(torch.ones((1, 8, 8)))
        region_set = {"assignment": {"groups": groups}, "region_masks": masks}
        with self.assertRaisesRegex(ValueError, "budget exceeded"):
            MODULE._executor_preflight(region_set, 4, 1)
        groups[-1]["material_id"] = "transparent_lacquer"
        active, skipped = MODULE._executor_preflight(region_set, 4, 1)
        self.assertEqual(len(active), 4)
        self.assertEqual(skipped[-1]["reason"], "transparent_lacquer")

    def test_studio_composite_keeps_white_background_and_deterministic_shadow(self):
        flat, foreground, _ = self.make_square()
        result = MODULE.BadgeStudioCompositeV1().composite(
            flat, foreground, "#FFFFFF", 0.10, 4, 0, 3, 0.04, False
        )
        self.assertEqual(tuple(result[0].shape), tuple(flat.shape))
        torch.testing.assert_close(result[0][0, 0, 0], torch.ones(3))
        self.assertGreater(float(result[1].sum()), 0.0)
        self.assertFalse(json.loads(result[2])["generative_repaint"])
        with self.assertRaisesRegex(ValueError, "fixed to #FFFFFF"):
            MODULE.BadgeStudioCompositeV1().composite(
                flat, foreground, "#FEFEFE", 0.10, 4, 0, 3, 0.04, False
            )

    def test_visible_gpt_channels_resolve_only_active_material_regions(self):
        masks = [torch.ones((1, 8, 8)), torch.ones((1, 8, 8))]
        region_set = {
            "assignment": {"groups": [
                {"id": "clear", "matched_pixels": 64, "material_id": "transparent_lacquer"},
                {"id": "glitter", "matched_pixels": 64, "material_id": "glitter", "reroll_revision": 2},
                {"id": "empty", "matched_pixels": 0, "material_id": "rhinestone"},
                {"id": "rhinestone", "matched_pixels": 64, "material_id": "rhinestone"},
            ]},
            "region_masks": [masks[0], masks[0], masks[1], masks[1]],
        }
        first, active, skipped = MODULE._material_channel_plan(region_set, 1, 4, 16)
        second, _, _ = MODULE._material_channel_plan(region_set, 2, 4, 16)
        inactive, _, _ = MODULE._material_channel_plan(region_set, 3, 4, 16)
        self.assertEqual([item[0]["id"] for item in active], ["glitter", "rhinestone"])
        self.assertEqual(first[0]["id"], "glitter")
        self.assertEqual(second[0]["id"], "rhinestone")
        self.assertIsNone(inactive)
        self.assertEqual({item["reason"] for item in skipped}, {"transparent_lacquer", "empty"})

    def test_visible_channel_status_explicitly_reports_native_gpt_use(self):
        group = {
            "id": "green-glitter",
            "material_id": "glitter",
            "material_strength": 1.15,
            "reroll_revision": 3,
        }
        active = json.loads(MODULE._channel_status(
            group, 1, "medium", active_count=1, skipped=[], gpt_used=True
        ))
        inactive = json.loads(MODULE._channel_status(
            None, 2, "medium", active_count=1, skipped=[], gpt_used=False
        ))
        self.assertTrue(active["gpt_node_used"])
        self.assertTrue(active["billable_api_request_on_cache_miss"])
        self.assertEqual(active["native_gpt_node_type"], "OpenAIGPTImageNodeV2")
        self.assertEqual(active["gpt_node_id"], "gpt_green-glitter")
        self.assertEqual(active["reroll_revision"], 3)
        self.assertFalse(inactive["gpt_node_used"])
        self.assertIsNone(inactive["gpt_node_id"])

    def test_visible_channel_merge_is_strict_and_reports_call_count(self):
        base = torch.zeros((1, 32, 32, 3), dtype=torch.float32)
        first_image = base.clone()
        first_image[:, 4:12, 4:12] = 0.8
        first_mask = torch.zeros((1, 32, 32), dtype=torch.float32)
        first_mask[:, 4:12, 4:12] = 1.0
        second_image = base.clone()
        second_image[:, 18:26, 18:26] = 0.6
        second_mask = torch.zeros_like(first_mask)
        second_mask[:, 18:26, 18:26] = 1.0
        empty = torch.zeros_like(first_mask)
        active_status = json.dumps({"gpt_node_used": True})
        inactive_status = json.dumps({"gpt_node_used": False})
        node = MODULE.BadgeMaterialRegionMergeV1()
        result, report_json = node.merge(
            base,
            region_1_image=first_image,
            region_1_mask=first_mask,
            region_1_status=active_status,
            region_2_image=second_image,
            region_2_mask=second_mask,
            region_2_status=active_status,
            region_3_image=base,
            region_3_mask=empty,
            region_3_status=inactive_status,
            region_4_image=base,
            region_4_mask=empty,
            region_4_status=inactive_status,
        )
        report = json.loads(report_json)
        self.assertEqual(report["gpt_node_use_count"], 2)
        self.assertEqual(report["maximum_channel_overlap"], 0.0)
        self.assertEqual(report["outside_max_abs_diff"], 0.0)
        self.assertEqual(float(result[:, :2, :2].max()), 0.0)
        self.assertGreater(float(result.max()), 0.0)

    def test_visible_channel_merge_rejects_overlapping_masks(self):
        base = torch.zeros((1, 8, 8, 3), dtype=torch.float32)
        mask = torch.ones((1, 8, 8), dtype=torch.float32)
        status = json.dumps({"gpt_node_used": True})
        with self.assertRaisesRegex(ValueError, "overlap"):
            MODULE._merge_material_channels(base, [
                (base, mask, status),
                (base, mask, status),
                (base, torch.zeros_like(mask), status),
                (base, torch.zeros_like(mask), status),
            ])

    def test_semantic_mask_is_binary_and_clipped_to_foreground(self):
        base = torch.zeros((1, 32, 32, 3), dtype=torch.float32)
        region = torch.zeros((1, 32, 32), dtype=torch.float32)
        region[:, 2:24, 2:24] = 0.8
        foreground = torch.zeros_like(region)
        foreground[:, 8:28, 8:28] = 1.0
        _, validated = MODULE._validated_semantic_mask(base, region, foreground)
        self.assertEqual(set(torch.unique(validated).tolist()), {0.0, 1.0})
        self.assertEqual(int(validated.sum()), 16 * 16)
        self.assertEqual(float((validated * (1.0 - foreground)).max()), 0.0)

    def test_semantic_merge_uses_later_slot_priority_and_preserves_outside(self):
        base = torch.zeros((1, 16, 16, 3), dtype=torch.float32)
        first = base.clone()
        first[:, 2:10, 2:10] = 0.25
        first_mask = torch.zeros((1, 16, 16), dtype=torch.float32)
        first_mask[:, 2:10, 2:10] = 1.0
        second = base.clone()
        second[:, 6:14, 6:14] = 0.75
        second_mask = torch.zeros_like(first_mask)
        second_mask[:, 6:14, 6:14] = 1.0
        empty = torch.zeros_like(first_mask)
        status = json.dumps({"gpt_node_used": True})
        inactive = json.dumps({"gpt_node_used": False})
        result, statuses, overlap, outside_max = MODULE._merge_semantic_channels(base, [
            (first, first_mask, status),
            (second, second_mask, status),
            (base, empty, inactive),
            (base, empty, inactive),
        ])
        self.assertEqual(len(statuses), 4)
        self.assertEqual(overlap, 16)
        self.assertEqual(outside_max, 0.0)
        self.assertEqual(float(result[0, 7, 7, 0]), 0.75)
        self.assertEqual(float(result[0, 0, 0, 0]), 0.0)

    def test_studio_color_lock_reinserts_subject_over_generated_background(self):
        flat, foreground, _ = self.make_square(48)
        master = flat * 0.7
        studio = torch.full_like(master, 0.2)
        result = MODULE.BadgeStudioColorLockV1().compose(
            master, studio, flat, foreground, 0.65, 0.75
        )
        presentation, locked, geometry_diff, report_json = result
        torch.testing.assert_close(
            presentation * foreground.unsqueeze(-1),
            locked * foreground.unsqueeze(-1),
        )
        self.assertAlmostEqual(float(presentation[0, 0, 0, 0]), 0.2, places=6)
        self.assertEqual(geometry_diff, 0.0)
        report = json.loads(report_json)
        self.assertTrue(report["studio_candidate_used_only_outside_foreground"])
        self.assertEqual(report["color_space"], "OKLab")

    def test_all_strict_nodes_are_registered(self):
        self.assertEqual(set(MODULE.NODE_CLASS_MAPPINGS), {
            "DAELAB.BadgeMaterialCanvasNormalizeV1",
            "BadgeHeightReferenceAlignV1",
            "BadgeHeightLockedBaseV1",
            "BadgeMaterialConstraintV1",
            "BadgeMaterialRegionGPTChannelV1",
            "BadgeMaterialRegionMergeV1",
            "BadgeMaterialRegionExecutorV1",
            "BadgeStudioCompositeV1",
            "DAELAB.BadgeSemanticRegionGPTChannelV1",
            "DAELAB.BadgeSemanticRegionMergeV1",
            "DAELAB.BadgeStudioBackgroundGPTV1",
            "DAELAB.BadgeStudioColorLockV1",
        })


if __name__ == "__main__":
    unittest.main()
