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

슬라이드 자료함 (--library-dir 폴더):
    POST /library/scan   폴더를 다시 스캔  → {"ok": true, "count": N, "items": [...]}
    GET  /library/search?q=&tag=&table=1&chart=1
    POST /library/slide  {"file": "a.pptx", "index": 0} → 그 슬라이드의 문서 JSON
    (세 라우트 모두 X-Xynx-Token 브리지 토큰과 허용된 출처를 요구합니다)

MCP clients that speak "Streamable HTTP" accept a plain application/json reply
to POST, which is what this server returns. Server-Sent Events are not used.

Register (Claude Code):
    claude mcp add --transport http xynxppt http://localhost:4790/mcp \
        --header "X-Xynx-Token: <기동 시 콘솔에 출력된 토큰>"

Access control:
    · 쓰기/실행(POST /mcp, POST /open-pptx, POST /library/*, DELETE)과
      폴더 목록을 읽는 GET /library/search 는 연결 토큰이 필요합니다.
      토큰은 기동할 때 콘솔에 출력되며, --token 또는 XYNX_BRIDGE_TOKEN 으로 고정할 수 있습니다.
    · 자료함은 --library-dir(또는 XYNX_LIBRARY_DIR) 폴더 안의 .pptx 만 읽습니다.
    · 브라우저 CORS는 로컬 출처(http://localhost:*, http://127.0.0.1:*),
      https://kyuperduper.github.io, https://*.pages.dev, XYNX_ALLOWED_ORIGINS 만 허용합니다.

PowerPoint bridge:
    저장 위치  --open-dir (기본: <root>/opened)
    실행 없이 저장만: XYNXPPT_NO_LAUNCH=1 또는 --no-launch, 요청마다 "dryRun": true
"""
from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from deck import DeckStore, DeckError  # noqa: E402
from library import SlideLibrary  # noqa: E402
from mcp_server import MCPServer, SERVER_NAME, SERVER_VERSION, TOOL_NAMES, build_store  # noqa: E402

MAX_BODY = 8 * 1024 * 1024
MAX_OPEN_BODY = 64 * 1024 * 1024          # .pptx from the web app (base64 inflates ~33%)
PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"

# ── 접근 제한 ────────────────────────────────────────────────────────────────
# 브리지는 사용자의 로컬 파일을 쓰고 앱을 실행하므로 아무 웹 페이지나 호출하면 안 된다.
#   1) 브라우저 출처(CORS): 로컬 개발 출처·배포된 앱 출처만 허용
#   2) 쓰기/실행 엔드포인트: 기동할 때 콘솔에 찍히는 연결 토큰(X-Xynx-Token) 검증
DEFAULT_ALLOWED_ORIGINS = ("https://kyuperduper.github.io",)
ALLOWED_ORIGIN_SUFFIXES = (".pages.dev",)
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1", "[::1]")


def extra_allowed_origins() -> list[str]:
    raw = os.environ.get("XYNX_ALLOWED_ORIGINS", "")
    return [o.strip().rstrip("/").lower() for o in raw.split(",") if o.strip()]


def origin_allowed(origin: str, extra: list[str] | None = None) -> bool:
    """허용된 브라우저 출처인지 판단한다 (출처가 없으면 브라우저가 아님 — 토큰으로 검증)."""
    origin = (origin or "").strip()
    if not origin or origin == "null":
        return False
    extra = extra if extra is not None else extra_allowed_origins()
    low = origin.rstrip("/").lower()
    if low in extra:
        return True
    for pattern in extra:
        if pattern.startswith("*.") and low.endswith(pattern[1:]):
            return True
    try:
        parts = urllib.parse.urlsplit(low)
    except ValueError:
        return False
    if parts.scheme not in ("http", "https"):
        return False
    host = (parts.hostname or "").lower()
    if host in LOCAL_HOSTS:
        return True
    if low in DEFAULT_ALLOWED_ORIGINS:
        return True
    if parts.scheme == "https" and any(host.endswith(sfx) for sfx in ALLOWED_ORIGIN_SUFFIXES):
        return True
    return False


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
        """허용 출처에만 CORS 헤더를 준다. `*`는 더 이상 쓰지 않는다."""
        origin = (self.headers.get("Origin") or "").strip()
        if origin and origin_allowed(origin, self.server.allowed_origins):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         "Content-Type, Accept, Mcp-Session-Id, Authorization, X-Filename, X-Xynx-Token")
        self.send_header("Access-Control-Expose-Headers", "Mcp-Session-Id")
        self.send_header("Access-Control-Max-Age", "600")

    def _origin_ok(self) -> bool:
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True                     # 비브라우저 클라이언트(curl·MCP) — 토큰으로 검증
        return origin_allowed(origin, self.server.allowed_origins)

    def _token_ok(self) -> bool:
        token = getattr(self.server, "token", "") or ""
        if not token:
            return True
        given = (self.headers.get("X-Xynx-Token") or "").strip()
        auth = (self.headers.get("Authorization") or "").strip()
        if not given and auth.lower().startswith("bearer "):
            given = auth[7:].strip()
        return hmac.compare_digest(given, token)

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
        if not self._origin_ok():
            self._json(403, {"ok": False, "error": "허용되지 않은 출처입니다"})
            return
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
                "token_required": bool(getattr(self.server, "token", "")),
                "library": self.server.library.info() if self.server.library else None,
            })
            return
        if path.startswith("/library/"):
            self._handle_library_get(path)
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
        if not self._origin_ok() or not self._token_ok():
            self._json(401, {"ok": False, "error": "연결 토큰이 필요합니다 (X-Xynx-Token)"})
            return
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:                           # noqa: N802
        path = self.path.split("?")[0]
        if not self._origin_ok():
            self._json(403, {"ok": False, "error": "허용되지 않은 출처입니다"})
            return
        if not self._token_ok():
            self._json(401, {"ok": False,
                             "error": "브리지 연결 토큰이 필요합니다 — 서버 콘솔의 토큰을 X-Xynx-Token 헤더로 보내세요"})
            return
        if path == "/open-pptx":
            self._handle_open_pptx()
            return
        if path == "/library/scan":
            self._handle_library_scan()
            return
        if path == "/library/slide":
            self._handle_library_slide()
            return
        if path.startswith("/library/"):
            self._json(404, {"ok": False, "error": "not found — /library/scan · /library/search · /library/slide"})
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

    # -- slide library bridge -------------------------------------------
    def _library_or_404(self):
        lib = getattr(self.server, "library", None)
        if not lib or not lib.enabled:
            self._json(409, {"ok": False,
                             "error": "자료함 폴더가 없습니다 — python3 local/server.py --library-dir <폴더> 로 실행하세요"})
            return None
        return lib

    def _handle_library_get(self, path: str) -> None:
        """GET /library/search — 폴더 목록을 읽으므로 토큰이 필요하다."""
        if not self._origin_ok():
            self._json(403, {"ok": False, "error": "허용되지 않은 출처입니다"})
            return
        if not self._token_ok():
            self._json(401, {"ok": False, "error": "브리지 연결 토큰이 필요합니다 (X-Xynx-Token)"})
            return
        lib = self._library_or_404()
        if not lib:
            return
        if path.rstrip("/") not in ("/library/search", "/library"):
            self._json(404, {"ok": False, "error": "not found — GET /library/search"})
            return
        parsed = urllib.parse.urlsplit(self.path)
        params = urllib.parse.parse_qs(parsed.query)
        def one(name: str) -> str:
            return (params.get(name) or [""])[0]
        flag = lambda name: one(name).lower() in ("1", "true", "yes", "on")
        try:
            items = lib.search(one("q"), one("tag"), flag("table"), flag("chart"))
        except Exception as exc:  # noqa: BLE001 — 색인 오류는 응답으로 알린다
            self._json(500, {"ok": False, "error": f"색인 실패: {exc}"})
            return
        self._json(200, {
            "ok": True, "dir": lib.directory, "count": len(items),
            "groups": len(lib.groups(items)), "items": items,
        })

    def _handle_library_scan(self) -> None:
        lib = self._library_or_404()
        if not lib:
            return
        try:
            items = lib.scan(force=True)
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"ok": False, "error": f"스캔 실패: {exc}"})
            return
        self._json(200, {
            "ok": True, "dir": lib.directory, "count": len(items),
            "groups": len(lib.groups(items)), "items": items,
            "files": lib.info()["files"],
        })

    def _handle_library_slide(self) -> None:
        lib = self._library_or_404()
        if not lib:
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            self._json(400, {"ok": False, "error": "빈 요청입니다 — {file, index} JSON 이 필요합니다"})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._json(400, {"ok": False, "error": f"JSON 파싱 실패: {exc}"})
            return
        if not isinstance(payload, dict):
            self._json(400, {"ok": False, "error": "JSON 객체가 필요합니다"})
            return
        rel = payload.get("file") or payload.get("sourceFile") or payload.get("path") or ""
        try:
            index = int(payload.get("index", payload.get("slideIndex", 0)) or 0)
        except (TypeError, ValueError):
            index = 0
        try:
            result = lib.slide(str(rel), index)
        except DeckError as exc:
            self._json(400, {"ok": False, "error": str(exc)})
            return
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"ok": False, "error": f"슬라이드를 읽지 못했습니다: {exc}"})
            return
        self._json(200, result)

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
    request_queue_size = 128

    def __init__(self, addr, handler_cls, store: DeckStore, open_dir: str = "", no_launch: bool = False,
                 token: str | None = None, library_dir: str | None = None):
        super().__init__(addr, handler_cls)
        self.store = store
        self.mcp = MCPServer(store)
        lib_dir = library_dir if library_dir is not None else os.environ.get("XYNX_LIBRARY_DIR", "")
        self.library = SlideLibrary(lib_dir or "")
        self.open_dir = open_dir or os.path.join(store.root, "opened")
        self.no_launch = bool(no_launch) or launch_disabled()
        self.token = (token if token is not None else os.environ.get("XYNX_BRIDGE_TOKEN", "")).strip()
        if not self.token:
            self.token = secrets.token_urlsafe(18)
        self.allowed_origins = extra_allowed_origins()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="XynxPPT MCP server (HTTP)")
    ap.add_argument("--host", default="127.0.0.1", help="바인딩 주소 (기본 127.0.0.1)")
    ap.add_argument("--port", type=int, default=4790, help="포트 (기본 4790)")
    ap.add_argument("--root", default=".", help="덱 파일을 둘 디렉터리")
    ap.add_argument("--deck", default="deck.figdeck.json", help="기본 덱 파일 이름")
    ap.add_argument("--open-dir", default="", help="PowerPoint로 넘길 .pptx 저장 폴더 (기본 <root>/opened)")
    ap.add_argument("--no-launch", action="store_true", help="저장만 하고 앱은 실행하지 않음 (테스트·헤드리스)")
    ap.add_argument("--token", default=None, help="브리지 연결 토큰 (기본: XYNX_BRIDGE_TOKEN 또는 임의 생성 후 출력)")
    ap.add_argument("--library-dir", default=None,
                    help="슬라이드 자료함으로 색인할 폴더 (기본: XYNX_LIBRARY_DIR, 없으면 사용 안 함)")
    ap.add_argument("--version", action="version", version=f"xynxppt-mcp {SERVER_VERSION}")
    args = ap.parse_args(argv)

    store = build_store(args)
    os.makedirs(store.root, exist_ok=True)
    open_dir = args.open_dir or os.path.join(store.root, "opened")
    httpd = MCPServerHTTP((args.host, args.port), Handler, store, open_dir, args.no_launch, args.token,
                          args.library_dir)
    host, port = httpd.server_address[:2]
    print(f"XynxPPT MCP {SERVER_VERSION} → http://{host}:{port}/mcp", flush=True)
    print(f"  root: {store.root}", flush=True)
    print(f"  deck: {store.default_path}", flush=True)
    print(f"  open: POST /open-pptx → {open_dir}" + ("  (launch off)" if httpd.no_launch else ""),
          flush=True)
    if httpd.library.enabled:
        print(f"  library: {httpd.library.directory}  (POST /library/scan · GET /library/search)", flush=True)
    print(f"  token: {httpd.token}", flush=True)
    print("         웹 앱의 'PowerPoint 앱으로 열기' 창에 이 토큰을 붙여넣으세요 (헤더 X-Xynx-Token).", flush=True)
    print(f"  origins: {', '.join(DEFAULT_ALLOWED_ORIGINS + tuple(extra_allowed_origins()))}"
          " + 로컬(http://localhost, http://127.0.0.1)", flush=True)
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
