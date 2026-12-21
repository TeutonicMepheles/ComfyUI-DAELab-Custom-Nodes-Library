"""DAELab native cloud scheduling v1, bundled with each standalone plugin.

The Studio host adapter owns this file. CNL ships the same source. Each plugin
registers its own callbacks on one PromptServer, without importing its peer.
"""
import asyncio
from collections import deque
from contextlib import asynccontextmanager
from contextvars import ContextVar
import heapq
import json
import logging
from pathlib import Path
import threading

from .partner_receipts import PartnerRequests

CLOUD_LIMIT = 10
_log = logging.getLogger(__name__)


class CloudQueue:
    """One native worker. The queue mutex protects reservations in either layout."""
    def __init__(self, server, *, bind_executor, limit=CLOUD_LIMIT):
        self.server = server
        self.queue = server.prompt_queue
        self.limit = limit
        self.original_get = self.queue.get
        self.original_done = self.queue.task_done
        self.reservations = {}
        self.direct_active = set()
        self.direct_pending = deque()
        self.bind_executor = bind_executor
        self.cloud_only = ContextVar('daelab_cloud_only_submission', default=False)
        self.resources = None
        self.studio = None
        self.text_active = None
        self.cnl = None
        self.partner = None

    def attach_studio(self, resources, classify, text_active):
        # Registration finishes before the native worker accepts any prompt.
        # A CNL-first installation adopts Studio's dispatch gate exactly once.
        with self.queue.mutex:
            if self.resources is resources:
                return
            if (self.resources is not None or self.reservations or self.queue.currently_running
                    or self.direct_pending or self.direct_active):
                raise RuntimeError('Cannot replace active DAELab cloud capacity')
            resources.share_cloud_queue(self.limit, lambda: self.queue.on_change())
            self.resources, self.studio, self.text_active = resources, classify, text_active

    def requirements(self, graph, metadata):
        if self.studio is not None:
            item = self.studio(graph, metadata)
            if item is not None:
                return item
        if self.cnl is not None:
            slots, pure = self.cnl(graph, metadata)
            return slots, pure, None
        # A previous CNL build may still expose its application classifier.
        classify = getattr(self.server, '_daelab_cnl_cloud_requirements', None)
        if classify is None:
            return 0, False, None
        info = metadata.get('extra_pnginfo') if isinstance(metadata, dict) else None
        workflow = info.get('workflow') if isinstance(info, dict) else None
        slots, pure = classify(graph, workflow.get('extra', {}) if isinstance(workflow, dict) else {})
        return slots, pure, None

    def reserve(self, slots, owner):
        if self.resources is not None:
            return self.resources.try_native_cloud(slots, worker=owner)
        if sum(self.reservations.values()) + len(self.direct_active) + slots <= self.limit:
            return slots
        return None

    def release(self, keys):
        if keys and self.resources is not None:
            self.resources.finish_native_cloud(keys)
        elif keys:
            self._grant_direct()

    def _grant_direct(self):
        # Native completion runs on the executor thread. Grant under the same
        # mutex as native dispatch, then notify the HTTP loop that owns the future.
        while self.direct_pending and self.reserve(1, None):
            ready = self.direct_pending.popleft()
            self.direct_active.add(ready)
            try:
                ready.get_loop().call_soon_threadsafe(
                    lambda f=ready: None if f.done() else f.set_result(None))
            except RuntimeError:
                self.direct_active.discard(ready)

    @asynccontextmanager
    async def direct_cloud(self):
        """One CNL text operation including remote polling, without a native prompt."""
        if self.resources is not None:
            async with self.resources.lease('cloud'):
                yield
            return
        ready = asyncio.get_running_loop().create_future()
        with self.queue.mutex:
            self.direct_pending.append(ready)
            self._grant_direct()
        try:
            await ready
            yield
        finally:
            with self.queue.mutex:
                if ready in self.direct_pending:
                    self.direct_pending.remove(ready)
                else:
                    self.direct_active.discard(ready)
                    self._grant_direct()
                    self.queue.on_change()

    def local_busy(self, items):
        return any(not self.requirements(item[2], item[3])[1] for item in items)

    async def submit_if_cloud(self, request, handler):
        # Only bypass the physical GPU lease for a closed set of CNL graphs.
        # The CNL enqueue boundary checks again after all host replacements.
        try:
            data = await request.json()
        except (TypeError, ValueError):
            return None
        if not isinstance(data, dict) or not self.requirements(data.get('prompt'), data.get('extra_data'))[1]:
            return None
        token = self.cloud_only.set(True)
        try:
            return await handler(request)
        finally:
            self.cloud_only.reset(token)

    def submission_error(self, entry):
        slots, pure, _ = self.requirements(entry[2], entry[3])
        if self.cloud_only.get() and not pure:
            return '工作流在提交期间发生变化，需重新检查本地资源。'
        if slots > self.limit:
            return f'单次提交最多允许 {self.limit} 个并行云端请求，请分批提交。'
        return None

    def get(self, timeout=None):
        """Select the earliest runnable heap item without blocking the worker loop."""
        q = self.queue
        with q.mutex:
            if not q.queue:
                return None
            # Comfy assigns the executor's bound interrupt hook on worker startup,
            # after extension assembly. Bind only that worker, never its class.
            executor = getattr(q.interrupt_prompt, '__self__', None)
            if executor is not None and self.bind_executor is not None:
                q.interrupt_prompt = self.bind_executor(executor)
                self.bind_executor = None
            running = tuple(q.currently_running.values())
            running_ids = {entry[1] for entry in running}
            local_busy = self.local_busy(running)
            for index in sorted(range(len(q.queue)), key=lambda i: q.queue[i][:2]):
                entry = q.queue[index]
                if entry[1] in running_ids:
                    continue
                slots, pure, owner = self.requirements(entry[2], entry[3])
                if not pure and local_busy:
                    continue
                keys = None
                if slots:
                    keys = self.reserve(slots, owner)
                    if keys is None:
                        continue
                # Native get still owns the running snapshot, counter and notifications.
                # Restore the heap before releasing the same re-entrant queue mutex.
                if index:
                    q.queue[0], q.queue[index] = entry, q.queue[0]
                try:
                    item, item_id = self.original_get(timeout=0)
                    if keys:
                        self.reservations[item_id] = keys
                        if self.partner is not None and pure:
                            self.partner.begin(item[1], owner, slots)
                    return item, item_id
                except BaseException:
                    self.release(keys)
                    raise
                finally:
                    if index:
                        heapq.heapify(q.queue)
            return None

    def task_done(self, item_id, *args, **kwargs):
        with self.queue.mutex:
            entry = self.queue.currently_running.get(item_id)
            try:
                return self.original_done(item_id, *args, **kwargs)
            finally:
                if item_id not in self.queue.currently_running:
                    if self.partner is not None and entry is not None:
                        self.partner.end(entry[1])
                    self.release(self.reservations.pop(item_id, None))

    def snapshot(self):
        with self.queue.mutex:
            if self.resources is None:
                cloud = {'active': sum(self.reservations.values()) + len(self.direct_active),
                         'queued': len(self.direct_pending), 'retained': 0}
            else:
                cloud = self.resources.snapshot()['resources']['cloud']
            return {'limit': self.limit, 'nativeRunning': len(self.reservations),
                    'nativePending': sum(bool(self.requirements(i[2], i[3])[0]) for i in self.queue.queue),
                    **cloud}


class PartnerRuns:
    """Keep asynchronous Partner polling scoped to the owning prompt."""
    def __init__(self, native_interrupt, partner_interrupt):
        self.native_interrupt = native_interrupt
        self.partner_interrupt = partner_interrupt
        self.executor = None
        self.draining = {}
        self.partner = None

    def bind_executor(self, executor):
        execute = executor.execute_async
        failure = executor.handle_execution_error

        def report(run, prompt, outputs, executed, error, ex):
            if run.interrupted and isinstance(ex, self.partner_interrupt):
                ex = self.native_interrupt()
            return failure(run, prompt, outputs, executed, error, ex)

        async def execute_and_drain(*args, **kwargs):
            run = await execute(*args, **kwargs)
            # The native executor stops at the first failed node. Sibling API
            # tasks can still be active. Keep this prompt's slots until they end.
            pending = [t for results in run.pending_async_nodes.values() for t in results
                       if isinstance(t, asyncio.Task) and not t.done()]
            if pending:
                self.draining[run.prompt_id] = run
                try:
                    await asyncio.gather(*pending, return_exceptions=True)
                finally:
                    self.draining.pop(run.prompt_id, None)
            return run

        executor.handle_execution_error = report
        executor.execute_async = execute_and_drain
        self.executor = executor
        return self.interrupt

    def interrupt(self, prompt_id=None):
        # A failed native run has already left executor.runs, but its siblings
        # may still be polling. Forward the same scope to both sets of runs.
        if self.partner is not None:
            if prompt_id is None:
                with self.partner.queue.mutex:
                    prompts = set(self.partner.active)
                    prompts.update(run.prompt_id for run in (*self.executor.runs, *self.draining.values()))
                    for key in prompts:
                        if key is not None:
                            self.interrupt(key)
                return
            if self.partner.defer(prompt_id):
                return
        self.executor.interrupt(prompt_id)
        for run in tuple(self.draining.values()):
            if prompt_id is None or run.prompt_id == prompt_id:
                run.interrupted = True

    def interrupted(self, prompt_id, fallback):
        # The host records per-run interrupts, but its Partner HTTP poller checks
        # only the global flag of whichever prompt currently owns the CPU turn.
        executor = self.executor
        draining = self.draining.get(prompt_id)
        if draining is not None:
            return draining.interrupted
        if prompt_id is not None and executor is not None:
            for run in getattr(executor, 'runs', ()):
                if run.prompt_id == prompt_id:
                    return run.interrupted or (executor.turn_holder is run and fallback())
        return fallback()


def _configuration(user_directory):
    path = Path(user_directory) / 'daelab' / 'cloud-concurrency.json'
    try:
        raw = path.read_text(encoding='utf-8-sig')
    except FileNotFoundError:
        return None  # No external file required on a supported host.
    except (OSError, UnicodeError):
        return 'invalid-configuration'
    try:
        config = json.loads(raw)
    except (ValueError, RecursionError):
        return 'invalid-configuration'
    if (not isinstance(config, dict) or type(config.get('version')) is not int
            or config['version'] != 1 or type(config.get('enabled')) is not bool):
        return 'invalid-configuration'
    return None if config['enabled'] else 'disabled-by-configuration'


def _install(server, user_directory):
    reason = _configuration(user_directory)
    if reason:
        return None, reason
    try:
        from comfy.cli_args import args
        from comfy.model_management import InterruptProcessingException
        from comfy_api_nodes.util.common_exceptions import ProcessingInterrupted
        from comfy_execution.utils import current_prompt_id
        from comfy_api_nodes.util import _helpers
        from execution import PromptExecutor
        q = server.prompt_queue
        if getattr(args, 'max_concurrent_workflows', 1) != 1:
            return None, 'host-limit-conflict'
        if (not hasattr(args, 'max_concurrent_workflows') or not all(callable(getattr(q, key, None)) for key in
                           ('on_change', 'get', 'task_done', 'interrupt_prompt', 'interrupt_if_running'))
                or not isinstance(q.mutex, type(threading.RLock()))
                or not isinstance(q.queue, list) or not isinstance(q.currently_running, dict)
                or not all(callable(getattr(PromptExecutor, key, None)) for key in
                           ('wait_for_start', 'acquire_turn', 'interrupt', 'execute_async', 'handle_execution_error'))):
            return None, 'unsupported-host'
        original = _helpers.processing_interrupted
    except (ImportError, AttributeError):
        return None, 'unsupported-host'
    if not callable(original) or not callable(getattr(current_prompt_id, 'get', None)):
        return None, 'unsupported-host'
    runs = PartnerRuns(InterruptProcessingException, ProcessingInterrupted)
    policy = CloudQueue(server, bind_executor=runs.bind_executor)
    try:
        from comfy_api_nodes.util import client
    except ImportError:
        client = None
    if callable(getattr(client, 'sync_op_raw', None)) and callable(getattr(client, 'ApiEndpoint', None)):
        partner = PartnerRequests(q, runs)
        if partner.install(client, current_prompt_id):
            policy.partner = runs.partner = partner

    def interrupted():
        prompt_id = current_prompt_id.get()
        if prompt_id is None and policy.text_active is not None and policy.text_active():
            return False
        return runs.interrupted(prompt_id, original)

    q.get = policy.get
    q.task_done = policy.task_done
    _helpers.processing_interrupted = interrupted
    server._daelab_cloud_queue = policy
    # Reserve room for the single local workflow even at full cloud load.
    args.max_concurrent_workflows = CLOUD_LIMIT + 1
    _log.info('DAELab native queue enabled with %s shared cloud slots and one local workflow', CLOUD_LIMIT)
    return policy, None


def _register_status(server, registration):
    from aiohttp import web

    async def status(_request):
        policy = registration['policy']
        return web.json_response({
            'version': 1, 'enabled': policy is not None, 'reason': registration['reason'],
            'plugins': sorted(registration['plugins']),
            **(policy.snapshot() if policy else {'limit': None}),
        }, headers={'Cache-Control': 'no-store'})

    server.routes.get('/daelab/cloud-concurrency')(status)


def install_cloud_queue(server, user_directory, *, studio=None, cnl=None):
    """Register once during host assembly, regardless of which plugin loads first."""
    registration = getattr(server, '_daelab_cloud_registration_v1', None)
    if registration is None:
        # A previous Studio version may already own the worker. Never stack
        # another get/task_done or interrupt wrapper over it.
        if getattr(server, '_daelab_cloud_queue', None) is not None:
            _log.warning('DAELab cloud queue already owned by another version. Update both installed plugins.')
            return None
        policy, reason = _install(server, user_directory)
        registration = {'policy': policy, 'reason': reason, 'plugins': set()}
        server._daelab_cloud_registration_v1 = registration
        if reason:
            _log.warning('DAELab cloud concurrency inactive (%s)', reason)
        if hasattr(server, 'routes'):
            _register_status(server, registration)
    policy = registration['policy']
    if studio is not None:
        if policy:
            policy.attach_studio(*studio)
        registration['plugins'].add('studio')
    if cnl is not None:
        if policy:
            policy.cnl = cnl
        registration['plugins'].add('cnl')
    return policy
