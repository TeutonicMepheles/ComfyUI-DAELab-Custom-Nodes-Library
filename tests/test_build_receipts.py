"""Native generation reservation, disconnect, retry and cancellation boundaries."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from tempfile import TemporaryDirectory
from threading import Barrier, RLock
import unittest
from unittest.mock import patch
from uuid import uuid4

from model_access.edit_recovery import EditReceipts, ChangedClaim


class TestBuildReceipts(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ledger = EditReceipts(tmp.name)
        self.scope = ["file:workflows/sample.json", "build", "badge"]
        self.pending, self.running, self.history = [], [], {}

    def get_current_queue_volatile(self):
        return self.running, self.pending

    def get_history(self, prompt_id):
        return {prompt_id: self.history[prompt_id]} if prompt_id in self.history else {}

    def action(self, action, claim=None, scope=None, user="default", reviewed=None):
        return self.ledger.action(user, {"scope": scope or self.scope, "action": action,
                                         "claimId": claim or str(uuid4()), "reviewedId": reviewed}, self)

    def start(self):
        claim = self.action("build_claim")["promptId"]
        self.ledger.dispatch("default", claim, build=True)
        return claim

    def test_one_native_dispatch_across_tabs(self):
        def attempt(_):
            try:
                return self.action("build_claim")["promptId"]
            except ChangedClaim:
                return None

        with ThreadPoolExecutor(6) as pool:
            claims = list(filter(None, pool.map(attempt, range(6))))
        self.assertEqual(len(claims), 1)
        claim = claims[0]
        self.ledger.dispatch("default", claim, build=True)
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("default", claim, build=True)
        for queue, phase in ((self.pending, "sent"), (self.running, "complete")):
            queue.append((0, claim))
            self.assertEqual(self.action("build_resolve", claim), {"promptId": claim, "phase": phase})
            self.action("build_ack", claim)
            with self.assertRaises(ChangedClaim):
                self.action("build_claim")
            queue.clear()
        self.assertNotEqual(self.action("build_claim")["promptId"], claim)

    def test_revocation_fences_late_prompt_and_cannot_remove_successor(self):
        claim = self.action("build_claim")["promptId"]
        self.assertIsNone(self.action("build_resolve", claim))
        other = self.action("build_claim")["promptId"]
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("default", claim, build=True)
        for verb in ("build_resolve", "build_ack", "forget", "rejected"):
            with self.assertRaises(ChangedClaim):
                self.action(verb, claim)
        self.assertEqual(self.action("read")["id"], other)

    def test_resolution_and_native_enqueue_are_mutually_exclusive(self):
        for _ in range(12):
            claim = self.action("build_claim")["promptId"]
            barrier = Barrier(2)

            def dispatch():
                barrier.wait()
                try:
                    self.ledger.dispatch("default", claim, build=True)
                except ChangedClaim:
                    return False
                self.history[claim] = {"status": {"status_str": "success", "completed": True}}
                return True

            with ThreadPoolExecutor(1) as pool:
                native = pool.submit(dispatch)
                barrier.wait()
                try:
                    result = self.action("build_resolve", claim)
                except ChangedClaim:
                    # The reservation can precede insertion into the queue.
                    self.assertTrue(native.result())
                    result = self.action("build_resolve", claim)
                self.assertEqual(native.result(), result is not None)
            if result:
                self.assertEqual(result["promptId"], claim)
                self.action("build_ack", claim)

    def test_fresh_window_must_acknowledge_a_lost_terminal_reply_before_retry(self):
        claim = self.start()
        self.history[claim] = {"status": {"status_str": "error", "completed": False}}
        self.assertEqual(self.action("build_claim"), {"promptId": claim, "phase": "sent"})
        self.assertEqual(self.action("build_resolve", claim)["promptId"], claim)
        self.action("build_ack", claim)
        self.assertNotEqual(self.start(), claim)

    def test_unavailable_or_missing_queue_never_implies_accepted_or_retryable(self):
        claim = self.start()
        for state in (None, [(0, None)], [{"id": claim}], []):
            self.running = state
            with self.assertRaises(ChangedClaim):
                self.action("build_resolve", claim)
            with self.assertRaises(ChangedClaim):
                self.action("build_claim")
        with patch.object(self, "get_history", side_effect=ConnectionResetError):
            with self.assertRaises(ChangedClaim):
                self.action("build_claim")
        self.assertEqual(self.action("read")["promptId"], claim)

    def test_expired_claim_is_fenced_and_missing_dispatch_requires_warning(self):
        with patch("model_access.edit_recovery.time", return_value=100):
            claim = self.action("build_claim")["promptId"]
        current = self.start()
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("default", claim, build=True)
        with closing(self.ledger.connect()) as db, db:
            db.execute("UPDATE edit_clock SET updated_at=1 WHERE claim=?", (current,))
        self.assertEqual(self.action("build_claim"), {"promptId": current, "phase": "sent"})

    def test_owners_stages_and_documents_are_independent(self):
        claim = self.start()
        self.running.append((0, claim))
        for scope in (["draft:other", "build", "badge"], [*self.scope[:2], "exhibition"]):
            with self.assertRaises(ChangedClaim):
                self.action("build_resolve", claim, scope=scope)
            self.assertNotEqual(self.action("build_claim", scope=scope)["promptId"], claim)
        self.assertIsNone(self.action("read", user="someone-else"))
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("someone-else", claim, build=True)
        with self.assertRaises(ChangedClaim):
            self.action("forget", claim)
        self.assertEqual(self.action("read")["phase"], "sent")

    def test_restart_warns_before_replacing_unobserved_job_and_rejects_late_ack(self):
        claim = self.start()
        self.ledger = EditReceipts(self.ledger.path.parent.parent)
        with self.assertRaises(ChangedClaim):
            self.action("build_ack", claim)
        self.assertEqual(self.action("build_claim"), {"promptId": claim, "phase": "sent"})
        with self.assertRaises(ChangedClaim):
            self.action("build_checked", claim)
        self.assertEqual(self.action("build_claim")["promptId"], claim)
        self.assertNotEqual(self.action("build_claim", reviewed=claim)["promptId"], claim)

    def test_pre_restart_reservation_cannot_be_dispatched_as_a_build_or_an_edit(self):
        claim = self.action("build_claim")["promptId"]
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("default", claim)
        self.ledger = EditReceipts(self.ledger.path.parent.parent)
        with self.assertRaises(ChangedClaim):
            self.ledger.dispatch("default", claim, build=True)
        self.assertNotEqual(self.start(), claim)

    def test_lost_warning_and_other_windows_never_authorize_a_successor(self):
        old = self.start()
        self.history[old] = {"status": {"status_str": "success", "completed": True}}
        for _ in range(3):
            self.assertEqual(self.action("build_claim"), {"promptId": old, "phase": "sent"})
        self.running.append((0, old))
        with self.assertRaises(ChangedClaim):
            self.action("build_claim", reviewed=old)
        self.running.clear()
        new = self.action("build_claim", reviewed=old)["promptId"]
        with self.assertRaises(ChangedClaim):
            self.action("build_claim", reviewed=old)
        self.assertEqual(self.action("read")["id"], new)

    def test_only_native_pending_removal_can_bypass_missing_history_grace(self):
        self.mutex, self.queue = RLock(), self.pending

        def erase(predicate):
            with self.mutex:
                match = next((x for x in self.queue if predicate(x)), None)
                if match is None:
                    return False
                if len(self.queue) == 1:
                    self.wipe_queue()
                else:
                    self.queue.remove(match)
                return True

        self.wipe_queue, self.delete_queue_item = self.queue.clear, erase
        self.ledger.observe_deletions(self)
        first = self.start()
        self.history[first] = {"status": {"status_str": "success", "completed": True}}
        self.history.clear()
        self.assertFalse(self.delete_queue_item(lambda x: x[1] == first))
        with self.assertRaises(ChangedClaim):
            self.action("build_claim", reviewed=first)
        self.pending.extend([(0, first), (1, "other")])
        self.assertTrue(self.delete_queue_item(lambda x: x[1] == first))
        self.assertEqual(self.pending, [(1, "other")])
        second = self.start()
        self.pending.append((2, second))
        self.wipe_queue()
        third = self.start()
        self.pending.append((3, third))
        self.assertTrue(self.delete_queue_item(lambda x: x[1] == third))
        self.assertNotEqual(self.start(), third)
