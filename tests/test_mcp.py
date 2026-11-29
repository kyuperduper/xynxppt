"""
XynxPPT MCP server test suite.

Covers both transports end to end:
  • stdio: JSON-RPC handshake, tools/list, every tool, export_pptx verified with
    tests/verify_pptx.py, then import_pptx round-trip back into a deck
  • HTTP : POST /mcp handshake + tools/call, GET /health, notification → 202

Run:  python3 tests/test_mcp.py
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import select
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MCP = os.path.join(ROOT, "local", "mcp_server.py")
HTTP = os.path.join(ROOT, "local", "server.py")
OUT = os.path.join(ROOT, "tests", "out")

sys.path.insert(0, os.path.join(ROOT, "tests"))
import verify_pptx  # noqa: E402

PASSED = 0
FAILED = []


def check(name: str, ok: bool, detail: str = "") -> None:
    global PASSED
    if ok:
        PASSED += 1
        print(f"  PASS  {name}" + (f" — {detail}" if detail else ""))
    else:
        FAILED.append((name, detail))
        print(f"  FAIL  {name}" + (f" — {detail}" if detail else ""))


def eq(name: str, actual, expected) -> None:
    check(name, actual == expected, f"expected {expected!r}, got {actual!r}")


# ───────────────────────────── stdio client ─────────────────────────────

class StdioClient:
    def __init__(self, root: str):
        self.proc = subprocess.Popen(
            [sys.executable, MCP, "--root", root],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1, cwd=ROOT,
        )
        self.next_id = 0

    def _readline(self, timeout: float = 30.0) -> str:
        assert self.proc.stdout is not None
        ready, _, _ = select.select([self.proc.stdout], [], [], timeout)
        if not ready:
            err = ""
            if self.proc.stderr is not None:
                try:
                    err = self.proc.stderr.read(4000)
                except Exception:  # noqa: BLE001
                    err = ""
            raise TimeoutError(f"MCP 응답이 없습니다. stderr:\n{err}")
        return self.proc.stdout.readline()

    def send(self, message: dict) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()

    def request(self, method: str, params: dict | None = None, timeout: float = 30.0) -> dict:
        self.next_id += 1
        msg = {"jsonrpc": "2.0", "id": self.next_id, "method": method}
        if params is not None:
            msg["params"] = params
        self.send(msg)
        line = self._readline(timeout)
        if not line:
            raise RuntimeError("MCP 서버가 응답 없이 종료했습니다")
        reply = json.loads(line)
        if reply.get("id") != self.next_id:
            raise RuntimeError(f"예상치 못한 응답 id: {reply.get('id')} (기대 {self.next_id})")
        return reply

    def notify(self, method: str, params: dict | None = None) -> None:
        msg = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            msg["params"] = params
        self.send(msg)

    def call(self, name: str, args: dict, timeout: float = 60.0) -> dict:
        reply = self.request("tools/call", {"name": name, "arguments": args}, timeout)
        if "error" in reply:
            raise RuntimeError(f"{name}: {reply['error']}")
        result = reply["result"]
        if result.get("isError"):
            raise RuntimeError(f"{name}: {result['content'][0]['text']}")
        return result.get("structuredContent") or json.loads(result["content"][0]["text"])

    def close(self) -> None:
        try:
            if self.proc.stdin:
                self.proc.stdin.close()
            self.proc.wait(timeout=10)
        except Exception:  # noqa: BLE001
            self.proc.kill()


# ───────────────────────────── free port ─────────────────────────────

def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def http_post(port: int, payload: dict, path: str = "/mcp") -> tuple[int, dict | None]:
    data = json.dumps(payload, ensure_ascii=False).encode()
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data,
                                 headers={"Content-Type": "application/json",
                                          "Accept": "application/json, text/event-stream"})
    with urllib.request.urlopen(req, timeout=30) as res:
        body = res.read()
        return res.status, (json.loads(body) if body else None)


def http_get(port: int, path: str) -> tuple[int, dict | None]:
    with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=15) as res:
        body = res.read()
        return res.status, json.loads(body) if body else None


def http_post_raw(port: int, body: bytes, content_type: str, path: str = "/open-pptx",
                  headers: dict | None = None) -> tuple[int, dict | None]:
    hdrs = {"Content-Type": content_type}
    hdrs.update(headers or {})
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, headers=hdrs)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        return exc.code, (json.loads(raw) if raw else None)


# ───────────────────────────── tests ─────────────────────────────

def test_stdio(tmp: str) -> None:
    print("\n── MCP stdio transport ──────────────────────────────")
    client = StdioClient(tmp)
    try:
        init = client.request("initialize", {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "xynxppt-test", "version": "1.0"},
        })
        result = init.get("result") or {}
        eq("initialize.protocolVersion", result.get("protocolVersion"), "2025-06-18")
        eq("initialize.serverInfo.name", (result.get("serverInfo") or {}).get("name"), "xynxppt")
        check("initialize.tools capability", (result.get("capabilities") or {}).get("tools") is not None)
        client.notify("notifications/initialized")

        listing = client.request("tools/list").get("result") or {}
        names = [t["name"] for t in listing.get("tools") or []]
        expected = ["create_deck", "get_deck", "add_slide", "add_text", "add_shape", "add_table",
                    "add_chart", "set_notes", "update_element", "delete_element", "import_pptx", "export_pptx"]
        eq("tools/list 개수", len(names), 12)
        check("tools/list 이름", all(n in names for n in expected), ", ".join(names))
        check("각 도구에 inputSchema", all("inputSchema" in t for t in listing["tools"]))

        deck = os.path.join(tmp, "mcp.figdeck.json")
        created = client.call("create_deck", {"deck": deck, "title": "XynxPPT MCP 검증", "aspect": "16:9"})
        eq("create_deck 슬라이드", created["slides"], 1)
        eq("create_deck 비율", created["aspect"], "16:9")

        slide2 = client.call("add_slide", {"deck": deck, "title": "본문", "layout": "title-body"})
        eq("add_slide 번호", slide2["slide"]["index"], 2)
        check("add_slide 레이아웃 요소", len(slide2["slide"]["elements"]) >= 2,
              f"{len(slide2['slide']['elements'])} elements")

        text = client.call("add_text", {
            "deck": deck, "slide": 1, "text": "MCP에서 만든 텍스트\n둘째 줄",
            "x": 90, "y": 70, "w": 620, "h": 120, "font_size": 36, "bold": True,
            "color": "#F5F7FF", "bullet": True, "line_height": 1.4,
        })
        text_id = text["element"]["id"]
        eq("add_text 타입", text["element"]["type"], "text")
        check("add_text id", text_id.startswith("el_"), text_id)

        shape = client.call("add_shape", {
            "deck": deck, "slide": 1, "shape": "ellipse", "x": 760, "y": 90, "w": 220, "h": 220,
            "gradient_from": "#6E5BFF", "gradient_to": "#2FBF8F", "gradient_angle": 45,
            "opacity": 0.6, "rotation": 10, "stroke": "#3B2FA8", "stroke_width": 3,
        })
        eq("add_shape 타입", shape["element"]["type"], "ellipse")

        table = client.call("add_table", {
            "deck": deck, "slide": 2, "x": 80, "y": 300, "w": 560, "h": 220,
            "data": [["구분", "Q1", "Q2"], ["매출", "120", "185"], ["성장률", "8%", "12%"]],
        })
        eq("add_table 크기", (table["element"]["rows"], table["element"]["cols"]), (3, 3))

        chart = client.call("add_chart", {
            "deck": deck, "slide": 2, "chart_type": "bar",
            "labels": ["1월", "2월", "3월", "4월"], "values": [42, 68, 55, 81],
            "title": "월별 매출", "series_name": "매출", "x": 680, "y": 300, "w": 520, "h": 300,
        })
        eq("add_chart 타입", chart["element"]["chartType"], "bar")
        eq("add_chart 값", chart["element"]["values"], [42, 68, 55, 81])

        notes = client.call("set_notes", {"deck": deck, "slide": 1,
                                          "text": "MCP로 설정한 발표자 노트입니다."})
        check("set_notes", "MCP로 설정한" in notes["notes"])

        updated = client.call("update_element", {
            "deck": deck, "slide": 1, "element_id": text_id,
            "patch": {"x": 200, "y": 150, "color": "#FFFFFF", "fontSize": 40},
        })
        check("update_element 적용", updated["updated"] and "x" in updated["updated"],
              ", ".join(updated["updated"]))

        temp_shape = client.call("add_shape", {
            "deck": deck, "slide": 1, "shape": "rect", "x": 10, "y": 10, "w": 40, "h": 40,
            "fill": "#FF8A3D",
        })
        deleted = client.call("delete_element", {
            "deck": deck, "slide": 1, "element_id": temp_shape["element"]["id"],
        })
        eq("delete_element", deleted["deleted"], temp_shape["element"]["id"])

        summary = client.call("get_deck", {"deck": deck})
        eq("get_deck 슬라이드 수", len(summary["slides"]), 2)
        eq("get_deck 통계(표)", summary["stats"]["tables"], 1)
        eq("get_deck 통계(차트)", summary["stats"]["charts"], 1)
        eq("get_deck 통계(노트)", summary["stats"]["notes"], 1)
        first_ids = [e["id"] for e in summary["slides"][0]["elements"]]
        check("get_deck 텍스트 요소", text_id in first_ids, f"{len(first_ids)} elements")

        pptx = os.path.join(tmp, "mcp-export.pptx")
        exported = client.call("export_pptx", {"deck": deck, "pptx_path": pptx})
        check("export_pptx 파일 생성", os.path.exists(pptx) and exported["bytes"] > 5000,
              f"{exported.get('bytes')} bytes")

        res, metrics = verify_pptx.inspect(
            pptx, expect_slides=2, expect_texts=["MCP에서 만든 텍스트", "본문"],
            expect_aspect="16:9", expect_tables=1, expect_charts=1, expect_notes=["MCP로 설정한"],
        )
        ok = res.ok
        check("export_pptx 구조 검증(verify_pptx)", ok,
              "" if ok else "; ".join(f"{c['name']}: {c['detail']}" for c in res.failures()))
        eq("export_pptx 텍스트 노드", metrics["text_nodes"] > 0, True)

        round_trip = client.call("import_pptx", {"pptx_path": pptx,
                                                 "deck": os.path.join(tmp, "roundtrip.figdeck.json")})
        eq("import_pptx 슬라이드", round_trip["slides"], 2)
        eq("import_pptx 표", round_trip["stats"]["tables"], 1)
        eq("import_pptx 차트", round_trip["stats"]["charts"], 1)
        eq("import_pptx 노트", round_trip["stats"]["notes"], 1)

        rt = client.call("get_deck", {"deck": os.path.join(tmp, "roundtrip.figdeck.json")})
        texts = [e.get("text", "") for s in rt["slides"] for e in s["elements"]]
        check("import_pptx 텍스트 복원", any("MCP에서 만든 텍스트" in t for t in texts),
              " / ".join(t[:20] for t in texts if t)[:120])
        table_els = [e for s in rt["slides"] for e in s["elements"] if e["type"] == "table"]
        eq("import_pptx 표 크기", (table_els[0]["rows"], table_els[0]["cols"]), (3, 3))
        chart_els = [e for s in rt["slides"] for e in s["elements"] if e["type"] == "chart"]
        check("import_pptx 차트 값", chart_els and chart_els[0]["values"] == [42, 68, 55, 81],
              str(chart_els[0]["values"] if chart_els else None))
        eq("import_pptx 노트 내용", rt["slides"][0]["notes"], "MCP로 설정한 발표자 노트입니다.")

        # re-export the imported deck: import → export must keep producing a valid file
        rt_pptx = os.path.join(tmp, "roundtrip.pptx")
        client.call("export_pptx", {"deck": os.path.join(tmp, "roundtrip.figdeck.json"),
                                    "pptx_path": rt_pptx})
        res2, _ = verify_pptx.inspect(rt_pptx, expect_slides=2, expect_tables=1, expect_charts=1)
        check("import→export 재검증", res2.ok,
              "" if res2.ok else "; ".join(f"{c['name']}: {c['detail']}" for c in res2.failures()))

        # error paths stay inside the protocol
        missing = client.request("tools/call", {"name": "get_deck",
                                                "arguments": {"deck": os.path.join(tmp, "nope.json")}})
        check("없는 덱 → isError", (missing.get("result") or {}).get("isError") is True,
              ((missing.get("result") or {}).get("content") or [{}])[0].get("text", "")[:80])

        unknown = client.request("tools/call", {"name": "nope", "arguments": {}})
        eq("알 수 없는 도구 → -32602", (unknown.get("error") or {}).get("code"), -32602)

        bad_method = client.request("no/such/method")
        eq("알 수 없는 메서드 → -32601", (bad_method.get("error") or {}).get("code"), -32601)

        ping = client.request("ping")
        eq("ping", ping.get("result"), {})

        check("stdio 서버 종료", client.proc.poll() is None)
    finally:
        client.close()


def test_http(tmp: str) -> None:
    print("\n── MCP HTTP transport (/mcp) ────────────────────────")
    port = free_port()
    proc = subprocess.Popen([sys.executable, HTTP, "--port", str(port), "--root", tmp],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=ROOT)
    try:
        deadline = time.time() + 20
        health = None
        while time.time() < deadline:
            try:
                status, health = http_get(port, "/health")
                if status == 200:
                    break
            except (urllib.error.URLError, ConnectionError):
                time.sleep(0.25)
        check("HTTP 서버 기동", health is not None and health.get("ok") is True, str(health)[:120])
        if health:
            eq("health.version", health.get("version"), "2.1.0")
            eq("health.tools", len(health.get("tools") or []), 12)

        status, init = http_post(port, {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                                        "params": {"protocolVersion": "2025-03-26",
                                                   "capabilities": {},
                                                   "clientInfo": {"name": "http-test", "version": "1"}}})
        eq("POST /mcp initialize 상태", status, 200)
        eq("HTTP initialize protocolVersion", (init.get("result") or {}).get("protocolVersion"), "2025-03-26")

        status, listing = http_post(port, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        eq("HTTP tools/list", len(((listing or {}).get("result") or {}).get("tools") or []), 12)

        deck = os.path.join(tmp, "http.figdeck.json")
        status, created = http_post(port, {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                                           "params": {"name": "create_deck",
                                                      "arguments": {"deck": deck, "title": "HTTP deck", "aspect": "4:3"}}})
        eq("HTTP create_deck", status, 200)
        eq("HTTP create_deck aspect", ((created or {}).get("result") or {}).get("structuredContent", {}).get("aspect"), "4:3")

        status, added = http_post(port, {"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                                         "params": {"name": "add_text",
                                                    "arguments": {"deck": deck, "text": "HTTP 텍스트",
                                                                  "x": 60, "y": 60, "w": 500, "h": 80}}})
        eq("HTTP add_text", status, 200)
        check("HTTP add_text 요소", ((added or {}).get("result") or {}).get("structuredContent", {}).get("element", {}).get("type") == "text")

        pptx = os.path.join(tmp, "http-export.pptx")
        status, exported = http_post(port, {"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                                            "params": {"name": "export_pptx",
                                                       "arguments": {"deck": deck, "pptx_path": pptx}}})
        eq("HTTP export_pptx", status, 200)
        res, _ = verify_pptx.inspect(pptx, expect_slides=1, expect_aspect="4:3",
                                     expect_texts=["HTTP 텍스트"])
        check("HTTP export_pptx 검증", res.ok,
              "" if res.ok else "; ".join(f"{c['name']}: {c['detail']}" for c in res.failures()))

        # notification → 202, no body
        req = urllib.request.Request(f"http://127.0.0.1:{port}/mcp",
                                     data=json.dumps({"jsonrpc": "2.0",
                                                      "method": "notifications/initialized"}).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as res:
            eq("notification 상태", res.status, 202)

        try:
            http_get(port, "/mcp")
            check("GET /mcp → 405", False, "405가 아님")
        except urllib.error.HTTPError as exc:
            eq("GET /mcp → 405", exc.code, 405)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def test_open_pptx(tmp: str) -> None:
    """로컬 브리지 POST /open-pptx — 저장·파일명 정리·dry_run·오류 응답 (실제 HTTP)."""
    print("\n── 로컬 브리지 (/open-pptx) ─────────────────────")
    port = free_port()
    open_dir = os.path.join(tmp, "opened")
    env = dict(os.environ, XYNXPPT_NO_LAUNCH="1")
    proc = subprocess.Popen([sys.executable, HTTP, "--port", str(port), "--root", tmp,
                             "--open-dir", open_dir],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=ROOT, env=env)
    try:
        deadline = time.time() + 20
        health = None
        while time.time() < deadline:
            try:
                status, health = http_get(port, "/health")
                if status == 200:
                    break
            except (urllib.error.URLError, ConnectionError):
                time.sleep(0.25)
        check("브리지 기동", bool(health) and health.get("ok") is True, str(health)[:120])
        if health:
            eq("health.open_endpoint", health.get("open_endpoint"), "/open-pptx")
            eq("health.open_dir", os.path.realpath(health.get("open_dir") or ""), os.path.realpath(open_dir))
            eq("health.launch_disabled", health.get("launch_disabled"), True)

        sample = os.path.join(ROOT, "sample-deck.pptx")
        with open(sample, "rb") as fh:
            pptx = fh.read()
        want_sha = hashlib.sha256(pptx).hexdigest()

        status, res = http_post(port, {"name": "분기 발표.pptx",
                                       "data": base64.b64encode(pptx).decode()}, "/open-pptx")
        eq("JSON(base64) 상태", status, 200)
        body = res or {}
        eq("JSON(base64) ok", body.get("ok"), True)
        eq("JSON(base64) 파일명", body.get("filename"), "분기 발표.pptx")
        eq("JSON(base64) 바이트", body.get("bytes"), len(pptx))
        eq("JSON(base64) 저장 경로", os.path.realpath(body.get("path") or ""),
           os.path.realpath(os.path.join(open_dir, "분기 발표.pptx")))
        saved = body.get("path")
        check("저장된 바이트 일치", bool(saved) and os.path.isfile(saved) and
              hashlib.sha256(open(saved, "rb").read()).hexdigest() == want_sha)
        eq("dry_run 이면 launch.launched=False", (body.get("launch") or {}).get("launched"), False)
        eq("dry_run 이유", (body.get("launch") or {}).get("reason"), "dry_run")
        eq("dryRun 플래그", body.get("dryRun"), True)

        status, again = http_post(port, {"name": "분기 발표.pptx", "data": base64.b64encode(pptx).decode()},
                                  "/open-pptx")
        eq("재전송 상태", status, 200)
        eq("같은 이름은 덮어쓰기", (again or {}).get("overwritten"), True)

        status, rawres = http_post_raw(port, pptx,
                                       "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                                       headers={"X-Filename": "../../etc/raw deck.pptx"})
        eq("raw 본문 상태", status, 200)
        eq("raw 파일명 경로 탈출 제거", (rawres or {}).get("filename"), "raw deck.pptx")
        raw_path = (rawres or {}).get("path") or ""
        check("raw 저장은 open_dir 안", os.path.realpath(os.path.dirname(raw_path)) == os.path.realpath(open_dir),
              raw_path)

        status, weird = http_post(port, {"name": 'a<>:"|?*.pptx', "data": base64.b64encode(pptx).decode()},
                                  "/open-pptx")
        eq("금지 문자 상태", status, 200)
        check("금지 문자 치환", all(c not in (weird or {}).get("filename", "") for c in '<>:"|?*'),
              str((weird or {}).get("filename")))

        status, dry = http_post(port, {"name": "dry.pptx", "data": base64.b64encode(pptx).decode(),
                                       "dryRun": True}, "/open-pptx")
        eq("dryRun 요청 상태", status, 200)
        eq("dryRun 요청 저장", os.path.isfile(os.path.join(open_dir, "dry.pptx")), True)

        status, bad = http_post_raw(port, json.dumps({"name": "x.pptx",
                                                      "data": base64.b64encode(b"hello").decode()}).encode(),
                                    "application/json")
        eq("pptx 아닌 데이터 거부", status, 400)
        check("pptx 아닌 데이터 오류문", "pptx" in str((bad or {}).get("error")), str(bad)[:120])

        status, empty = http_post_raw(port, b"", "application/octet-stream")
        eq("빈 본문 거부", status, 400)

        try:
            http_get(port, "/open-pptx")
            check("GET /open-pptx → 405", False, "405가 아님")
        except urllib.error.HTTPError as exc:
            eq("GET /open-pptx → 405", exc.code, 405)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def main() -> int:
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="xynxppt-mcp-")
    print(f"XynxPPT MCP 테스트 · workdir={tmp}")
    try:
        test_stdio(tmp)
        test_http(tmp)
        test_open_pptx(tmp)
    finally:
        if os.environ.get("KEEP_MCP_TMP"):
            print("kept:", tmp)
        else:
            shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n{PASSED} passed · {len(FAILED)} failed")
    if FAILED:
        print("\nFailures:")
        for name, detail in FAILED:
            print(f"  - {name}: {detail}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
