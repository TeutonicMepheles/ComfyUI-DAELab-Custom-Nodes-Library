"""Host-owned edit receipts. A single row is the current claim for a workflow stage."""
import asyncio
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from uuid import UUID


class ChangedClaim(ValueError):
    pass


def identifier(value):
    if not isinstance(value, str) or str(UUID(value)) != value:
        raise ValueError("任务 UUID 无效。")
    return value


class EditReceipts:
    def __init__(self, user_directory):
        self.path = Path(user_directory) / "daelab" / "edit-recovery.sqlite3"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS edits(
                owner TEXT NOT NULL, scope TEXT NOT NULL, claim TEXT NOT NULL,
                phase TEXT NOT NULL, task TEXT NOT NULL, PRIMARY KEY(owner, scope), UNIQUE(owner,claim))""")

    def connect(self):
        return sqlite3.connect(self.path, timeout=5)

    def action(self, owner, body):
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
            if action == "claim":
                if row and row[1] != "complete":
                    raise ChangedClaim("已有修改任务，请查询原任务。")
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
                return {**task, "phase":"claimed"}
            if not row or row[0] != claim:
                raise ChangedClaim("原任务已在其他窗口更新。")
            task = json.loads(row[2])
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
                raise ChangedClaim("原任务状态已更新，请查询原任务。")
            db.execute("UPDATE edits SET task=?,phase=? WHERE owner=? AND scope=? AND claim=?",
                       (json.dumps(task,ensure_ascii=False), phase, owner,key,claim))
            return {**task,"phase":phase}

    def dispatch(self, owner, claim):
        with closing(self.connect()) as db, db:
            if db.execute("UPDATE edits SET phase='sent' WHERE owner=? AND claim=? AND phase='claimed'",
                          (owner,identifier(claim))).rowcount != 1:
                raise ChangedClaim("原任务已提交或已结束跟踪，请查询已有任务。")


def register_receipts(server, ledger, web):
    @server.routes.post("/daelab/cnl/edit-recovery")
    async def recovery(request):
        try:
            data = await request.json()
            if not isinstance(data,dict):
                raise ValueError("请求格式无效。")
            owner = server.user_manager.get_request_user_id(request)
            task = await asyncio.to_thread(ledger.action, owner, data)
            return web.json_response({"task":task}, headers={"Cache-Control":"no-store"})
        except ChangedClaim as exc:
            return web.json_response({"error":str(exc)}, status=409)
        except (ValueError, KeyError, TypeError) as exc:
            return web.json_response({"error":str(exc)}, status=400)
