"""Owned Partner requests. A local interrupt is not a provider cancellation receipt."""
import asyncio
from dataclasses import dataclass, field
from functools import wraps
import logging
import re

_log = logging.getLogger(__name__)
_IMAGE = re.compile(r'/v2/models/openai/gpt-image-[\w.-]+/requests')
_REMOTE = re.compile(r'[A-Za-z0-9_-]{1,200}')
_VIDEO = {
    '/proxy/byteplus/api/v3/contents/generations/tasks': ('comfy-seedance', 'id'),
    '/proxy/minimax/v2/video_generation': ('comfy-minimax', 'task_id'),
}


@dataclass
class _Run:
    owner: str | None
    grouped: bool = False
    sending: bool = False
    requested: bool = False
    images: set = field(default_factory=set)
    attempted: set = field(default_factory=set)


def _cancelled(data, path):
    if not isinstance(data, dict) or data.get('request_id', path.rsplit('/', 1)[-1]) != path.rsplit('/', 1)[-1]:
        return False
    status = str(data.get('status', '')).upper()
    return (status in {'CANCELLED', 'CANCELED'}
            or (status == 'COMPLETED' and str(data.get('error_type', '')).lower() in {'cancelled', 'canceled'})
            or (not status and data.get('cancelled') is True))


class PartnerRequests:
    """Only reserved DAELab media prompts participate. Never retain auth or response bodies."""

    def __init__(self, queue, runs):
        self.queue, self.runs = queue, runs
        self.active = {}
        self.record_video = None
        self.record_cancelled = None

    def begin(self, prompt_id, owner, slots=1):
        self.active[prompt_id] = _Run(owner, grouped=slots > 1)

    def end(self, prompt_id):
        self.active.pop(prompt_id, None)

    def defer(self, prompt_id):
        # The queue mutex orders a user's interrupt against the first billable POST.
        with self.queue.mutex:
            run = self.active.get(prompt_id)
            if run is None:
                return False
            # Dequeue precedes executor registration. Remember even an early
            # stop so the POST guard cannot race a not-yet-visible native flag.
            run.requested = True
            return run.sending

    def install(self, client, current_prompt_id):
        original = client.sync_op_raw
        if getattr(original, '_daelab_partner_requests', None) is not None:
            return False

        @wraps(original)
        async def request(cls, endpoint, **kwargs):
            prompt_id = current_prompt_id.get()
            run = self.active.get(prompt_id)
            if run is None:
                return await original(cls, endpoint, **kwargs)
            method, path = endpoint.method, endpoint.path
            if method == 'POST' and (_IMAGE.fullmatch(path) or path in _VIDEO):
                # While submission is outstanding, do not throw its only receipt away.
                with self.queue.mutex:
                    if run.requested and run.grouped and run.sending:
                        # A late branch is still free to stop. Marking the whole
                        # prompt interrupted here would terminate its paid siblings.
                        raise self.runs.partner_interrupt('Partner branch stopped before submission')
                    if run.requested or self.runs.interrupted(prompt_id, lambda: False):
                        self._confirmed_stop(prompt_id)
                    run.sending = True
                result = await original(cls, endpoint, **kwargs)
                if isinstance(result, dict):
                    await self._remember(run, prompt_id, path, result)
                return result
            if method == 'GET' and path.endswith('/status') and path[:-7] in run.images:
                base = path[:-7]
                # One accepted branch must not kill the pollers of other billable
                # branches in the same native prompt. Drain a submitted group.
                if run.requested and not run.grouped and base not in run.attempted:
                    run.attempted.add(base)
                    response = await self._cancel(original, cls, client.ApiEndpoint(path=base + '/cancel', method='PUT'))
                    if _cancelled(response, base):
                        await self._image_stopped(run, prompt_id, base)
                result = await original(cls, endpoint, **kwargs)
                if not run.grouped and _cancelled(result, base):
                    run.attempted.add(base)
                    await self._image_stopped(run, prompt_id, base)
                return result
            if method == 'PUT' and path.endswith('/cancel') and path[:-7] in run.attempted:
                # The native poller's interruption handler also tries to send a PUT.
                return {}
            return await original(cls, endpoint, **kwargs)

        request._daelab_partner_requests = self
        client.sync_op_raw = request
        return True

    def _confirmed_stop(self, prompt_id):
        self.runs.executor.interrupt(prompt_id)
        raise self.runs.partner_interrupt('Partner task stopped')

    async def _image_stopped(self, run, prompt_id, base):
        if run.owner and self.record_cancelled:
            try:
                await asyncio.to_thread(self.record_cancelled, run.owner, prompt_id,
                                        'comfy-gpt-image', base.rsplit('/', 1)[-1], cancelled=True)
            except Exception:
                _log.error('Could not persist Studio cancellation confirmation for %s', prompt_id)
        self._confirmed_stop(prompt_id)

    async def _remember(self, run, prompt_id, path, result):
        if path not in _VIDEO:
            key = result.get('request_id')
            if isinstance(key, str) and _REMOTE.fullmatch(key):
                run.images.add(path + '/' + key)
        elif run.owner and self.record_video:
            provider, field_name = _VIDEO[path]
            key = result.get(field_name)
            if isinstance(key, str) and _REMOTE.fullmatch(key):
                try:
                    await asyncio.to_thread(self.record_video, run.owner, prompt_id, provider, key)
                except Exception:
                    # A write failure must not stop the original poll or issue a replacement.
                    _log.error('Could not persist the original Studio video receipt for %s', prompt_id)

    @staticmethod
    async def _cancel(send, cls, endpoint):
        try:
            return await send(cls, endpoint, timeout=10, max_retries=0, max_retries_on_rate_limit=0,
                              wait_label='Cancelling task', monitor_progress=False,
                              final_label_on_success=None, idempotent=False)
        except Exception:
            _log.info('Partner cancellation not confirmed, continuing the original request')
            return None
