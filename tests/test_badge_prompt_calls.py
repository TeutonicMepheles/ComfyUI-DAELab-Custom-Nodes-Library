"""Compare the historical graph with reviewed v4 routes without making any model calls."""
from copy import deepcopy
import hashlib
import importlib
import json
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

import numpy as np
import torch

from badge_prompt_baseline_support import baseline_content

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = types.ModuleType('badge_calls_test_package')
PACKAGE.__path__ = [str(ROOT)]
sys.modules.setdefault(PACKAGE.__name__, PACKAGE)
assembler = importlib.import_module(PACKAGE.__name__ + '.nodes.badge_app_87.prompt_assembler')
node = importlib.import_module(PACKAGE.__name__ + '.nodes.badge_app_87.node')
img = np.full((1024, 1024, 4), 255, np.uint8)
img[256:768, 256:768, :3] = [170, 0, 0]


def norm(value):
    if isinstance(value, torch.Tensor):
        return {'shape': list(value.shape), 'sha256': hashlib.sha256(value.numpy().tobytes()).hexdigest()}
    if isinstance(value, dict):
        return {key: norm(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [norm(item) for item in value]
    return value


def run(module, request):
    calls = []
    stub = types.ModuleType('comfy_execution.graph_utils')

    class Graph:
        def node(self, kind, id=None, **inputs):
            calls.append({'kind': kind, 'id': id, 'inputs': norm(inputs)})
            return types.SimpleNamespace(out=lambda index: [id or kind, index])

        def finalize(self):
            return {}

    stub.GraphBuilder = Graph
    with patch.dict(sys.modules, {'comfy_execution.graph_utils': stub}), patch.object(module, 'load_source', return_value=img):
        if request['stage'] == 'local':
            preview = module.BadgeApp87V1().execute(json.dumps(request))
            if calls:
                raise AssertionError('A local preview must not dispatch a generation graph.')
            request = {**request, 'apply': True, 'preview_token': preview['ui']['badge87_report'][0]['preview_token']}
        result = module.BadgeApp87V1().execute(json.dumps(request))
    return calls, result


def expected_graph(case):
    """Only transform the two intentional topology changes since b4ec184."""
    request = case['request']
    calls = deepcopy(case['calls'])
    if request['stage'] == 'build' and request.get('interaction_revision') == 2:
        # Source colours are now enforced on the initial call, without a second charge.
        return [call for call in calls if call['id'] != 'color_finish_0']
    if request['stage'] != 'local' or request['edit_mode'] != 'material':
        return calls

    # The same old mask still drives the guide, constraint and composites. Gold
    # also gets its own intrinsic colour guide. No alpha mask goes to the API.
    by_id = {call['id']: call['inputs'] for call in calls}
    inputs = by_id['generate']
    base = inputs['model.images.image_1']
    mask = inputs.pop('model.mask')
    guides = []

    def guide(name, color):
        guides.append({'kind': 'DAELAB.Badge87IntrinsicGuideV1', 'id': name,
                       'inputs': {'image': base, 'mask': mask, 'color': color}})
        return [name, 0]

    inputs['model.images.image_2'] = guide('generate_locator_guide', '#ff2f8f')
    if request['material']['material_id'] == 'satin_gold':
        inputs['model.images.image_1'] = guide('generate_intrinsic_guide', '#c8a86b')
    else:
        by_id['local_material_constraint_0']['color_policy'] = 'preserve'
    return guides + calls


class FrozenCallsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures = ROOT / 'tests/fixtures'
        cls.v4 = json.loads((fixtures / 'badge87_model_prompts_v4.json').read_text(encoding='utf-8'))
        archive = json.loads((fixtures / cls.v4['requests']).read_text(encoding='utf-8'))
        cls.cases = archive['cases']

    def assert_prompt_report(self, calls, result, release):
        records = result['ui']['badge87_report'][0]['prompt_calls']
        sent = [(c['id'] or 'color_map', c['inputs'].get('prompt', c['inputs'].get('map_prompt')))
                for c in calls if c['kind'] in ('OpenAIGPTImageNodeV2', 'DAELAB.BadgeColorIdMapV1')]
        self.assertEqual([(r['call'], r['text']) for r in records], sent)
        for record in records:
            self.assertEqual(record['release'], release)
            self.assertTrue(record['components'])
            self.assertEqual(record['sha256'], hashlib.sha256(record['text'].encode()).hexdigest())
        return records

    def test_archived_calls_for_unchanged_routes(self):
        # Only these routes still use the v1 template set and topology. The
        # other nine need post-v1 constraints or opaque material guides.
        with baseline_content(assembler):
            for index in (0, 2, 8, 9, 10, 11, 12, 13, 17, 18):
                case = self.cases[index]
                with self.subTest(case=index):
                    calls, result = run(node, case['request'])
                    self.assertEqual(calls, case['calls'])
                    self.assert_prompt_report(calls, result, 'badge87-baseline-v1')

    def test_complete_graph_and_recorded_model_prompts(self):
        self.assertEqual(len(self.cases), 19)
        self.assertEqual(len(self.v4['cases']), len(self.cases))
        for index, case in enumerate(self.cases):
            with self.subTest(case=index, stage=case['request']['stage']):
                actual, result = run(node, case['request'])
                records = self.assert_prompt_report(actual, result, self.v4['release'])
                digests = self.v4['cases'][index]
                self.assertCountEqual([(r['call'], r['sha256']) for r in records], digests.items())

                expected = expected_graph(case)
                # Compare text by its pinned digest and all other inputs verbatim.
                self.assertEqual(len(actual), len(expected))
                for current, old in zip(actual, expected):
                    if old['kind'] == 'OpenAIGPTImageNodeV2':
                        old['inputs']['prompt'] = digests[old['id']]
                        digest = hashlib.sha256(current['inputs']['prompt'].encode()).hexdigest()
                        current = {**current, 'inputs': {**current['inputs'], 'prompt': digest}}
                    self.assertEqual(current, old)

    def test_photography_local_semantics_and_material_routing(self):
        for index, case in enumerate(self.cases):
            request = case['request']
            with self.subTest(case=index, stage=request['stage']):
                _, result = run(node, request)
                old = {c['id']: c['inputs']['prompt'] for c in case['calls'] if 'prompt' in c['inputs']}
                for record in result['ui']['badge87_report'][0]['prompt_calls']:
                    name, text = record['call'], record['text']
                    templates = [item.get('template') for item in record['components']]
                    if request['stage'] in ('build', 'studio'):
                        if name == 'generate' or name.startswith('color_finish'):
                            for phrase in ('统一棚拍规则', '45%', '灰白色', '轮廓光', '固有色'):
                                self.assertIn(phrase, text)
                            single_pass = request.get('interaction_revision') == 2 and request['stage'] == 'build'
                            self.assertEqual('constraints/build_color_accuracy' in templates, single_pass)
                        else:
                            self.assertEqual(text, old[name])
                    elif request['stage'] == 'color_map':
                        self.assertEqual(text, case['calls'][0]['inputs']['map_prompt'])
                    elif request['edit_mode'] == 'semantic':
                        convergence = node.render('constraints/local_noise_convergence').strip()
                        self.assertEqual(text, old[name] + '\n\n' + convergence)
                        self.assertEqual(templates.count('constraints/local_noise_convergence'), 1)
                    elif name == 'generate':
                        material = request['material']['material_id']
                        locator = 'intrinsic_locator' if material == 'satin_gold' else 'region_locator'
                        self.assertEqual(templates, [f'references/{locator}', f'materials/{material}/opaque'])
                    else:
                        self.assertEqual('颜色例外：' in text, request['material']['material_id'] == 'satin_gold')


if __name__ == '__main__':
    unittest.main()
