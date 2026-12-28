"""Offline exercise with disposable profiles. No saved chats, browsers or remote calls."""
import contextlib
from email.message import Message
from http.client import HTTPConnection
import io
import json
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
from threading import Thread
import unittest
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


class TestPair(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        base = Path(temp.name) / "recovery"
        base.mkdir()
        for name in ("host.py", "pair.py", "meter.py", "probe.py"):
            shutil.copyfile(HERE / "recovery" / name, base / name)
        sys.path.insert(0, str(base))
        import pair, meter
        sys.path.pop(0)
        cls.p = pair
        cls.meter = meter
        h = pair.host
        cls.addClassCleanup(sys.modules.pop, "pair")
        cls.addClassCleanup(sys.modules.pop, "host")
        cls.addClassCleanup(sys.modules.pop, "meter")
        cls.addClassCleanup(sys.modules.pop, "probe")
        stock = h.ST / "default/content/settings.json"
        stock.parent.mkdir(parents=True)
        stock.write_text('{"extension_settings":{}}')
        cls.user = h.DATA / "default-user"
        for folder, file in (("characters", "sample.png"), ("worlds", "world.json"),
                             ("OpenAI Settings", "sample.json")):
            dest = cls.user / folder
            dest.mkdir(parents=True)
            (dest / file).write_text("private-fixture")

    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        for mock in (patch.object(self.p, "RUN", Path(self.work.name) / "pair"),
                     patch.object(self.p.host, "validate"), patch.object(self.p.host, "ensure_free"),
                     contextlib.redirect_stdout(io.StringIO())):
            self.enterContext(mock)
        scripts = [json.loads((REPO / f"NDE-V5.4.0-{v}.json").read_bytes()) for v in self.p.BUNDLES]
        cfg = self.p.host.fresh_settings()
        cfg["local"] = "should-not-copy"
        cfg["extension_settings"]["tavern_helper"] = {"script": {"scripts": scripts}}
        (self.user / "settings.json").write_text(json.dumps(cfg))

    def test_disjoint_arms_and_resume(self):
        p = self.p
        p.init(REPO, 2, 6, 4)
        with self.assertRaises(FileExistsError):
            p.init(REPO, 2, 6, 4)
        with p.ledger() as db:
            seats = p.snapshot(db, True)["seats"]
            self.assertNotIn("version", p.snapshot(db, False)["seats"][0])
        self.assertEqual(len({s["port"] for s in seats}), 4)
        for group in seats[:2], seats[2:]:
            self.assertEqual({s["version"] for s in group}, set(p.BUNDLES))
        for s in seats:
            cfg = json.loads((p.RUN / s["desk"] / "data/default-user/settings.json").read_bytes())
            self.assertNotIn("local", cfg)
            scripts = cfg["extension_settings"]["tavern_helper"]["script"]["scripts"]
            self.assertEqual(len(scripts), 1)
            self.assertFalse(scripts[0]["enabled"])
            self.assertIn(s["version"], scripts[0]["name"])
        self.assertEqual(len(list(p.RUN.glob("receipt-*.json"))), 1)

    def test_refuse_chat_and_package_drift(self):
        p = self.p
        chat = self.user / "chats"
        chat.mkdir()
        try:
            with self.assertRaises(ValueError):
                p.init(REPO, 1, 1, 1)
        finally:
            chat.rmdir()
        dummy = Path(self.work.name)
        (dummy / "NDE-V5.4.0-playtest2.json").write_text("{}")
        with self.assertRaises(ValueError):
            p.init(dummy, 1, 1, 1)
        self.assertFalse(p.RUN.exists())

    def test_failure_and_concurrency_use_one_budget(self):
        p = self.p
        p.init(REPO, 1, 2, 1)
        with self.assertRaises(ValueError):
            p.before("A", 1, "prose", p.MODELS["sync"])
        n = p.before("A", 1, "prose", p.MODELS["prose"])
        p.finish(n, "failed")
        def reserve(desk):
            try:
                return p.before(desk, 1, "prose", p.MODELS["prose"])
            except ValueError:
                return None
        with ThreadPoolExecutor(2) as pool:
            calls = list(pool.map(reserve, "AB"))
        self.assertEqual(calls.count(None), 1)
        with p.ledger() as db:
            self.assertEqual(len(p.snapshot(db, False)["calls"]), 2)
        p.before("A", 2, "sync", p.MODELS["sync"])

    def test_optional_wire_observation_does_not_export_payload(self):
        p = self.p
        p.init(REPO, 1, 2, 1)
        m = p.MODELS["prose"]
        body = {"model": m, "proxy_password": "private-fixture",
                "tool_choice": {"function": {"name": "soliumbra_reply"}},
                "messages": [{"role": "user", "content": "call_sync_final live_d0_directives"},
                             {"role": "tool", "tool_call_id": "call_sync_final",
                              "content": "live_d0_directives private-fixture"}]}
        with self.assertRaises(ValueError):
            p.before("A", 1, "sync", p.MODELS["sync"], body)
        p.before("A", 1, "prose", m, body)
        live = dict(body, tool_choice="required", tools=[{"function": {"name": "soliumbra_reply"}}])
        self.assertEqual(p.wire_fields(live, m), ("required", 1, 1, True))
        body["tool_choice"]["function"]["name"] = "private-fixture"
        p.before("B", 1, "prose", m, body)
        with p.ledger() as db:
            out = p.snapshot(db, True)
        self.assertNotIn("private-fixture", json.dumps(out))
        a, b = out["calls"]
        self.assertEqual((a["tool"], a["sync_blocks"], a["live_blocks"]), ("soliumbra_reply", 1, 1))
        self.assertEqual(b["tool"], "other")

    def test_interrupted_and_selected_floor(self):
        p = self.p
        p.init(REPO, 1, 3, 3)
        n = p.before("A", 2, "sync", p.MODELS["sync"])
        with self.assertRaises(ValueError):
            p.before("A", 2, "sync", p.MODELS["sync"])
        with self.assertRaises(ValueError):
            p.close("A", "stopped")
        p.finish(n, "unknown")
        with self.assertRaises(ValueError):
            p.before("A", 3, "prose", p.MODELS["prose"])
        p.finish(n, "returned")
        entry = dict(input="private-fixture", visible="private-fixture", reaction="private-fixture")
        p.note("A", 2, 0, entry)
        with self.assertRaises(sqlite3.IntegrityError):
            p.note("A", 2, 1, entry)
        p.close("A", "stopped")
        with self.assertRaises(ValueError):
            p.before("A", 3, "prose", p.MODELS["prose"])
        p.export()
        receipts = [f.read_text() for f in p.RUN.glob("receipt-*.json")]
        self.assertEqual(len(receipts), 2)
        self.assertNotIn("private-fixture", "".join(receipts))
        self.assertTrue(any(json.loads(t)["reads"] for t in receipts))

    def test_local_meter_no_external_network(self):
        p = self.p
        p.init(REPO, 1, 2, 1)
        token = "test-only"
        forwarded = []
        def mock_upstream(endpoint, raw):
            forwarded.append((endpoint, raw))
            if len(forwarded) == 2:
                raise HTTPError("https://example.invalid", 429, "private-fixture", {}, None)
            stream = endpoint != "/models"
            out = io.BytesIO(b"data: [DONE]\n\n" if stream else b'{"data":[]}')
            out.headers = Message()
            out.headers["Content-Type"] = "text/event-stream" if stream else "application/json"
            out.length, out.status = 0, 200
            return out
        server = self.meter.Meter("A", 19881, False, token, mock_upstream, listen_port=0)
        self.addCleanup(server.server_close)
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        def request(path, method="POST", key=token, origin=server.origin, role="prose"):
            client = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                body = json.dumps({"model":p.MODELS[role],"messages":[]}) if method=="POST" else None
                client.request(method, path, body, {"Authorization":"Bearer "+key,"Origin":origin})
                resp = client.getresponse()
                return resp.status, resp.read()
            finally:
                client.close()
        post = "/prose/v1/chat/completions"
        self.assertEqual(request(post)[0], 403)
        self.assertEqual(request("/prose/v1/models", "GET")[0], 200)
        server.live = True
        self.assertEqual(request(post, "OPTIONS")[0], 204)
        self.assertEqual(request(post, key="wrong")[0], 401)
        self.assertEqual(request(post, origin="http://127.0.0.1:19882")[0], 403)
        self.assertEqual(request(post, role="sync")[0], 409)
        self.assertEqual(request("/other")[0], 404)
        code, body = request(post)
        self.assertEqual(code, 429)
        self.assertNotIn(b"private-fixture", body)
        self.assertEqual(request("/brain/v1/chat/completions"), (200, b"data: [DONE]\n\n"))
        self.assertEqual(request(post)[0], 409)
        self.assertEqual(len(forwarded), 3)
        p.identify(2, 2, "init")
        with p.ledger() as db:
            calls = p.snapshot(db, True)["calls"]
        self.assertEqual([r["result"] for r in calls], ["failed", "returned"])
        self.assertEqual(calls[1]["role"], "init")


if __name__ == "__main__":
    unittest.main()
