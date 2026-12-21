"""Prompt optimization registers routes only; no workflow execution node."""

_server = None


def cloud_queue():
    # CNL may register these routes before model access installs the queue.
    policy = getattr(_server, '_daelab_cloud_queue', None)
    return policy if callable(getattr(policy, 'direct_cloud', None)) else None


def register():
    global _server
    from server import PromptServer
    _server = getattr(PromptServer, 'instance', None)
    from .api import register_routes
    register_routes()
