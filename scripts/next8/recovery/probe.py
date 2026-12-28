"""Only GET npm ping and the configured model catalog. No completions, redirects or secrets in output."""
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check(name, url, key=None):
    headers = {"Accept": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    try:
        with build_opener(NoRedirect).open(Request(url, headers=headers), timeout=20) as resp:
            print(name, resp.status)
            if name == "npm":
                return resp.status == 200
            data = json.load(resp)
            if not isinstance(data, dict) or data.get("error") or not isinstance(data.get("data"), list):
                print("Unexpected model catalog")
                return False
            ids = {m.get("id") for m in data["data"] if isinstance(m, dict)}
            found = {model: model in ids for model in ("gemini-4-neon", "gemini-helium")}
            print(json.dumps(found))
            return all(found.values())
    except HTTPError as err:
        print(name, "HTTP", err.code)
    except URLError as err:
        print(name, "CONNECT 503" if "Tunnel connection failed: 503" in str(err.reason)
              else type(err.reason).__name__)
    except (OSError, ValueError, TypeError) as err:
        print(name, type(err).__name__)
    return False


def binding():
    base = os.getenv("NDE_EVAL_BASE_URL", "").strip().rstrip("/")
    key = os.getenv("NDE_EVAL_API_KEY")
    parsed = urlsplit(base)
    if not (key and parsed.scheme == "https" and parsed.hostname and not parsed.username
            and not parsed.password and not parsed.query and not parsed.fragment
            and parsed.path.endswith("/v1")):
        sys.exit("Check NDE_EVAL_BASE_URL (authorized HTTPS v1 root) and NDE_EVAL_API_KEY bindings.")
    return base, key


def main():
    npm = check("npm", "https://registry.npmjs.org/-/ping")
    base, key = binding()
    models = check("models", base + "/models", key)
    sys.exit(0 if npm and models else 1)


if __name__ == "__main__":
    main()
