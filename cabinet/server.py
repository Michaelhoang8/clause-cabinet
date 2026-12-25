"""Loopback-only API. Fixed local RTL profiles; no uploaded HDL or shell command."""

import argparse
import json
import math
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .store import Conflict, Store
from .toolchain import ROOT


def strict_json(data):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("Duplicate JSON member")
            result[key] = value
        return result

    def invalid(value):
        raise ValueError("Non-finite JSON number")

    def finite(value):
        result = float(value)
        if not math.isfinite(result):
            invalid(value)
        return result

    try:
        result = json.loads(
            data.decode("utf-8"),
            object_pairs_hook=pairs,
            parse_constant=invalid,
            parse_float=finite,
        )
        pending = [(result, 0)]
        while pending:
            node, depth = pending.pop()
            if isinstance(node, str):
                node.encode("utf-8")
            if isinstance(node, (dict, list)):
                if depth > 16:
                    raise ValueError("JSON nesting exceeds 16 levels")
                if isinstance(node, dict):
                    for key in node:
                        key.encode("utf-8")
                pending.extend(
                    (value, depth + 1)
                    for value in (node.values() if isinstance(node, dict) else node)
                )
        return result
    except RecursionError:
        raise ValueError("JSON nesting exceeds 16 levels") from None


class Handler(BaseHTTPRequestHandler):
    body_timeout = 5

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *_):
        pass

    def respond(self, status, data, kind="application/json; charset=utf-8", filename=None):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        )
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def dispatch(self):
        self.connection.settimeout(5)
        port = self.server.server_port
        allowed = {f"127.0.0.1:{port}", f"localhost:{port}"}
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0] not in allowed:
            raise ValueError("Use the exact local service Host")
        origins = self.headers.get_all("Origin", [])
        if origins and (
            len(origins) != 1 or origins[0] not in {f"http://{host}" for host in allowed}
        ):
            raise ValueError("Cross-origin requests are not accepted")
        parsed = urlsplit(self.path)
        if parsed.query or parsed.fragment:
            raise ValueError("Query parameters are not supported")
        path = parsed.path
        store = self.server.store
        if self.command in ("GET", "HEAD"):
            if path == "/api/runs":
                return self.respond(200, {"runs": store.list()})
            match = re.fullmatch(r"/api/runs/([a-f0-9]{32})(?:/artifacts/([A-Za-z0-9_.-]+))?", path)
            if match:
                identifier, artifact = match.groups()
                if artifact:
                    return self.respond(
                        200,
                        store.artifact(identifier, artifact),
                        "application/octet-stream",
                        f"clause-{identifier[:8]}-{artifact}",
                    )
                return self.respond(200, store.get(identifier))
            assets = {
                "/": ("web/index.html", "text/html"),
                "/app.js": ("web/app.js", "text/javascript"),
                "/style.css": ("web/style.css", "text/css"),
                "/fonts/BagelFatOne.woff2": ("web/fonts/BagelFatOne.woff2", "font/woff2"),
                "/fonts/Nunito.woff2": ("web/fonts/Nunito.woff2", "font/woff2"),
            }
            for source in (
                "rtl/stream_queue.sv",
                "formal/contract.sv",
                "sim/testbench.sv",
            ):
                assets["/source/" + source] = (source, "text/plain")
            for name in ("index.html", "style.css", "app.js", "core.js"):
                assets["/legacy/" + ("" if name == "index.html" else name)] = (
                    "legacy/" + name,
                    "text/html"
                    if name.endswith("html")
                    else "text/css"
                    if name.endswith("css")
                    else "text/javascript",
                )
            if path not in assets:
                raise KeyError(path)
            file, kind = assets[path]
            return self.respond(200, (ROOT / file).read_bytes(), kind)
        if self.command != "POST":
            return self.respond(405, {"error": "Method not supported"})
        lengths = self.headers.get_all("Content-Length", [])
        if (
            self.headers.get("Transfer-Encoding") is not None
            or len(lengths) != 1
            or not re.fullmatch(r"[0-9]{1,4}", lengths[0])
        ):
            raise ValueError("A bounded Content-Length is required")
        size = int(lengths[0])
        if not 1 <= size <= 4096 or self.headers.get("Content-Type") != "application/json":
            raise ValueError("Expected application/json with 1–4096 bytes")
        deadline = time.monotonic() + self.body_timeout
        data = bytearray()
        while len(data) < size:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Request body deadline exceeded")
            self.connection.settimeout(remaining)
            chunk = self.rfile.read1(size - len(data))
            if time.monotonic() > deadline:
                raise TimeoutError("Request body deadline exceeded")
            if not chunk:
                raise ValueError("Incomplete request body")
            data.extend(chunk)
        body = strict_json(data)
        if path == "/api/runs":
            if type(body) is not dict or set(body) != {"request_key", "config"}:
                raise ValueError("Expected request_key and config")
            return self.respond(202, store.submit(body["config"], body["request_key"]))
        match = re.fullmatch(r"/api/runs/([a-f0-9]{32})/cancel", path)
        if match:
            if body != {}:
                raise ValueError("Cancel body must be an empty object")
            return self.respond(200, store.cancel(match[1]))
        raise KeyError(path)

    def handle_request(self):
        try:
            self.dispatch()
        except Conflict as error:
            self.respond(409, {"error": str(error)})
        except KeyError:
            self.respond(404, {"error": "Not found"})
        except (ValueError, UnicodeError, TimeoutError) as error:
            self.respond(400, {"error": str(error)[:500]})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.respond(500, {"error": "Local service error; inspect the retained workspace"})

    do_GET = handle_request
    do_HEAD = handle_request
    do_POST = handle_request


class Server(ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8908)
    parser.add_argument("--workspace", type=Path, default=ROOT / ".runtime/demo")
    args = parser.parse_args()
    store = Store(args.workspace)
    try:
        server = Server(("127.0.0.1", args.port), Handler)
        server.store = store
        print(f"Clause Cabinet: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever(poll_interval=0.2)
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
    finally:
        store.close()


if __name__ == "__main__":
    main()
