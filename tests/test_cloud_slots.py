import json
from pathlib import Path
import re
import unittest

from model_access.cloud import cloud_requirements, native_requirements, table_metadata
from model_access.consumers import EXHIBITION, IMAGE_EDITING
from model_access.adapters import IMAGE_NODE


def node(kind, **inputs):
    return {'class_type': kind, 'inputs': inputs}


def badge(**request):
    return node('DAELAB.BadgeApp88TargetOnlyV1', request_json=json.dumps(request))


class CloudSlotsTests(unittest.TestCase):
    def test_extension_urls_match_direct_imports(self):
        # ES modules with different query strings register twice in Desktop.
        from model_access.runtime import MODEL_UI_REVISIONS
        web = Path(__file__).resolve().parents[1] / 'web'
        for module in web.glob('*.*js'):
            imports = re.findall(r"""['"]\./([\w.-]+\.js)\?v=([\w.-]+)['"]""", module.read_text(encoding='utf-8'))
            for name, rev in imports:
                if name in MODEL_UI_REVISIONS:
                    self.assertEqual(rev, MODEL_UI_REVISIONS[name], (module.name, name))

    def test_only_verified_table_graphs_can_bypass_local_admission(self):
        for partner in (IMAGE_NODE, 'ByteDance2ReferenceNodeV2', 'MinimaxHailuo03TextToVideoNode'):
            graph = {'input': node('LoadImage'), 'api': node(partner), 'save': node('SaveVideo')}
            marker = table_metadata(graph, {'requestId': 'test'})
            self.assertIsNotNone(marker)
            self.assertEqual(native_requirements(graph, marker), (1, True))
            self.assertFalse(native_requirements(graph, dict(marker))[1])
            for extra in (node('KSampler'), node(partner), None, {}, node([])):
                changed = {**graph, 'changed': extra}
                self.assertIsNone(table_metadata(changed, marker))
                self.assertFalse(native_requirements(changed, marker)[1])
        for graph in (None, [], {}, {'x': node('LoadImage')}):
            self.assertIsNone(table_metadata(graph, {}))

    def test_badge_expansion_reserves_independent_variants(self):
        graph = {'200': badge(stage='build', count=3), '113': node('SaveImage')}
        self.assertEqual(cloud_requirements(graph, {}), (1, True))
        graph['201'] = badge(stage='local', apply=True, count=2)
        self.assertEqual(cloud_requirements(graph, {}), (3, True))
        graph['200']['class_type'] = 'DAELAB.BadgeApp87V1'
        self.assertEqual(cloud_requirements(graph, {}), (5, True))
        graph['202'] = node('KSampler')
        self.assertEqual(cloud_requirements(graph, {}), (5, False))

    def test_exhibition_and_multi_output_edits(self):
        graph = {'790': node('SeedreamExhibitionPromptBuilder'), '966': node('PreviewAny'),
                 '1040': node(IMAGE_NODE, n=4), '1067': node('SaveImage')}
        self.assertEqual(cloud_requirements(graph, {}), (1, False))
        self.assertEqual(cloud_requirements(graph, {EXHIBITION: {}}), (1, True))
        graph['additional'] = node(IMAGE_NODE)
        self.assertEqual(cloud_requirements(graph, {IMAGE_EDITING: {}}), (2, True))
        for local in ('LoadSAM3Model', 'RMBG', 'QwenMultiangleCameraNode', 'Unknown'):
            self.assertEqual(cloud_requirements({**graph, 'local': node(local)}, {EXHIBITION: {}}), (2, False))

    def test_preview_local_and_malformed_requests_are_not_cloud(self):
        for n in (badge(stage='local', apply=False), badge(stage='effect'), badge(stage='unknown'),
                  badge(stage='build', count=True), badge(stage='build', count=9),
                  node('DAELAB.BadgeApp87V1', request_json='{'), node('SaveImage'), {}, None):
            with self.subTest(node=n):
                self.assertEqual(cloud_requirements({'200': n}, {IMAGE_EDITING: {}}), (0, False))
