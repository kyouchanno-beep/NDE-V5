#!/usr/bin/env python3
"""Read-only smoke test for a freshly prepared host. No chat generation or remote requests."""
import json, os, shutil, sys
from urllib.parse import urlsplit
from host import PORT, ROOT, env, validate, HOST, EXTENSIONS

os.umask(0o077)
clean = env()
os.environ.clear()
os.environ.update(clean)
from playwright.sync_api import sync_playwright

# SillyTavern uses POST for some reads. Forbid all backend endpoints, uploads and settings writes.
READS = set("""
/api/users/me /api/settings/get /api/secrets/read /api/secrets/settings /api/characters/all
/api/characters/get /api/characters/chats /api/chats/get /api/chats/recent /api/chats/group/get
/api/avatars/get /api/groups/all /api/stats/get /api/assets/get /api/extensions/discover
/api/backgrounds/all /api/backgrounds/folders /api/worldinfo/get
""".split())
blocked = {"external": 0, "unlisted": 0}


def local_only(route, port=PORT):
    req = route.request
    url = urlsplit(req.url)
    if url.scheme != "http" or url.netloc != f"127.0.0.1:{port}":
        blocked["external"] += 1
    elif url.path in READS and req.method in {"GET", "POST"}:
        return route.continue_()
    elif req.method in {"GET", "HEAD"} and not url.path.startswith(("/api/", "/proxy/")):
        return route.continue_()
    else:
        blocked["unlisted"] += 1
    return route.abort()


def smoke(port=PORT):
    validate()
    chromium = shutil.which("chromium") or shutil.which("google-chrome")
    if not chromium:
        raise SystemExit("Install Chromium for the local browser smoke test.")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, env=clean,
                                    args=["--disable-background-networking", "--disable-sync"])
        try:
            ctx = browser.new_context(service_workers="block", locale="zh-CN")
            ctx.route("**/*", lambda route: local_only(route, port))
            ctx.route_web_socket("**/*", lambda ws: ws.close())
            page = ctx.new_page()
            if "--browser-only" in sys.argv:
                result = page.evaluate("() => 6 * 7")
                if result != 42:
                    raise SystemExit("Headless browser did not execute the local check.")
                print("Headless Chromium", browser.version, "ready. Browser-only check, no host request.")
                return
            page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded")
            page.wait_for_function("""() =>
                !document.getElementById('preloader') &&
                typeof window.SillyTavern?.getContext === 'function' &&
                typeof window.TavernHelper?.getChatMessages === 'function' &&
                typeof window.EjsTemplate?.evalTemplate === 'function'""", timeout=60000)
            data = page.evaluate("""async () => ({
                host: (await (await fetch('/version')).json()).pkgVersion,
                helper: TavernHelper.getTavernHelperVersion(),
                ejs: (await (await fetch('/scripts/extensions/third-party/ST-Prompt-Template/manifest.json')).json()).version,
                ejsOutput: await EjsTemplate.evalTemplate('NDE<%= 3 + 5 %>', {}),
                events: !!SillyTavern.getContext().eventSource
            })""")
            expect = dict(host=HOST[2], helper=EXTENSIONS[0][2], ejs=EXTENSIONS[1][2],
                          ejsOutput="NDE8", events=True)
            print(json.dumps({"hostProbe": data, "requestsBlocked": blocked}, ensure_ascii=False))
            if data != expect:
                raise SystemExit("Unexpected host or plugin state.")
        finally:
            browser.close()


if __name__ == "__main__":
    smoke()
