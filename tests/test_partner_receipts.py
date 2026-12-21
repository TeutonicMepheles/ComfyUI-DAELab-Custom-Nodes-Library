"""Offline contract tests for scoped Partner interruption on the Desktop queue."""
import asyncio
from contextvars import ContextVar
from types import SimpleNamespace
from threading import RLock
import unittest
from unittest.mock import Mock

from model_access.cloud_concurrency import PartnerRuns
from model_access.partner_receipts import PartnerRequests

IMAGE = '/v2/models/openai/gpt-image-2.5-sunburst/requests'
VIDEO = '/proxy/byteplus/api/v3/contents/generations/tasks'


class Interrupted(Exception):
    pass


class PartnerReceiptTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.current = ContextVar('caller', default='owned')
        self.running = [SimpleNamespace(prompt_id=k, interrupted=False) for k in ('owned', 'other')]
        self.runs = PartnerRuns(RuntimeError, Interrupted)
        self.runs.executor = SimpleNamespace(interrupt=Mock(), runs=self.running, turn_holder=None)
        self.hook = PartnerRequests(SimpleNamespace(mutex=RLock()), self.runs)
        self.runs.partner = self.hook
        self.calls = []
        self.stop = {'status': 'CANCELLATION_REQUESTED'}
        self.status = {'status': 'IN_PROGRESS'}
        self.sending, self.resume = asyncio.Event(), asyncio.Event()
        self.resume.set()

        async def send(cls, endpoint, **kwargs):
            self.calls.append((endpoint.method, endpoint.path))
            if endpoint.method == 'POST':
                self.sending.set()
                await self.resume.wait()
                return {'request_id': 'receipt', 'id': 'remote', 'task_id': 'second'}
            if endpoint.method == 'PUT':
                self.assertEqual(kwargs['max_retries'], 0)
                if isinstance(self.stop, Exception):
                    raise self.stop
                return self.stop
            return self.status

        self.client = SimpleNamespace(sync_op_raw=send, ApiEndpoint=SimpleNamespace)
        self.assertTrue(self.hook.install(self.client, self.current))
        self.hook.begin('owned', 'studio')

    async def request(self, method, path):
        return await self.client.sync_op_raw(None, SimpleNamespace(method=method, path=path))

    async def test_rejected_while_post_in_flight_preserves_poll_and_siblings(self):
        self.stop = ValueError('in-flight tasks cannot be cancelled')
        self.resume.clear()
        post = asyncio.create_task(self.request('POST', IMAGE))
        await self.sending.wait()
        self.runs.interrupt('owned')
        self.resume.set()
        self.assertEqual((await post)['request_id'], 'receipt')
        self.runs.interrupt('owned')
        self.runs.executor.interrupt.assert_not_called()
        path = IMAGE + '/receipt'
        self.assertEqual((await self.request('GET', path + '/status'))['status'], 'IN_PROGRESS')
        self.runs.interrupt('owned')
        self.status = {'status': 'COMPLETED'}
        self.assertEqual(await self.request('GET', path + '/status'), self.status)
        await self.request('GET', path)
        self.assertEqual(self.calls, [('POST', IMAGE), ('PUT', path + '/cancel'),
                                     ('GET', path + '/status'), ('GET', path + '/status'), ('GET', path)])
        self.runs.interrupt()
        self.runs.executor.interrupt.assert_called_once_with('other')

    async def test_only_terminal_confirmation_for_the_right_id_stops_the_native_run(self):
        await self.request('POST', IMAGE)
        self.hook.record_cancelled = Mock()
        self.runs.interrupt('owned')
        path = IMAGE + '/receipt'
        self.stop = {'status': 'CANCELLED', 'request_id': 'other'}
        await self.request('GET', path + '/status')
        self.runs.executor.interrupt.assert_not_called()
        self.status = {'status': 'COMPLETED', 'error_type': 'cancelled', 'request_id': 'receipt'}
        with self.assertRaises(Interrupted):
            await self.request('GET', path + '/status')
        self.runs.executor.interrupt.assert_called_once_with('owned')
        self.hook.record_cancelled.assert_called_once_with('studio', 'owned', 'comfy-gpt-image', 'receipt', cancelled=True)
        await self.request('PUT', path + '/cancel')
        self.assertEqual(sum(c[0] == 'PUT' for c in self.calls), 1)

    async def test_accepted_and_pending_put_have_distinct_outcomes(self):
        await self.request('POST', IMAGE)
        self.runs.interrupt('owned')
        await self.request('GET', IMAGE + '/receipt/status')
        self.runs.executor.interrupt.assert_not_called()
        self.hook.end('owned')
        self.hook.begin('owned', None)
        await self.request('POST', IMAGE)
        self.runs.interrupt('owned')
        self.stop = {'status': 'CANCELED'}
        with self.assertRaises(Interrupted):
            await self.request('GET', IMAGE + '/receipt/status')
        self.assertEqual(self.calls[-1], ('PUT', IMAGE + '/receipt/cancel'))

    async def test_native_stop_before_executor_registration_prevents_any_paid_post(self):
        self.running.clear()
        for prompt in ('owned', None):
            with self.subTest(prompt=prompt):
                self.hook.begin('owned', None)
                self.runs.interrupt(prompt)
                with self.assertRaises(Interrupted):
                    await self.request('POST', IMAGE)
                self.assertFalse(self.calls)
                self.hook.end('owned')

    async def test_dispatch_cannot_slip_between_defer_and_host_interrupt(self):
        # The request may acquire the queue lock before the host flag is set.
        self.assertFalse(self.hook.defer('owned'))
        with self.assertRaises(Interrupted):
            await self.request('POST', VIDEO)
        self.assertFalse(self.calls)

    async def test_unowned_runs_and_pre_dispatch_interrupts_are_native(self):
        self.assertFalse(self.hook.install(self.client, self.current))
        self.runs.interrupt('owned')
        self.runs.executor.interrupt.assert_called_once_with('owned')
        self.running[0].interrupted = True
        with self.assertRaises(Interrupted):
            await self.request('POST', IMAGE)
        self.assertFalse(self.calls)
        self.current.set('other')
        await self.request('POST', IMAGE)
        self.runs.interrupt('other')
        await self.request('GET', IMAGE + '/receipt/status')
        self.assertEqual([c[0] for c in self.calls], ['POST', 'GET'])
        self.runs.executor.interrupt.assert_called_with('other')

    async def test_video_receipt_is_correlated_once_and_cannot_trigger_a_second_post(self):
        self.hook.record_video = Mock()
        await self.request('POST', VIDEO)
        self.hook.record_video.assert_called_once_with('studio', 'owned', 'comfy-seedance', 'remote')
        self.runs.interrupt('owned')
        self.runs.executor.interrupt.assert_not_called()
        await self.request('GET', VIDEO + '/remote')
        with self.assertRaises(Interrupted):
            await self.request('POST', VIDEO)
        self.assertEqual([c[0] for c in self.calls], ['POST', 'GET'])
        self.hook.end('owned')
        self.assertFalse(self.hook.defer('owned'))
        self.hook.begin('owned', 'studio')
        await self.request('POST', '/proxy/minimax/v2/video_generation')
        self.hook.record_video.assert_called_with('studio', 'owned', 'comfy-minimax', 'second')

    async def test_staggered_group_rejects_a_late_post_without_interrupting_the_billed_branch(self):
        self.hook.begin('owned', None, 2)
        self.resume.clear()
        first = asyncio.create_task(self.request('POST', IMAGE))
        await self.sending.wait()
        self.runs.interrupt('owned')
        try:
            with self.assertRaises(Interrupted):
                await self.request('POST', IMAGE)
        finally:
            self.resume.set()
            await first
        self.runs.executor.interrupt.assert_not_called()
        self.status = {'status': 'COMPLETED'}
        self.assertEqual(await self.request('GET', IMAGE + '/receipt/status'), self.status)
        await self.request('GET', IMAGE + '/receipt')
        self.assertEqual(self.calls, [('POST', IMAGE), ('GET', IMAGE + '/receipt/status'), ('GET', IMAGE + '/receipt')])

    async def test_group_does_not_kill_or_cancel_a_sibling_after_dispatch(self):
        self.hook.begin('owned', None, 2)
        await self.request('POST', IMAGE)
        self.runs.interrupt('owned')
        await self.request('GET', IMAGE + '/receipt/status')
        self.assertEqual([c[0] for c in self.calls], ['POST', 'GET'])
        self.runs.executor.interrupt.assert_not_called()
