#!/usr/bin/env python3
"""
XynxPPT MCP server — HTTP transport.

    python3 local/server.py --port 4790 --root ./decks

Endpoints
    POST /mcp      JSON-RPC 2.0 (MCP tools, application/json responses)
    GET  /health   {"ok": true, ...}
    GET  /         short usage page

MCP clients that speak "Streamable HTTP" accept a plain application/json reply
to POST, which is what this server returns. Server-Sent Events are not used.

Register (Claude Code):
    claude mcp add --transport http xynxppt http://localhost:4790/mcp
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from deck import DeckStore  # noqa: E402
from mcp_server import MCPServer, SERVER_NAME, SERVER_VERSION, TOOL_NAMES, build_store  # noqa: E402

MAX_BODY = 8 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    server_version = f"XynxPPT-MCP/{SERVER_VERSION}"
    protocol_version = "HTTP/1.1"

    # -- plumbing -------------------------------------------------------
    def log_message(self, fmt: str, *args) -> None:      # keep the console tidy
        if os.environ.get("XYNXPPT_MCP_LOG"):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id, Authorization")
        self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")

    def _json(self, status: int, payload) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _text(self, status: int, text: str, ctype: str = "text/plain; charset=utf-8") -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # -- routes ---------------------------------------------------------
    def do_OPTIONS(self) -> None:                        # noqa: N802
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:                            # noqa: N802
        path = self.path.split("?")[0]
        if path in ("/health", "/healthz"):
            self._json(200, {
                "ok": True, "server": SERVER_NAME, "version": SERVER_VERSION,
                "transport": "http", "endpoint": "/mcp",
                "tools": TOOL_NAMES, "deck": self.server.store.default_path,
            })
            return
        if path in ("/", "/index.html"):
            self._text(200, (
                "XynxPPT MCP server\n"
                f"version : {SERVER_VERSION}\n"
                "endpoint: POST /mcp   (JSON-RPC 2.0)\n"
                "health  : GET /health\n"
                f"deck    : {self.server.store.default_path}\n\n"
                "claude mcp add --transport http xynxppt http://localhost:%d/mcp\n"
            ) % self.server.server_port, "text/plain; charset=utf-8")
            return
        if path == "/mcp":
            self._json(405, {"error": "SSE 스트림은 지원하지 않습니다 — POST /mcp를 쓰세요"})
            return
        self._json(404, {"error": "not found", "path": path})

    def do_DELETE(self) -> None:                         # noqa: N802
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:                           # noqa: N802
        path = self.path.split("?")[0]
        if path != "/mcp":
            self._json(404, {"error": "not found — POST /mcp"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self._json(400, {"jsonrpc": "2.0", "id": None,
                             "error": {"code": -32600, "message": "빈 요청입니다"}})
            return
        if length > MAX_BODY:
            self._json(413, {"error": "요청이 너무 큽니다"})
            return
        raw = self.rfile.read(length)
        try:
            message = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._json(400, {"jsonrpc": "2.0", "id": None,
                             "error": {"code": -32700, "message": f"JSON 파싱 실패: {exc}"}})
            return

        response = self.server.mcp.handle(message)
        if response is None:
            # notification only — the spec asks for 202 with no body
            self.send_response(202)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self._json(200, response)


class MCPServerHTTP(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, addr, handler_cls, store: DeckStore):
        super().__init__(addr, handler_cls)
        self.store = store
        self.mcp = MCPServer(store)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="XynxPPT MCP server (HTTP)")
    ap.add_argument("--host", default="127.0.0.1", help="바인딩 주소 (기본 127.0.0.1)")
    ap.add_argument("--port", type=int, default=4790, help="포트 (기본 4790)")
    ap.add_argument("--root", default=".", help="덱 파일을 둘 디렉터리")
    ap.add_argument("--deck", default="deck.figdeck.json", help="기본 덱 파일 이름")
    ap.add_argument("--version", action="version", version=f"xynxppt-mcp {SERVER_VERSION}")
    args = ap.parse_args(argv)

    store = build_store(args)
    os.makedirs(store.root, exist_ok=True)
    httpd = MCPServerHTTP((args.host, args.port), Handler, store)
    host, port = httpd.server_address[:2]
    print(f"XynxPPT MCP {SERVER_VERSION} → http://{host}:{port}/mcp", flush=True)
    print(f"  root: {store.root}", flush=True)
    print(f"  deck: {store.default_path}", flush=True)
    print(f"  tools: {', '.join(TOOL_NAMES)}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye", flush=True)
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
