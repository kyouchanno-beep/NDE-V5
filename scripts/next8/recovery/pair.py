"""Private playthrough notebook. No network transport, model calls or automatic retries."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import sys

import host

RUN = host.ROOT / "pair"
BUNDLES = {
    "playtest2": "993f3a225c0fc9926cc5072aa45c0325b5af943147885445c92fba4b4d3c6115",
    "next.8": "4344187bcab0a6a718434d471e0dc72d4ae7d577fab740665f6eeaf0cb9e0626",
}
MODELS = {"prose": "gemini-4-neon", "brain": "gemini-4-neon", "init": "gemini-4-neon",
          "tick": "gemini-4-neon", "sync": "gemini-helium"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def profile(repo):
    """Only accept the disconnected profile produced by profile.mjs."""
    host.validate()
    host.ensure_free()
    user = host.DATA / "default-user"
    allowed = {"characters": ".png", "worlds": ".json", "OpenAI Settings": ".json"}
    require(not user.is_symlink() and {p.name for p in user.iterdir()} == {*allowed, "settings.json"},
            "Use a fresh, disconnected template. Do not copy a running profile.")
    for folder, ext in allowed.items():
        path = user / folder
        require(not path.is_symlink() and path.is_dir() and any(path.iterdir()) and
                all(not p.is_symlink() and p.is_file() and p.suffix == ext for p in path.iterdir()),
                "Unexpected item in template")
    cfg = user / "settings.json"
    require(not cfg.is_symlink(), "Invalid template settings")
    settings = json.loads(cfg.read_bytes())
    require(settings["main_api"] == "kobold" and not settings.get("firstRun"),
            "Unexpected settings. Import into a new disconnected host.")
    th = settings["extension_settings"]["tavern_helper"]
    scripts = {}
    for version, digest in BUNDLES.items():
        raw = (repo / f"NDE-V5.4.0-{version}.json").read_bytes()
        require(sha(raw) == digest, "Package does not match the frozen comparison")
        scripts[version] = json.loads(raw)
    require(th["script"]["scripts"] == list(scripts.values()), "Template scripts differ")
    # Never inherit connection settings or other local preferences from the template.
    return user, host.fresh_settings(), scripts


def init(repo, pairs, neon, helium):
    require(pairs in (1, 2) and min(neon, helium) > 0, "Set the authorized limits")
    user, settings, scripts = profile(repo)
    # Never replace a previous draw, including an interrupted initialisation.
    RUN.mkdir(mode=0o700)
    seats = []
    for i in range(pairs):
        versions = list(BUNDLES)
        secrets.SystemRandom().shuffle(versions)
        for version in versions:
            desk = "ABCD"[len(seats)]
            base = RUN / desk / "data/default-user"
            base.mkdir(parents=True)
            for folder in ("characters", "worlds", "OpenAI Settings"):
                shutil.copytree(user / folder, base / folder)
            # Only this arm is present. Leave it disabled until transport is verified.
            settings["extension_settings"]["tavern_helper"] = {"script": {
                "enabled": {"global": True, "presets": [], "characters": [], "worldbooks": []},
                "scripts": [scripts[version]],
            }}
            (base / "settings.json").write_text(json.dumps(settings, ensure_ascii=False))
            seats.append((desk, version, host.PORT + len(seats) + 1))
    with sqlite3.connect(RUN / "local.sqlite") as db:
        db.executescript("""
          CREATE TABLE run(id TEXT,neon INTEGER,helium INTEGER);
          CREATE TABLE seats(desk TEXT PRIMARY KEY,version TEXT,port INTEGER,stop TEXT);
          CREATE TABLE calls(id INTEGER PRIMARY KEY,desk TEXT,floor INTEGER,role TEXT,model TEXT,
                             started TEXT,result TEXT,ended TEXT,tool TEXT,sync_blocks INTEGER,
                             live_blocks INTEGER,reply_declared INTEGER);
          CREATE TABLE reads(desk TEXT,floor INTEGER,swipe INTEGER,logged TEXT,entry TEXT,
                             PRIMARY KEY(desk,floor));
        """)
        db.execute("INSERT INTO run VALUES (?,?,?)", (secrets.token_hex(8), neon, helium))
        db.executemany("INSERT INTO seats VALUES (?,?,?,NULL)", seats)
    export()


@contextmanager
def ledger():
    # Shared by all local operators, including concurrent browser contexts.
    db = sqlite3.connect((RUN / "local.sqlite").as_uri() + "?mode=rw", uri=True)
    db.row_factory = sqlite3.Row
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            yield db
    finally:
        db.close()


def seat(db, desk):
    row = db.execute("SELECT * FROM seats WHERE desk=?", (desk,)).fetchone()
    require(row and not row["stop"], "Unknown or closed desk")
    require((RUN / desk / "data/default-user/settings.json").is_file(), "Missing profile")
    return row


def wire_fields(body, model):
    """Optional final OpenAI request observation. No arbitrary strings enter the receipt."""
    if body is None:
        return None, None, None, None
    require(body.get("model") == model, "Different outgoing model")
    choice = body.get("tool_choice")
    name = (choice.get("function") or {}).get("name") if isinstance(choice, dict) else None
    label = name if name in ("soliumbra_reply", "nde_deliver_result") else "other" if choice else "none"
    if choice in ("required", "auto", "none"):
        label = choice
    declared = any(t.get("function", {}).get("name") == "soliumbra_reply"
                   for t in body.get("tools") or [] if isinstance(t, dict))
    blocks = [m for m in body.get("messages", []) if isinstance(m, dict) and m.get("role") == "tool"
              and m.get("tool_call_id") == "call_sync_final"]
    live = sum("live_d0_directives" in str(m.get("content")) for m in blocks)
    return label, len(blocks), live, declared


def before(desk, floor, role, model, body=None):
    """Call once immediately before each physical attempt, including fallbacks."""
    require(role in MODELS and MODELS[role] == model, "Wrong route or model")
    require(floor is None or (type(floor) is int and floor >= 0), "Invalid trigger floor")
    fields = wire_fields(body, model)
    with ledger() as db:
        seat(db, desk)
        require(not db.execute("""SELECT 1 FROM calls WHERE desk=? AND
            (result='unknown' OR (result='pending' AND role=? AND floor IS ?))""",
            (desk, role, floor)).fetchone(), "Unresolved request. Reconcile first.")
        limits = db.execute("SELECT * FROM run").fetchone()
        used = db.execute("SELECT count(*) FROM calls WHERE model=?", (model,)).fetchone()[0]
        require(used < limits["helium" if role == "sync" else "neon"], "Budget exhausted")
        return db.execute("""INSERT INTO calls(desk,floor,role,model,started,result,tool,sync_blocks,
            live_blocks,reply_declared) VALUES (?,?,?,?,?,'pending',?,?,?,?)""",
                          (desk, floor, role, model, now(), *fields)).lastrowid


def finish(call, result):
    require(result in ("returned", "failed", "unknown"), "Invalid result")
    with ledger() as db:
        cur = db.execute("""UPDATE calls SET result=?,ended=? WHERE id=? AND
            (result='pending' OR (result='unknown' AND ?!='unknown'))""", (result, now(), call, result))
        require(cur.rowcount == 1, "Unknown or already settled request")


def identify(call, floor, role):
    """Join a transport attempt to an actual host event. Never infer from turn order."""
    require(type(floor) is int and floor >= 0 and role in MODELS and role != "brain", "Check event")
    with ledger() as db:
        cur = db.execute("UPDATE calls SET floor=?, role=? WHERE id=? AND role=? AND floor IS NULL",
                         (floor, role, call, "brain" if role in ("init", "tick") else role))
        require(cur.rowcount == 1, "Not an unassigned request on this route")


def note(desk, floor, swipe, entry):
    require(floor >= 0 and swipe >= 0, "Check the selected reply")
    require(isinstance(entry, dict) and set(entry) == {"input", "visible", "reaction"} and
            all(isinstance(v, str) for v in entry.values()) and entry["visible"].strip()
            and entry["reaction"].strip(), "Expected input, visible and reaction from the reader")
    with ledger() as db:
        seat(db, desk)
        db.execute("INSERT INTO reads VALUES (?,?,?,?,?)",
                   (desk, floor, swipe, now(), json.dumps(entry, ensure_ascii=False)))


def close(desk, reason):
    require(reason in ("stopped", "budget", "interrupted", "invalid"), "Unknown stop reason")
    with ledger() as db:
        seat(db, desk)
        require(not db.execute("SELECT 1 FROM calls WHERE desk=? AND result='pending'",
                               (desk,)).fetchone(), "Reconcile pending requests before closing")
        db.execute("UPDATE seats SET stop=? WHERE desk=?", (reason, desk))


def snapshot(db, reveal):
    result = dict(db.execute("SELECT * FROM run").fetchone())
    cols = "desk,port,stop" + (",version" if reveal else "")
    result["seats"] = [dict(r) for r in db.execute(f"SELECT {cols} FROM seats ORDER BY desk")]
    result["calls"] = [dict(r) for r in db.execute("SELECT * FROM calls ORDER BY id")]
    # Never export free text, local paths, request payloads, user settings or browser data.
    result["reads"] = [dict(r) for r in db.execute(
        "SELECT desk,floor,swipe,logged FROM reads ORDER BY desk,floor")]
    if reveal:
        result["packages"] = BUNDLES
    return result


def export():
    with ledger() as db:
        data = snapshot(db, True)
        name = f"receipt-{data['id']}-{secrets.token_hex(4)}.json"
        path = RUN / name
        with path.open("x", encoding="utf8") as out:
            json.dump(data, out, ensure_ascii=False, indent=2)
            out.flush()
            os.fsync(out.fileno())
    print("Operator only. Includes assignment:", path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="cmd", required=True)
    setup = cmds.add_parser("init")
    setup.add_argument("--repo", type=Path, required=True)
    for flag in ("pairs", "neon", "helium"):
        setup.add_argument("--" + flag, type=int, required=True)
    for cmd in ("export", "status"):
        cmds.add_parser(cmd)
    for cmd in ("serve", "smoke", "before", "note", "close"):
        p = cmds.add_parser(cmd)
        p.add_argument("desk")
        if cmd in ("note", "before"):
            p.add_argument("floor", type=int)
        if cmd == "before":
            p.add_argument("role", choices=MODELS)
            p.add_argument("model")
        if cmd == "note":
            p.add_argument("swipe", type=int)
        if cmd == "close":
            p.add_argument("reason")
    end = cmds.add_parser("finish")
    end.add_argument("call", type=int)
    end.add_argument("result")
    link = cmds.add_parser("identify")
    link.add_argument("call", type=int)
    link.add_argument("floor", type=int)
    link.add_argument("role")
    a = parser.parse_args()
    if a.cmd == "init":
        init(a.repo, a.pairs, a.neon, a.helium)
    elif a.cmd == "export":
        export()
    elif a.cmd == "status":
        with ledger() as db:
            print(json.dumps(snapshot(db, False), indent=2))
    elif a.cmd in ("serve", "smoke"):
        with ledger() as db:
            port = seat(db, a.desk)["port"]
        if a.cmd == "serve":
            host.serve(port, RUN / a.desk / "data")
        else:
            from smoke import smoke
            smoke(port)
    elif a.cmd == "before":
        print(before(a.desk, a.floor, a.role, a.model))
    elif a.cmd == "note":
        note(a.desk, a.floor, a.swipe, json.load(sys.stdin))
    elif a.cmd == "finish":
        finish(a.call, a.result)
    elif a.cmd == "identify":
        identify(a.call, a.floor, a.role)
    elif a.cmd == "close":
        close(a.desk, a.reason)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError, OSError, sqlite3.Error) as error:
        sys.exit(str(error))
