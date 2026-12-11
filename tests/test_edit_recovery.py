from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from model_access.edit_recovery import EditReceipts, ChangedClaim


class TestEditReceipts(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.ledger = EditReceipts(directory.name)
        self.scope = ["file:workflows/a.json", "local", "42"]

    def call(self, action, claim=None, scope=None, owner="default", **extra):
        return self.ledger.action(owner, {"action":action,"scope":scope or self.scope,"claimId":claim,**extra})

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
