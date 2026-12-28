#!/usr/bin/env python3
"""Prepare or run one isolated, pinned NDE test host. Never writes to the NDE repository."""
from pathlib import Path
import argparse, json, os, shutil, socket, subprocess
from urllib.request import Request, urlopen
import yaml

ROOT = Path(__file__).resolve().parents[1]
if any((parent / ".git").is_file() or (parent / ".git/HEAD").is_file()
       for parent in (ROOT, *ROOT.parents)):
    raise SystemExit("Copy recovery/ into a separate host directory outside the repository first.")
ST = ROOT / "SillyTavern"
EXT = ST / "public/scripts/extensions/third-party"
DATA = ROOT / "data"
CONFIG = ROOT / "config.yaml"
PORT = 19880
# repo, upstream revision, expected runtime version (git SHA is authoritative)
HOST = ("SillyTavern/SillyTavern", "591f1ebe607ef8939317be695b4c6235b98ae4fc", "1.20.1")
EXTENSIONS = [
    ("N0VI028/JS-Slash-Runner", "6ddfef8581bd0bbb578efe5c9082553ba27a416b", "4.13.2"),
    ("zonde306/ST-Prompt-Template", "49bc7edb87fa41f2283d5eec31c91a73ce9338dd", "1.17.10.1"),
]


def env():
    """Allow the managed network routes and CA store, no inherited API keys or SSH agent."""
    managed = ("PATH", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy",
               "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE",
               "NPM_CONFIG_REGISTRY")
    return {**{k: os.environ[k] for k in managed if k in os.environ},
            "LANG": "C.UTF-8", "HOME": str(ROOT / "local-home"),
            "TMPDIR": str(ROOT / "local-tmp"), "NODE_ENV": "production"}


def git(path, *args):
    return subprocess.check_output(["git", "-C", str(path), *args], text=True).strip()


def prepare_checkout(spec, path):
    repo, rev, version = spec
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["git", "init", "-q", str(path)], check=True)
        git(path, "remote", "add", "origin", f"https://github.com/{repo}.git")
    if not (path / ".git").is_dir() or git(path, "remote", "get-url", "origin") != f"https://github.com/{repo}.git":
        raise SystemExit(f"{path} is not the expected checkout")
    if not (path / ".git/HEAD").is_file():
        raise SystemExit(f"Invalid checkout at {path}")
    if subprocess.run(["git", "-C", path, "rev-parse", "--verify", "-q", "HEAD"],
                      stdout=subprocess.DEVNULL).returncode:
        git(path, "fetch", "--depth=1", "origin", rev)
        git(path, "checkout", "--detach", rev)
    if git(path, "rev-parse", "HEAD") != rev or git(path, "status", "--porcelain", "-uno"):
        raise SystemExit(f"Unexpected or modified source in {path}. Use a fresh host directory.")
    manifest = "package.json" if spec == HOST else "manifest.json"
    if json.loads((path / manifest).read_text())["version"] != version:
        raise SystemExit(f"Unexpected version in {path}")
    print(repo, version, rev[:12])


def fresh_settings():
    cfg = json.loads((ST / "default/content/settings.json").read_text())
    cfg.update(firstRun=False, main_api="kobold")
    cfg.setdefault("power_user", {}).update(auto_connect=False)
    cfg["extension_settings"].update(autoConnect=False, notifyUpdates=False)
    return cfg


def prepare():
    prepare_checkout(HOST, ST)
    for spec in EXTENSIONS:
        name = spec[0].split("/")[1]
        source, dest = ROOT / "shells" / name, EXT / name
        prepare_checkout(spec, source)
        paths = ["dist", "manifest.json", "LICENSE"]
        paths += ["i18n"] if name == "JS-Slash-Runner" else ["locales", "settings.html", "libs"]
        if not dest.exists():
            dest.mkdir()
            for rel in paths:
                item = source / rel
                if item.is_dir():
                    shutil.copytree(item, dest / rel)
                else:
                    shutil.copyfile(item, dest / rel)
        for rel in paths:
            p = source / rel
            for f in p.rglob("*") if p.is_dir() else [p]:
                if f.is_file() and (dest / f.relative_to(source)).read_bytes() != f.read_bytes():
                    raise SystemExit(f"Changed local extension: {name}/{f.name}")
    cfg = yaml.safe_load((ST / "default/config.yaml").read_text())
    cfg.update(dataRoot=str(DATA), port=PORT, listen=False, whitelistMode=True,
               whitelist=["127.0.0.1"], whitelistDockerHosts=False, enableCorsProxy=False,
               whitelistImportDomains=[], enableDownloadableTokenizers=False,
               enableServerPlugins=False, enableServerPluginsAutoUpdate=False,
               allowKeysExposure=False)
    cfg["listenAddress"]["ipv4"] = "127.0.0.1"
    cfg["protocol"].update(ipv4=True, ipv6=False)
    cfg["logging"].update(enableAccessLog=False, minLogLevel=2)
    cfg["hostWhitelist"]["enabled"] = True
    cfg["privateAddressWhitelist"]["mode"] = True
    cfg["extensions"].update(enabled=True, autoUpdate=False)
    cfg["extensions"]["models"]["autoDownload"] = False
    for name in ("browserLaunch", "cors", "requestProxy"):
        cfg[name]["enabled"] = False
    if not CONFIG.exists():
        CONFIG.write_text(yaml.safe_dump(cfg, sort_keys=False, allow_unicode=True))
    # Materialize a local default profile once. Never overwrite an imported preset or save.
    settings_path = DATA / "default-user/settings.json"
    if not settings_path.exists():
        cfg = fresh_settings()
        settings_path.parent.mkdir(parents=True, exist_ok=True)
        settings_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2))
    validate()


def validate():
    settings = yaml.safe_load(CONFIG.read_text())
    if (settings["listen"] or settings["port"] != PORT or settings["listenAddress"]["ipv4"] != "127.0.0.1"
            or settings["protocol"]["ipv6"] or not settings["whitelistMode"] or settings["enableCorsProxy"]
            or settings["extensions"]["autoUpdate"] or settings["extensions"]["models"]["autoDownload"]
            or settings["requestProxy"]["enabled"] or settings["enableServerPlugins"]):
        raise SystemExit("Host configuration differs from the isolation policy")
    for repo, _, version in EXTENSIONS:
        path = EXT / repo.split("/")[1]
        info = json.loads((path / "manifest.json").read_text())
        if info["version"] != version or not (path / info["js"]).is_file():
            raise SystemExit(f"Missing or incorrect runtime for {repo}")
    print(f"Local configuration ready at {CONFIG}. Profile {DATA / 'default-user'}.")


def ensure_free(port=PORT):
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:
            raise SystemExit(f"Port {port} is active. Existing host left intact.")


def install(offline):
    for port in range(PORT, PORT + 5):
        ensure_free(port)
    if (ROOT / "pair").exists():
        raise SystemExit("Protecting the existing desks. Install dependencies before pair init.")
    if not offline:
        lock = json.loads((ST / "package-lock.json").read_text())
        url = lock["packages"]["node_modules/zod"]["resolved"]
        try:
            with urlopen(Request(url, method="HEAD"), timeout=15) as response:
                print("npm public package probe", response.status)
        except OSError as error:
            raise SystemExit(f"npm connectivity probe failed. No install attempted. {error}")
    cmd = ["npm", "ci", "--no-audit", "--no-fund", "--no-progress", "--omit=dev",
           "--ignore-scripts", "--fetch-retries=1", "--maxsockets=6"]
    if offline:
        cmd.append("--offline")
    (ROOT / ".npm-installed").unlink(missing_ok=True)
    subprocess.run(cmd, cwd=ST, env=env(), check=True)
    (ROOT / ".npm-installed").write_text(HOST[1])


def serve(port=PORT, data=DATA):
    ensure_free(port)
    validate()
    if not (ROOT / ".npm-installed").exists() or (ROOT / ".npm-installed").read_text() != HOST[1]:
        raise SystemExit("Pinned npm installation incomplete. Run host.py install.")
    os.chdir(ST)
    os.execvpe("node", ["node", "server.js", "--configPath", str(CONFIG), "--dataRoot", str(data),
                        "--port", str(port), "--listen", "false", "--browserLaunchEnabled", "false"], env())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["prepare", "install", "serve", "check"])
    parser.add_argument("--offline", action="store_true", help="npm ci from local-home/.npm cache only")
    args = parser.parse_args()
    os.umask(0o077)
    for d in (ROOT / "local-home", ROOT / "local-tmp", DATA):
        d.mkdir(exist_ok=True)
    if args.action == "prepare":
        prepare()
    elif args.action == "install":
        install(args.offline)
    elif args.action == "check":
        validate()
    else:
        serve()
