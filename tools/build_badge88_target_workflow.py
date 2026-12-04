"""Fork current 8.7 without changing its settings; only restrict local sampling."""
import copy
import json
from pathlib import Path
import uuid



def build(source):
    result = copy.deepcopy(source)
    old_id = result['id']
    new_id = str(uuid.uuid5(uuid.NAMESPACE_URL, 'DAELAB.BadgeWorkflow.8.8.TargetOnly'))
    result = json.loads(json.dumps(result).replace(old_id,new_id))
    extra = result['extra']
    extra.pop('daelabBadgeLocalMaterialsV1',None)
    extra['daelabBadgeTargetOnlyV1'] = {'version':1}
    meta = extra['daelabBadgePrototypeV1']
    meta['description'] = 'Badge 8.8 · 基于编辑目标图取色'
    meta.pop('gptColorMap',None)
    nodes = {n['id']:n for n in result['nodes']}
    executor = nodes[extra['daelabBadgeExecutionV1']['executorNodeId']]
    executor.update(type='DAELAB.BadgeApp88TargetOnlyV1',title='#8.8 阶段执行')
    executor['properties']['Node name for S&R'] = executor['type']
    executor['widgets_values'] = ['{}']
    executor['widgets_values_named'] = {'request_json':'{}'}
    hierarchy = json.loads(nodes[95]['properties']['boolean_list_items'])
    for item in hierarchy:
        if item['id'] == 'badge.post.local.color_id_map':item['value'] = False
    encoded=json.dumps(hierarchy,ensure_ascii=False,separators=(',',':'))
    nodes[95]['properties']['boolean_list_items']=encoded
    nodes[95]['widgets_values']=[encoded]
    nodes[95]['widgets_values_named']['config_json']=encoded
    return result


if __name__ == '__main__':
    from argparse import ArgumentParser

    parser = ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    workflow = build(json.loads(args.source.read_text(encoding='utf-8')))
    with args.destination.open('x', encoding='utf-8') as file:
        file.write(json.dumps(workflow, ensure_ascii=False, indent=2) + '\n')
