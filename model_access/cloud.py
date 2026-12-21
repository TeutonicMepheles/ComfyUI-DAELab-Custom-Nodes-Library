"""Describe the maximum simultaneous Partner calls in a CNL application prompt."""
import json

from .adapters import IMAGE_NODE
from .catalog import AccessError
from .consumers import BADGE_NODES, EXHIBITION, IMAGE_EDITING, badge_compute_stage


# Only the application compilers' CPU preparation, composition and output nodes.
# A new node or an unpruned graph with a local model stays on the ordinary lane.
_SUPPORT = {
    'LoadImage', 'AppModeLoadImage', 'LoadImageMask', 'ThresholdMask', 'SolidMask',
    'ImageScale', 'PreviewAny', 'PreviewImage', 'SaveImage', 'PrimitiveInt',
    'PrimitiveStringMultiline', 'BooleanListHierarchy', 'BooleanListHierarchyGet',
    'SeedreamExhibitionPromptBuilder', 'GPTImage2MaterialPrompt',
    'BadgeMaterialConstraintV1', 'BadgeDeterministicComposite',
    'DAELAB.Badge87AuxiliaryImageV1', 'DAELAB.Badge87MaterialDiagnosticsV1',
}

# The table adapters construct exactly one Partner node per row. A normal
# JSON submission cannot claim their in-process marker or a Studio lease.
_TABLE_PARTNERS = {
    IMAGE_NODE, 'ByteDance2TextToVideoNode', 'ByteDance2FirstLastFrameNode',
    'ByteDance2ReferenceNodeV2', 'MinimaxHailuo03TextToVideoNode',
    'MinimaxHailuo03FirstLastFrameNode', 'MinimaxHailuo03ReferenceNode',
}
_TABLE_SUPPORT = {'LoadImage', 'LoadVideo', 'LoadAudio', 'SaveImage', 'SaveVideo'}


class _TableMedia(dict):
    """A native table prompt already validated by the CNL adapter."""


def table_metadata(graph, metadata):
    if not isinstance(graph, dict) or not isinstance(metadata, dict):
        return None
    kinds = [node.get('class_type') if isinstance(node, dict) else None for node in graph.values()]
    if not all(isinstance(kind, str) for kind in kinds):
        return None
    if (sum(kind in _TABLE_PARTNERS for kind in kinds) == 1
            and all(kind in _TABLE_PARTNERS or kind in _TABLE_SUPPORT for kind in kinds)):
        return _TableMedia(metadata)
    return None


def native_requirements(graph, metadata):
    if isinstance(metadata, _TableMedia) and table_metadata(graph, metadata) is not None:
        return 1, True
    info = metadata.get('extra_pnginfo') if isinstance(metadata, dict) else None
    workflow = info.get('workflow') if isinstance(info, dict) else None
    return cloud_requirements(graph, workflow.get('extra', {}) if isinstance(workflow, dict) else {})


def cloud_requirements(graph, extra):
    """Return (API width, cloud only). Mixed graphs also need local admission."""
    if not isinstance(graph, dict):
        return 0, False
    application = isinstance(extra, dict) and any(
        key in extra for key in (EXHIBITION, IMAGE_EDITING, 'daelabBadgeExecutionV1'))
    slots = 0
    pure = True
    for node in graph.values():
        if not isinstance(node, dict) or not isinstance(node.get('class_type'), str):
            return 0, False
        kind = node['class_type']
        if kind in BADGE_NODES:
            try:
                request = json.loads(node['inputs']['request_json'])
                if not isinstance(request, dict) or not badge_compute_stage(request):
                    return 0, False
            except (KeyError, TypeError, ValueError, AccessError, RecursionError):
                return 0, False
            # Each variant can have its own chain of material edits. The steps
            # in a chain depend on its previous image, but variants can overlap.
            count = request.get('count', 1)
            if type(count) is not int or not 1 <= count <= 8:
                return 0, False
            # Current builds send a single n-image request. Older builds may
            # also render independent regions and colour finishes per variant.
            refined = kind == 'DAELAB.BadgeApp88TargetOnlyV1' or request.get('interaction_revision') == 2
            single = (request['stage'] == 'build' and refined and request.get('edit_mode') != 'region_materials')
            slots += 1 if single or request['stage'] in ('studio', 'color_map') else count
            application = True
        elif kind == IMAGE_NODE:
            # n images in a single native GPT Image request use one API call.
            slots += 1
        elif kind not in _SUPPORT:
            pure = False
    return slots, bool(slots and application and pure)
