#!/usr/bin/env python3
"""
XynxPPT MCP server — HTTP transport + local PowerPoint bridge.

    python3 local/server.py --port 4790 --root ./decks

Endpoints
    POST /mcp        JSON-RPC 2.0 (MCP tools, application/json responses)
    POST /open-pptx  .pptx → 로컬 폴더에 저장 후 OS 기본 앱(PowerPoint)에서 열기
                     본문: JSON {"name": "deck.pptx", "data": "<base64>"} 또는 raw .pptx + X-Filename
    GET  /health     {"ok": true, ...}
    GET  /           short usage page

MCP clients that speak "Streamable HTTP" accept a plain application/json reply
to POST, which is what this server returns. Server-Sent Events are not used.

Register (Claude Code):
    claude mcp add --transport http xynxppt http://localhost:4790/mcp

PowerPoint bridge:
    저장 위치  --open-dir (기본: <root>/opened)
    실행 없이 저장만: XYNXPPT_NO_LAUNCH=1 또는 --no-launch, 요청마다 "dryRun": true
"""
from __future__ import annotations

import argparse
import base64
import binascii
import json
import os
import re
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from deck import DeckStore  # noqa: E402
from mcp_server import MCPServer, SERVER_NAME, SERVER_VERSION, TOOL_NAMES, build_store  # noqa: E402

MAX_BODY = 8 * 1024 * 1024
MAX_OPEN_BODY = 64 * 1024 * 1024          # .pptx from the web app (base64 inflates ~33%)
PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"


def launch_disabled() -> bool:
    return os.environ.get("XYNXPPT_NO_LAUNCH", "").strip().lower() in ("1", "true", "yes", "on")


def safe_pptx_name(raw, fallback: str = "xynxppt") -> str:
    """경로를 벗겨낸 안전한 .pptx 파일명 (디렉터리 탈출·제어문자·금지 문자 제거)."""
    name = str(raw or "").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\r\n\t\x00]", " ", name).strip()
    stem, ext = os.path.splitext(name)
    if ext.lower() != ".pptx":
        stem = name if not ext else stem
    stem = re.sub(r"[^0-9A-Za-z가-힣._ ()\-]", "_", stem).strip(" .")
    stem = stem[:80].strip(" .")
    return (stem or fallback) + ".pptx"


def open_with_default_app(path: str, dry_run: bool) -> dict:
    """OS별로 저장한 .pptx를 기본 앱(PowerPoint)으로 연다. 실패는 결과에 담아 돌려준다."""
    if dry_run:
        return {"launched": False, "reason": "dry_run"}
    cmd = None
    try:
        if sys.platform == "darwin":
            cmd = ["open", path]
        elif os.name == "nt":                       # Windows
            os.startfile(path)                       # type: ignore[attr-defined]
            return {"launched": True, "method": "startfile"}
        else:
            cmd = ["xdg-open", path]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"launched": True, "method": cmd[0], "pid": proc.pid}
    except FileNotFoundError:
        return {"launched": False, "reason": f"{cmd[0] if cmd else '기본 앱'} 명령을 찾을 수 없습니다"}
    except Exception as exc:                         # noqa: BLE001 — 브릿지는 실패를 보고만 한다
        return {"launched": False, "reason": str(exc)}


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
        self.send_header("Access-Control-Allow-Headers",
                         "Content-Type, Accept, Mcp-Session-Id, Authorization, X-Filename")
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
                "open_endpoint": "/open-pptx", "open_dir": self.server.open_dir,
                "launch_disabled": self.server.no_launch, "platform": sys.platform,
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
        if path == "/open-pptx":
            self._json(405, {"ok": False, "error": "POST /open-pptx 를 쓰세요"})
            return
        self._json(404, {"error": "not found", "path": path})

    def do_DELETE(self) -> None:                         # noqa: N802
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:                           # noqa: N802
        path = self.path.split("?")[0]
        if path == "/open-pptx":
            self._handle_open_pptx()
            return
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

    # -- PowerPoint bridge ----------------------------------------------
    def _handle_open_pptx(self) -> None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self._json(400, {"ok": False, "error": "빈 요청입니다 — .pptx 본문이 필요합니다"})
            return
        if length > MAX_OPEN_BODY:
            self._json(413, {"ok": False, "error": "파일이 너무 큽니다 (최대 64MB)"})
            return
        raw = self.rfile.read(length)

        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        name = "xynxppt.pptx"
        dry_run = self.server.no_launch
        if ctype == "application/json":
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                self._json(400, {"ok": False, "error": f"JSON 파싱 실패: {exc}"})
                return
            if not isinstance(payload, dict):
                self._json(400, {"ok": False, "error": "JSON 객체가 필요합니다"})
                return
            name = payload.get("name") or payload.get("filename") or name
            if payload.get("dryRun") is True or self.server.no_launch:
                dry_run = True
            data = payload.get("data")
            if data is None:
                data = payload.get("base64")
            if not data:
                self._json(400, {"ok": False, "error": "data(base64) 필드가 필요합니다"})
                return
            text = str(data)
            if text.startswith("data:"):
                text = text.split(",", 1)[-1]
            try:
                blob = base64.b64decode(text, validate=False)
            except (binascii.Error, ValueError) as exc:
                self._json(400, {"ok": False, "error": f"base64 디코딩 실패: {exc}"})
                return
        else:
            blob = raw
            name = self.headers.get("X-Filename") or self.headers.get("X-File-Name") or name

        if not blob:
            self._json(400, {"ok": False, "error": "빈 파일입니다"})
            return
        if not blob.startswith(b"PK"):
            self._json(400, {"ok": False, "error": ".pptx(zip) 파일이 아닙니다"})
            return

        filename = safe_pptx_name(name)
        target = os.path.join(self.server.open_dir, filename)
        existed = os.path.isfile(target)
        try:
            os.makedirs(self.server.open_dir, exist_ok=True)
            tmp = target + ".part"
            with open(tmp, "wb") as fh:
                fh.write(blob)
            os.replace(tmp, target)
        except OSError as exc:
            self._json(500, {"ok": False, "error": f"파일을 저장할 수 없습니다: {exc}"})
            return

        launch = open_with_default_app(target, dry_run)
        self._json(200, {
            "ok": True, "path": target, "filename": filename, "bytes": len(blob),
            "overwritten": existed, "openDir": self.server.open_dir,
            "launch": launch, "dryRun": dry_run, "platform": sys.platform,
        })


class MCPServerHTTP(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, addr, handler_cls, store: DeckStore, open_dir: str = "", no_launch: bool = False):
        super().__init__(addr, handler_cls)
        self.store = store
        self.mcp = MCPServer(store)
        self.open_dir = open_dir or os.path.join(store.root, "opened")
        self.no_launch = bool(no_launch) or launch_disabled()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="XynxPPT MCP server (HTTP)")
    ap.add_argument("--host", default="127.0.0.1", help="바인딩 주소 (기본 127.0.0.1)")
    ap.add_argument("--port", type=int, default=4790, help="포트 (기본 4790)")
    ap.add_argument("--root", default=".", help="덱 파일을 둘 디렉터리")
    ap.add_argument("--deck", default="deck.figdeck.json", help="기본 덱 파일 이름")
    ap.add_argument("--open-dir", default="", help="PowerPoint로 넘길 .pptx 저장 폴더 (기본 <root>/opened)")
    ap.add_argument("--no-launch", action="store_true", help="저장만 하고 앱은 실행하지 않음 (테스트·헤드리스)")
    ap.add_argument("--version", action="version", version=f"xynxppt-mcp {SERVER_VERSION}")
    args = ap.parse_args(argv)

    store = build_store(args)
    os.makedirs(store.root, exist_ok=True)
    open_dir = args.open_dir or os.path.join(store.root, "opened")
    httpd = MCPServerHTTP((args.host, args.port), Handler, store, open_dir, args.no_launch)
    host, port = httpd.server_address[:2]
    print(f"XynxPPT MCP {SERVER_VERSION} → http://{host}:{port}/mcp", flush=True)
    print(f"  root: {store.root}", flush=True)
    print(f"  deck: {store.default_path}", flush=True)
    print(f"  open: POST /open-pptx → {open_dir}" + ("  (launch off)" if httpd.no_launch else ""),
          flush=True)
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
