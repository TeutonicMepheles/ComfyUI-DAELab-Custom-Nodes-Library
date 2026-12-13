from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

from model_access.edit_recovery import EditReceipts, ChangedClaim


class Queue:
    def __init__(self):
        self.running, self.pending = [], []
        self.history = {}

    def get_current_queue_volatile(self):
        return self.running, self.pending

    def get_history(self, prompt_id):
        return {prompt_id: self.history[prompt_id]} if prompt_id in self.history else {}


class TestEditReceipts(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.ledger = EditReceipts(directory.name)
        self.queue = Queue()
        self.scope = ["file:workflows/a.json", "local", "42"]

    def call(self, action, claim=None, scope=None, owner="default", **extra):
        return self.ledger.action(owner, {"action":action,"scope":scope or self.scope,"claimId":claim,**extra}, self.queue)

    def claim(self, scope=None):
        claim = str(uuid4())
        return self.call("claim", claim, scope=scope, task={"id":claim,"outputIds":["90"],"base":{},"mode":"test","baseKey":"test","at":0})

    def test_concurrent_claim_survives_restart_and_allows_only_one_dispatch(self):
        def attempt(_):
            try: return self.claim()["id"]
            except ChangedClaim: return None
        with ThreadPoolExecutor(4) as pool:
            claims = [value for value in pool.map(attempt,range(4)) if value]
        self.assertEqual(len(claims),1)
        self.ledger = EditReceipts(Path(self.ledger.path).parent.parent)
        self.assertEqual(self.call("read")["id"],claims[0])
        self.ledger.dispatch("default",claims[0])
        with self.assertRaises(ChangedClaim): self.ledger.dispatch("default",claims[0])
        with self.assertRaises(ChangedClaim): self.call("rejected",claims[0])

    def test_late_callbacks_do_not_touch_successor_or_other_document(self):
        old = self.claim()["id"]
        self.call("forget",old)
        new = self.claim()["id"]
        other = self.claim(["file:workflows/copy.json", "local", "42"])
        self.assertNotEqual(new,other["id"])
        for action in ["ack","complete","forget","rejected"]:
            with self.assertRaises(ChangedClaim): self.call(action,old,promptId=str(uuid4()))
        self.assertEqual(self.call("read")["id"],new)
        self.assertIsNone(self.call("read",owner="another-user"))

    def test_predispatch_rejection_clears_only_its_own_claim(self):
        first = self.claim()["id"]
        self.call("rejected",first)
        self.assertIsNone(self.call("read"))
        second = self.claim()["id"]
        ack = str(uuid4())
        with self.assertRaises(ChangedClaim): self.call("ack",second,promptId=ack)
        self.assertEqual(self.call("read")["promptId"],second)
        self.assertEqual(self.call("ack",second,promptId=second)["promptId"],second)
        self.assertEqual(self.call("complete",second)["phase"],"complete")
        self.assertNotEqual(self.claim()["id"],second)

    def test_legacy_missing_claim_is_archived_without_replaying(self):
        for phase in ("claimed", "sent", "complete"):
            claim = str(uuid4())
            task = {"id":claim, "promptId":claim, "at":1000, "outputIds":["90"]}
            with closing(self.ledger.connect()) as db, db:
                db.execute("INSERT INTO edits VALUES(?,?,?,?,?)",
                           ("default", json.dumps(self.scope), claim, phase, json.dumps(task)))
            self.assertIsNone(self.call("reconcile", claim))
            self.assertIsNone(self.call("read"))
            with closing(self.ledger.connect()) as db:
                archived = db.execute("SELECT task,phase,reason FROM edit_archive WHERE claim=?", (claim,)).fetchone()
            self.assertEqual(archived, (json.dumps(task), phase, "missing"))
            with self.assertRaises(ChangedClaim):
                self.ledger.dispatch("default", claim)
            with self.assertRaises(ChangedClaim):
                self.call("claim", claim, task=task)

    def test_dispatch_renews_grace_before_queue_put(self):
        with patch("model_access.edit_recovery.time", return_value=10):
            claim = self.claim()["id"]
            self.assertEqual(self.call("reconcile",claim)["phase"], "claimed")
        self.ledger.dispatch("default",claim)
        self.assertEqual(self.call("reconcile",claim)["phase"], "sent")
        with patch("model_access.edit_recovery.time", return_value=10**10):
            self.assertIsNone(self.call("reconcile",claim))

    def test_queue_or_uncertain_host_keeps_old_claim(self):
        with patch("model_access.edit_recovery.time", return_value=10):
            claim = self.claim()["id"]
        for group in (self.queue.running, self.queue.pending):
            for entry in ((1,claim,{}), (), (1,None)):
                group.append(entry)
                self.assertEqual(self.call("reconcile",claim)["id"],claim)
                group.clear()
        for record in (None, {}, {"status":{"status_str":"success"}, "outputs":{}},
                       {"status":{"status_str":"error"}, "outputs":{"90":{"images":None}}}):
            self.queue.history[claim] = record
            self.assertEqual(self.call("reconcile",claim)["id"],claim)
        with patch.object(self.queue, "get_history", side_effect=RuntimeError):
            self.assertEqual(self.call("reconcile",claim)["id"],claim)
        self.queue = None
        self.assertEqual(self.call("reconcile",claim,history={},running=[],pending=[])["id"],claim)

    def test_only_terminal_history_missing_requested_images_releases(self):
        image = {"images":[{"filename":"ok.png","type":"output"}]}
        for state in ("success","error"):
            status = {"status_str":state, "completed":state == "success"}
            for outputs in ({}, {"42":image}, {"90":image, "91":{"images":[]}}):
                claim = str(uuid4())
                self.call("claim",claim,task={"id":claim,"outputIds":["90","91"],"base":{},
                                              "mode":"test","baseKey":"test","at":0})
                self.queue.history[claim] = {"status":status, "outputs":{"90":image,"91":image}}
                self.assertEqual(self.call("reconcile",claim)["id"],claim)
                self.queue.history[claim]["outputs"] = outputs
                self.assertIsNone(self.call("reconcile",claim))

    def test_reconcile_scoped_atomic_and_does_not_clear_successor(self):
        with patch("model_access.edit_recovery.time", return_value=10):
            claim = self.claim()["id"]
        for args in ({"owner":"other"}, {"scope":["copy","local","42"]}):
            with self.assertRaises(ChangedClaim):
                self.call("reconcile",claim,**args)

        def attempt(_):
            try:
                return self.call("reconcile",claim)
            except ChangedClaim:
                return "conflict"

        with ThreadPoolExecutor(4) as pool:
            self.assertCountEqual(list(pool.map(attempt,range(4))), [None] + ["conflict"] * 3)
        successor = self.claim()
        with self.assertRaises(ChangedClaim):
            self.call("reconcile",claim)
        self.assertEqual(self.call("read"),successor)
