"""Host-owned edit receipts. A single row is the current claim for a workflow stage."""
import asyncio
from contextlib import closing
from functools import wraps
import json
from pathlib import Path
import sqlite3
from threading import RLock
from time import time
from uuid import UUID, uuid4


MISSING_GRACE_MS = 5 * 60 * 1000
GENERATION_STAGES = {"badge", "exhibition", "badge-local", "badge-studio", "badge-color-map"}


class ChangedClaim(ValueError):
    pass


def identifier(value):
    if not isinstance(value, str) or str(UUID(value)) != value:
        raise ValueError("任务 UUID 无效。")
    return value


def _native_state(queue, claim):
    """Read the queue before history: Comfy moves completed work between them under its mutex."""
    try:
        snapshot = getattr(queue, "get_current_queue_volatile", None) or queue.get_current_queue
        running, pending = snapshot()
        for group in (running, pending):
            if not isinstance(group, (list, tuple)):
                return None
            for item in group:
                if (not isinstance(item, (list, tuple)) or len(item) < 2 or
                        not isinstance(item[1], str) or not item[1]):
                    return None
                if item[1] == claim:
                    return "active"
        history = queue.get_history(prompt_id=claim)
    except Exception:
        # A missing or unavailable host API is not evidence of an empty queue.
        return None
    if not isinstance(history, dict):
        return None
    if not history:
        return "missing"
    record = history.get(claim)
    return record if isinstance(record, dict) else None


def _archive_reason(queue, claim, task, updated_at):
    record = _native_state(queue, claim)
    if record == "missing":
        if type(updated_at) is int and 0 < updated_at <= int(time() * 1000) - MISSING_GRACE_MS:
            return "missing"
        return None

    if not isinstance(record, dict):
        return None
    status, outputs = record.get("status"), record.get("outputs")
    if not isinstance(status, dict) or not isinstance(outputs, dict):
        return None
    state = status.get("status_str")
    if state != "error" and not (state == "success" and status.get("completed") is True):
        return None
    # Only the requested output nodes count. Intermediate candidates can survive a failed edit.
    ids = task.get("outputIds")
    if not isinstance(ids, list) or not ids or not all(isinstance(i, str) and i for i in ids):
        return None
    for node in ids:
        output = outputs.get(node, {})
        if not isinstance(output, dict) or not isinstance(output.get("images", []), list):
            return None
    if any(not outputs.get(node, {}).get("images") for node in ids):
        return state + "_without_final_images"
    return None


class EditReceipts:
    def __init__(self, user_directory):
        self.session = str(uuid4())
        self._dequeued = {}
        self.path = Path(user_directory) / "daelab" / "edit-recovery.sqlite3"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS edits(
                owner TEXT NOT NULL, scope TEXT NOT NULL, claim TEXT NOT NULL,
                phase TEXT NOT NULL, task TEXT NOT NULL, PRIMARY KEY(owner, scope), UNIQUE(owner,claim))""")

            # Keep the original five-column table writable by older Desktop versions.
            db.execute("""CREATE TABLE IF NOT EXISTS edit_clock(
                owner TEXT NOT NULL, claim TEXT NOT NULL, updated_at INTEGER NOT NULL,
                PRIMARY KEY(owner,claim))""")
            db.execute("""CREATE TABLE IF NOT EXISTS edit_archive(
                owner TEXT NOT NULL, scope TEXT NOT NULL, claim TEXT NOT NULL, phase TEXT NOT NULL,
                task TEXT NOT NULL, reason TEXT NOT NULL, archived_at INTEGER NOT NULL,
                PRIMARY KEY(owner,claim))""")
            db.execute("""CREATE TRIGGER IF NOT EXISTS edit_clock_delete AFTER DELETE ON edits
                BEGIN DELETE FROM edit_clock WHERE owner=OLD.owner AND claim=OLD.claim; END""")

    @staticmethod
    def _touch(db, owner, claim):
        db.execute("INSERT OR REPLACE INTO edit_clock VALUES(?,?,?)", (owner, claim, int(time() * 1000)))

    def connect(self):
        return sqlite3.connect(self.path, timeout=5)

    def observe_deletions(self, queue):
        """Distinguish a native pending deletion from a missing history entry."""
        if not isinstance(getattr(queue, "mutex", None), type(RLock())) or not isinstance(
                getattr(queue, "queue", None), list):
            return

        def pending():
            return {item[1] for item in queue.queue if isinstance(item, (tuple, list))
                    and len(item) > 1 and isinstance(item[1], str)}

        def observe(method):
            @wraps(method)
            def tracked(*args, **kwargs):
                # Use only the native reentrant lock. Never acquire a database
                # lock here, since reconciliation reads the queue inside a transaction.
                with queue.mutex:
                    before = pending()
                    result = method(*args, **kwargs)
                    for prompt_id in before - pending():
                        self._dequeued[prompt_id] = True
                    # Evicted entries fall back to the normal uncertainty window.
                    while len(self._dequeued) > 1024:
                        self._dequeued.pop(next(iter(self._dequeued)))
                    return result
            return tracked

        for name in ("wipe_queue", "delete_queue_item"):
            method = getattr(queue, name, None)
            if callable(method):
                setattr(queue, name, observe(method))

    def _build(self, db, owner, key, row, action, claim, queue, reviewed):
        # An empty in-memory queue after a restart cannot establish what the
        # provider did. Tie a pending receipt to the lifetime of this host.
        same_session = row and json.loads(row[2]).get("session") == self.session
        if action == "build_claim":
            if reviewed is not None and (not row or identifier(reviewed) != row[0]):
                raise ChangedClaim("原任务已在其他窗口更新。")
            if row:
                previous, phase, _ = row
                state = _native_state(queue, previous)
                if state is None:
                    raise ChangedClaim("暂时无法核对上次生成任务，请稍后重试。")
                if state == "active":
                    raise ChangedClaim("上次生成仍在队列中，请查看任务队列。")
                deleted = same_session and state == "missing" and previous in self._dequeued
                if phase != "complete" and not deleted:
                    clock = db.execute("SELECT updated_at FROM edit_clock WHERE owner=? AND claim=?",
                                       (owner, previous)).fetchone()
                    if same_session and state == "missing" and (
                            not clock or clock[0] > int(time() * 1000) - MISSING_GRACE_MS):
                        raise ChangedClaim("上次提交尚未确认，请先核对任务队列和历史记录。")
                    if phase == "sent" and reviewed != previous:
                        # Reading a warning must not release the claim for other tabs.
                        return {"promptId": previous, "phase": phase}
            if claim in self._dequeued or db.execute(
                    "SELECT 1 FROM edits WHERE owner=? AND claim=?", (owner, claim)).fetchone():
                raise ChangedClaim("原任务已存在。")
            if db.execute("SELECT 1 FROM edit_archive WHERE owner=? AND claim=?", (owner, claim)).fetchone():
                raise ChangedClaim("原任务已归档。")
            task = {"id": claim, "promptId": claim, "mode": "build", "session": self.session}
            db.execute("DELETE FROM edits WHERE owner=? AND scope=?", (owner, key))
            db.execute("INSERT INTO edits VALUES(?,?,?,?,?)", (owner, key, claim, "claimed", json.dumps(task)))
            self._touch(db, owner, claim)
            return {**task, "phase": "claimed"}
        if not row or row[0] != claim:
            raise ChangedClaim("原任务已在其他窗口更新。")
        if action == "build_resolve":
            # This transaction races dispatch under the same SQLite write lock.
            # Revoking an unconsumed claim also fences any late /prompt.
            if row[1] == "claimed":
                db.execute("DELETE FROM edits WHERE owner=? AND scope=?", (owner, key))
                return None
            if _native_state(queue, claim) in (None, "missing"):
                raise ChangedClaim("生成结果尚未确认，请先核对任务队列和历史记录。")
            return {"promptId": claim, "phase": row[1]}
        if action == "build_ack" and same_session and row[1] in ("sent", "complete"):
            db.execute("UPDATE edits SET phase='complete' WHERE owner=? AND scope=?", (owner, key))
            return {"promptId": claim, "phase": "complete"}
        raise ChangedClaim("原任务状态已更新，本次操作未生效。")

    def action(self, owner, body, queue=None):
        scope = body.get("scope")
        if not isinstance(scope, list) or len(scope) != 3 or not all(
            isinstance(value, str) and 0 < len(value) <= 1024 for value in scope
        ):
            raise ValueError("工作流范围无效。")
        key = json.dumps(scope, ensure_ascii=False)
        action = body.get("action")
        with closing(self.connect()) as db, db:
            if action != "read":
                db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT claim,phase,task FROM edits WHERE owner=? AND scope=?", (owner,key)).fetchone()
            if action == "read":
                return {**json.loads(row[2]), "phase": row[1]} if row else None
            claim = identifier(body.get("claimId"))
            if scope[1] == "build" and scope[2] in GENERATION_STAGES:
                return self._build(db, owner, key, row, action, claim, queue, body.get("reviewedId"))
            if action == "claim":
                if row and row[1] != "complete":
                    raise ChangedClaim("已有修改任务，正在同步任务状态。")
                if db.execute("SELECT 1 FROM edit_archive WHERE owner=? AND claim=?", (owner,claim)).fetchone():
                    raise ChangedClaim("原任务已归档。")
                if db.execute("SELECT 1 FROM edits WHERE owner=? AND claim=?", (owner,claim)).fetchone():
                    raise ChangedClaim("原任务已存在。")
                data = body.get("task")
                if not isinstance(data, dict) or data.get("id") != claim:
                    raise ValueError("编辑任务身份无效。")
                task = {name:data[name] for name in ("id","base","baseKey","outputIds","at","mode")}
                task["promptId"] = claim
                encoded = json.dumps(task, ensure_ascii=False)
                if len(encoded) > 16384:
                    raise ValueError("任务记录过大。")
                db.execute("""INSERT INTO edits VALUES(?,?,?,?,?) ON CONFLICT(owner,scope) DO UPDATE SET
                    claim=excluded.claim,phase=excluded.phase,task=excluded.task""",(owner,key,claim,"claimed",encoded))
                if row:
                    db.execute("DELETE FROM edit_clock WHERE owner=? AND claim=?", (owner,row[0]))
                self._touch(db, owner, claim)
                return {**task, "phase":"claimed"}
            if not row or row[0] != claim:
                raise ChangedClaim("原任务已在其他窗口更新。")
            task = json.loads(row[2])
            if action == "reconcile":
                # BEGIN IMMEDIATE serializes reconciliation with dispatch and successor claims.
                clock = db.execute("SELECT updated_at FROM edit_clock WHERE owner=? AND claim=?",
                                   (owner,claim)).fetchone()
                reason = None
                if (row[1] in ("claimed", "sent", "complete") and
                        task.get("id") == claim and task.get("promptId") == claim):
                    reason = _archive_reason(queue, claim, task, clock[0] if clock else task.get("at"))
                if not reason:
                    return {**task, "phase":row[1]}
                db.execute("INSERT INTO edit_archive VALUES(?,?,?,?,?,?,?)",
                           (owner,key,claim,row[1],row[2],reason,int(time() * 1000)))
                db.execute("DELETE FROM edits WHERE owner=? AND scope=? AND claim=?", (owner,key,claim))
                return None
            if action == "forget" or (action == "rejected" and row[1] == "claimed"):
                db.execute("DELETE FROM edits WHERE owner=? AND scope=? AND claim=?", (owner,key,claim))
                return None
            if action == "ack" and row[1] != "complete":
                if identifier(body.get("promptId")) != claim:
                    raise ChangedClaim("回执身份与原任务不符。原任务保留待核对。")
                phase = "sent"
            elif action == "complete":
                phase = "complete"
            else:
                raise ChangedClaim("原任务状态已更新，本次操作未生效。")
            db.execute("UPDATE edits SET task=?,phase=? WHERE owner=? AND scope=? AND claim=?",
                       (json.dumps(task,ensure_ascii=False), phase, owner,key,claim))
            self._touch(db, owner, claim)
            return {**task,"phase":phase}

    def dispatch(self, owner, claim, *, build=False):
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            task = db.execute("SELECT task FROM edits WHERE owner=? AND claim=? AND phase='claimed'",
                              (owner, identifier(claim))).fetchone()
            if not task:
                raise ChangedClaim("原任务已提交或已失效，本次未重复提交。")
            session = json.loads(task[0]).get("session")
            if (build and session != self.session) or (not build and session is not None):
                raise ChangedClaim("提交来源已变化，请重新核对任务。")
            if db.execute("UPDATE edits SET phase='sent' WHERE owner=? AND claim=? AND phase='claimed'",
                          (owner,claim)).rowcount != 1:
                raise ChangedClaim("原任务已提交或已失效，本次未重复提交。")
            self._touch(db, owner, claim)


def register_receipts(server, ledger, web):
    @server.routes.post("/daelab/cnl/edit-recovery")
    async def recovery(request):
        try:
            data = await request.json()
            if not isinstance(data,dict):
                raise ValueError("请求格式无效。")
            owner = server.user_manager.get_request_user_id(request)
            task = await asyncio.to_thread(ledger.action, owner, data, getattr(server, "prompt_queue", None))
            return web.json_response({"task":task}, headers={"Cache-Control":"no-store"})
        except ChangedClaim as exc:
            return web.json_response({"error":str(exc)}, status=409)
        except (ValueError, KeyError, TypeError) as exc:
            return web.json_response({"error":str(exc)}, status=400)
