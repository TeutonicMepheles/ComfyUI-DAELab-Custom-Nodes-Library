import json
import unittest

from model_access.cloud import cloud_requirements
from model_access.consumers import EXHIBITION, IMAGE_EDITING
from model_access.adapters import IMAGE_NODE


def node(kind, **inputs):
    return {'class_type': kind, 'inputs': inputs}


def badge(**request):
    return node('DAELAB.BadgeApp88TargetOnlyV1', request_json=json.dumps(request))


class CloudSlotsTests(unittest.TestCase):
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
