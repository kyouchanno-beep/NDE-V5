"""Optional loopback transport for a single isolated desk. Requires explicit --live for POST."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import secrets
from urllib.error import HTTPError
from urllib.request import Request, build_opener

import pair
import probe


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # No bodies, headers or URLs in logs.

    def reply(self, status, content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        if self.headers.get("Origin") == self.server.origin:
            self.send_header("Access-Control-Allow-Origin", self.server.origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_OPTIONS(self):
        self.forward("OPTIONS")

    def do_GET(self):
        self.forward("GET")

    def do_POST(self):
        self.forward("POST")

    def forward(self, method):
        server = self.server
        if (self.headers.get("Host") != f"127.0.0.1:{server.server_port}"
                or self.headers.get("Origin") not in (None, server.origin)):
            return self.reply(403)
        route = server.routes.get(self.path)
        if not route:
            return self.reply(404)
        if method == "OPTIONS":
            return self.reply(204)
        token = self.headers.get("Authorization", "").encode()
        if not secrets.compare_digest(token, server.auth):
            return self.reply(401)
        role, endpoint = route
        data = None
        n = None
        if method == "POST":
            if not server.live or endpoint != "/chat/completions":
                return self.reply(403)
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or self.headers.get("Transfer-Encoding"):
                    return self.reply(411)
                data = self.rfile.read(length)
                body = json.loads(data)
                if len(data) != length or not isinstance(body.get("messages"), list):
                    return self.reply(400)
                # Check model, record the attempt and reserve budget before any egress.
                n = pair.before(server.desk, None, role, body.get("model"), body)
            except (AttributeError, TypeError, ValueError):
                return self.reply(409)
        elif endpoint != "/models":
            return self.reply(405)

        sent = False
        outcome = "unknown"
        try:
            with server.upstream(endpoint, data) as response:
                kind = response.headers.get_content_type()
                if kind not in ("text/event-stream", "application/json", "text/plain"):
                    return self.reply(502)
                self.reply(response.status, kind + "; charset=utf-8")
                sent = True
                while chunk := response.read1(65536):
                    self.wfile.write(chunk)
                    self.wfile.flush()
                if response.length:
                    return
                outcome = "returned"
        except HTTPError as error:
            # Keep real HTTP error statuses for the engine's fallback handling.
            # Neither redirect locations nor provider diagnostics are safe to expose.
            error.close()
            if error.code >= 400:
                outcome = "failed"
            self.reply(error.code if error.code >= 400 else 502)
            self.wfile.write(b'{"error":{"message":"Upstream request failed"}}')
        except Exception:
            if not sent:
                self.reply(502)
        finally:
            if n is not None:
                pair.finish(n, outcome)
                print("attempt", n, server.desk, role, outcome, flush=True)


class Meter(ThreadingHTTPServer):
    daemon_threads = False

    def __init__(self, desk, port, live, token, upstream, listen_port=None):
        self.origin = f"http://127.0.0.1:{port}"
        self.desk = desk
        self.auth = ("Bearer " + token).encode()
        self.live = live
        self.upstream = upstream
        self.routes = {f"/{role}/v1{endpoint}": (role, endpoint)
                       for role in ("prose", "brain", "sync")
                       for endpoint in ("/models", "/chat/completions")}
        super().__init__(("127.0.0.1", port + 10 if listen_port is None else listen_port), Handler)

    def handle_error(self, request, client_address):
        print("Local transport interrupted. Check pending calls.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("desk", choices=list("ABCD"))
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    with pair.ledger() as db:
        port = pair.seat(db, args.desk)["port"]
        if args.live and db.execute("SELECT 1 FROM calls WHERE desk=? AND result IN ('pending','unknown')",
                                    (args.desk,)).fetchone():
            raise SystemExit("Unresolved attempt. Check original response before resuming.")
    base, key = probe.binding()
    token_path = pair.RUN / args.desk / "local.token"
    if not token_path.exists():
        with token_path.open("x") as f:
            f.write(secrets.token_urlsafe(32))
    token = token_path.read_text().strip()
    if not token:
        raise SystemExit("Missing desk token")

    def upstream(endpoint, data):
        # Use the inherited managed proxy, TLS trust and one operator-configured HTTPS root.
        # Forward no incoming headers. No redirected POST or retries.
        request = Request(base + endpoint, data=data, headers={
            "Authorization": "Bearer " + key, "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        })
        return build_opener(probe.NoRedirect).open(request)

    with Meter(args.desk, port, args.live, token, upstream) as server:
        print("Local only", server.server_port, "live" if args.live else "catalog only", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    os.umask(0o077)
    main()
