"""Built-in ownership contract for exactly the two matching DAELab packages.

Both archives carry this module. Read the peer's declaration as text only.
A missing, disabled or older package cannot opt another install into sharing.
"""
from pathlib import Path
import sys

STUDIO = 'ComfyUI-DAELab-Creative-Studio'
CNL = 'ComfyUI-DAELab-Custom-Nodes-Library'
CANVAS = 'ComfyUI-DAELab-Creative-Canvas'
_MARKERS = {STUDIO: 'backend/integrations/comfyui/paired_install.py',
            CNL: 'model_access/paired_install.py'}


def enabled(path):
    """Follow native package selection, including disabled and allowlisted installs."""
    if path.name.endswith('.disabled'):
        return False
    host = sys.modules.get('nodes')
    args = getattr(host, 'args', None)
    if getattr(args, 'disable_all_custom_nodes', False) and path.name not in getattr(args, 'whitelist_custom_nodes', ()):
        return False
    manager = getattr(host, 'comfyui_manager', None)
    if getattr(args, 'enable_manager', False) and manager and manager.should_be_disabled(str(path)):
        return False
    refusal = getattr(getattr(host, 'governance', None), 'pack_refusal', None)
    return not callable(refusal) or refusal(str(path)) is None


def active_packages(roots):
    found = {name: [] for name in (STUDIO, CNL, CANVAS)}
    for root in roots:
        for name, paths in found.items():
            path = Path(root) / name
            if (path / '__init__.py').is_file() and enabled(path) and path not in paths:
                paths.append(path)
    return found


def paired_profile(packages, package_root):
    """Allow only the matching v1 pair. Legacy layouts need explicit arbitration."""
    if packages[CANVAS] or any(len(packages[name]) != 1 for name in _MARKERS):
        return None
    if Path(package_root).resolve() not in {packages[name][0].resolve() for name in _MARKERS}:
        return None
    try:
        local = Path(__file__).read_text(encoding='utf-8')
        for name, rel in _MARKERS.items():
            marker = packages[name][0] / rel
            if marker.read_text(encoding='utf-8') != local:
                return None
    except (OSError, UnicodeError):
        return None
    return {
        'allowLegacyPackages': [CNL],
        'layerOwners': {key: 'studio' for key in ('canvas', 'business', 'generation', 'prompt-optimization')},
        'nodeOwners': {
            'DAELAB.Table': 'studio', 'DAELAB.ScriptParser': 'studio',
            'DAELAB.LLMStylePreviewB': 'studio', 'DAELAB.ComfyTV.GPTImageStoryboardStage': 'cnl',
        },
        'routeOwners': {key: 'studio' for key in (
            'POST /daelab/storyboard/import_document', 'POST /daelab/storyboard/parse-prompts',
            'POST /daelab/script-parser/document', 'POST /daelab/script-parser/normalize',
            'POST /daelab/script-parser/classify', 'GET /daelab/script-parser/ai-status',
        )},
        'routePrefixes': {'POST /daelab/prompt-optimization/': {
            'owner': 'studio',
            'allowedActions': ['polish', 'capabilities', 'estimate', 'lease', 'submit', 'query', 'recover',
                               'permit', 'advance', 'stop', 'interrupt', 'continue', 'skip', 'fence'],
        }},
        'extensionOwners': {key: 'studio' for key in (
            'DAELab.DataTable', 'DAELab.ScriptParser', 'DAELab.LLMStylePreview',
            'DAELab.PromptOptimization.Identity.v1',
        )},
    }
