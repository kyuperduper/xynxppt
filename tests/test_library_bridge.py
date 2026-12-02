"""
슬라이드 자료함의 로컬 브리지(local/server.py) 라우트 검증.

    POST /library/scan
    GET  /library/search?q=&tag=&table=1&chart=1
    POST /library/slide  {file, index}

확인하는 것
  · --library-dir 폴더만 읽고, 폴더 밖 경로(..)·다른 확장자는 거부
  · 세 라우트 모두 X-Xynx-Token 을 요구하고, 허용되지 않은 브라우저 출처는 403
  · 한글 공백 무시 검색, 태그·표·차트 필터
  · /library/slide 가 웹 에디터가 바로 넣을 수 있는 슬라이드 JSON 을 돌려줌
  · --library-dir 없이 켜면 409 로 안내

Run: python3 tests/test_library_bridge.py
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, "local", "server.py")
sys.path.insert(0, os.path.join(ROOT, "tests"))
from make_library_decks import build as build_library  # noqa: E402

TOKEN = "library-test-token"
PASSED = 0
FAILED = []


def check(name, ok, detail=""):
    global PASSED
    if ok:
        PASSED += 1
        print(f"  PASS  {name}" + (f" — {detail}" if detail else ""))
    else:
        FAILED.append((name, detail))
        print(f"  FAIL  {name}" + (f" — {detail}" if detail else ""))


def eq(name, actual, expected):
    check(name, actual == expected, f"expected {expected!r}, got {actual!r}")


def free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def request(port, path, method="GET", body=None, token=TOKEN, origin=None):
    headers = {}
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["X-Xynx-Token"] = token
    if origin:
        headers["Origin"] = origin
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, (json.loads(raw) if raw else None), res.headers
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        return exc.code, (json.loads(raw) if raw else None), exc.headers


def start(port, library_dir=None):
    cmd = [sys.executable, SERVER, "--port", str(port), "--root", tempfile.mkdtemp(prefix="xynx-root-"),
           "--token", TOKEN]
    if library_dir:
        cmd += ["--library-dir", library_dir]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=ROOT)
    deadline = time.time() + 25
    while time.time() < deadline:
        try:
            status, body, _ = request(port, "/health", token=None)
            if status == 200 and body and body.get("ok"):
                return proc
        except (urllib.error.URLError, ConnectionError, OSError):
            pass
        time.sleep(0.25)
    proc.kill()
    raise RuntimeError("브리지 서버가 뜨지 않았습니다")


def stop(proc):
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()


def main():
    lib_dir = os.path.join(ROOT, "tests", "out", "library-bridge")
    build_library(lib_dir)
    port = free_port()
    proc = start(port, lib_dir)
    try:
        status, health, _ = request(port, "/health", token=None)
        eq("health", status, 200)
        lib = (health or {}).get("library") or {}
        eq("health.library.enabled", lib.get("enabled"), True)
        check("health.library.dir", os.path.realpath(lib.get("dir") or "") == os.path.realpath(lib_dir), str(lib))
        check("health 는 토큰을 노출하지 않음", TOKEN not in json.dumps(health), str(health)[:80])

        # 토큰 · 출처 가드
        status, denied, _ = request(port, "/library/search?q=", token=None)
        eq("토큰 없는 GET /library/search → 401", status, 401)
        status, denied, _ = request(port, "/library/scan", method="POST", body={}, token=None)
        eq("토큰 없는 POST /library/scan → 401", status, 401)
        status, denied, _ = request(port, "/library/slide", method="POST", body={"file": "sales_v1.pptx", "index": 0},
                                    token=None)
        eq("토큰 없는 POST /library/slide → 401", status, 401)
        status, denied, _ = request(port, "/library/search?q=", origin="https://evil.example.com")
        eq("허용되지 않은 Origin → 403", status, 403)
        status, okc, headers = request(port, "/library/search?q=", origin="https://kyuperduper.github.io")
        eq("허용 Origin → 200", status, 200)
        eq("CORS 헤더", headers.get("Access-Control-Allow-Origin"), "https://kyuperduper.github.io")

        # 스캔
        status, scan, _ = request(port, "/library/scan", method="POST", body={})
        eq("POST /library/scan", status, 200)
        eq("스캔된 슬라이드 수", (scan or {}).get("count"), 3)
        eq("스캔된 파일 수", (scan or {}).get("files"), 3)
        first = ((scan or {}).get("items") or [{}])[0]
        for key in ("id", "sourceFile", "slideIndex", "title", "searchText", "hasTable", "hasChart",
                    "modifiedAt", "tag", "groupKey"):
            check(f"색인 항목에 {key}", key in first, str(first)[:100])
        check("색인 항목은 bridge 표시", first.get("bridge") is True)

        # 검색 — 한글 공백 무시
        status, allres, _ = request(port, "/library/search?q=")
        eq("전체 검색", (allres or {}).get("count"), 3)
        status, spaced, _ = request(port, "/library/search?q=%EB%B6%84%EA%B8%B0%EB%A7%A4%EC%B6%9C")  # '분기매출'
        eq("공백 무시 검색(분기매출)", (spaced or {}).get("count"), 2)
        status, missing, _ = request(port, "/library/search?q=nothing-here")
        eq("없는 검색어", (missing or {}).get("count"), 0)

        # 필터
        status, tables, _ = request(port, "/library/search?q=&table=1")
        eq("표 있음 필터", (tables or {}).get("count"), 2)
        status, charts, _ = request(port, "/library/search?q=&chart=1")
        eq("차트 있음 필터", (charts or {}).get("count"), 1)
        status, tagged, _ = request(port, "/library/search?q=&tag=approved")
        eq("태그 필터(승인 없음)", (tagged or {}).get("count"), 0)

        # 슬라이드 삽입용 JSON
        status, slide, _ = request(port, "/library/slide", method="POST",
                                   body={"file": "sales_v1.pptx", "index": 0})
        eq("POST /library/slide", status, 200)
        doc_slide = (slide or {}).get("slide") or {}
        eq("slide type", doc_slide.get("type", "slide"), "slide")
        check("slide elements", isinstance(doc_slide.get("elements"), list) and len(doc_slide["elements"]) >= 2,
              str(list(doc_slide.keys()))[:100])
        eq("slideW", (slide or {}).get("slideW"), 1280)
        check("title", "분기 매출" in str((slide or {}).get("title")), str((slide or {}).get("title")))
        eq("groupKey", bool((slide or {}).get("groupKey")), True)

        status, bad, _ = request(port, "/library/slide", method="POST", body={"file": "sales_v1.pptx", "index": 99})
        eq("범위 밖 index → 400", status, 400)
        status, bad, _ = request(port, "/library/slide", method="POST", body={"file": "../local/server.py", "index": 0})
        eq("경로 탈출 → 400", status, 400)
        check("경로 탈출 오류문", "경로" in str((bad or {}).get("error")) or "파일" in str((bad or {}).get("error")),
              str(bad)[:120])
        status, bad, _ = request(port, "/library/slide", method="POST", body={"file": "missing.pptx", "index": 0})
        eq("없는 파일 → 400", status, 400)
        status, bad, _ = request(port, "/library/slide", method="POST", body={"file": "/etc/passwd", "index": 0})
        eq("절대 경로 → 400", status, 400)
        status, nf, _ = request(port, "/library/nope")
        eq("없는 라우트 → 404", status, 404)
    finally:
        stop(proc)

    # --library-dir 없이 켜면 안내(409)
    port2 = free_port()
    proc2 = start(port2, None)
    try:
        status, body, _ = request(port2, "/library/scan", method="POST", body={})
        eq("--library-dir 없음 → 409", status, 409)
        check("안내문", "--library-dir" in str((body or {}).get("error")), str(body)[:120])
        status, health, _ = request(port2, "/health", token=None)
        eq("health.library.enabled=false", ((health or {}).get("library") or {}).get("enabled"), False)
    finally:
        stop(proc2)

    total = PASSED + len(FAILED)
    print(f"\n{PASSED}/{total} passed")
    if FAILED:
        print("\nFailures:")
        for name, detail in FAILED:
            print(f"  - {name}: {detail}")
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
