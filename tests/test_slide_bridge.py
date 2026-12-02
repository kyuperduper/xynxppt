"""
한 장 왕복 편집 브리지(local/server.py) 라우트 검증.

    POST   /edit-slide              .pptx 1장 → 임시 세션 파일 + (dry_run이면 실행 생략)
    GET    /edit-slide/<id>/status  mtime·SHA-256 변화 감지 (changed / writing)
    GET    /edit-slide/<id>/file    수정된 .pptx 바이트
    DELETE /edit-slide/<id>         임시 파일·세션 정리

확인하는 것
  · 네 라우트 모두 X-Xynx-Token 을 요구하고, 허용되지 않은 브라우저 출처는 403
  · JSON(base64) 업로드와 raw 업로드(X-Filename)가 모두 세션을 만들고, 파일명을 안전하게 다듬음
  · 파일을 실제로 다시 저장하면 status.changed=true, /file 은 그 바이트 그대로
  · 저장 전에는 changed=false, writing 필드가 늘 있다(쓰기 중 충돌 방지)
  · DELETE 뒤에는 status/file 이 404, 두 번 지워도 안전
  · 세션은 최대 8개까지만 남고 오래된 것부터 정리, /health 에 edit 엔드포인트 안내

Run: python3 tests/test_slide_bridge.py
"""
import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

from pptx import Presentation
from pptx.util import Inches

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, "local", "server.py")
OUT = os.path.join(ROOT, "tests", "out")

TOKEN = "slide-bridge-token"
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


def request(port, path, method="GET", body=None, token=TOKEN, origin=None, raw=False,
            headers=None, want_bytes=False):
    hdrs = dict(headers or {})
    data = None
    if body is not None:
        if raw:
            data = body if isinstance(body, (bytes, bytearray)) else bytes(body)
        else:
            data = json.dumps(body, ensure_ascii=False).encode()
            hdrs.setdefault("Content-Type", "application/json")
    if token:
        hdrs["X-Xynx-Token"] = token
    if origin:
        hdrs["Origin"] = origin
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            payload = res.read()
            if want_bytes:
                return res.status, payload, res.headers
            return res.status, (json.loads(payload) if payload else None), res.headers
    except urllib.error.HTTPError as exc:
        payload = exc.read()
        if want_bytes:
            return exc.code, payload, exc.headers
        try:
            parsed = json.loads(payload) if payload else None
        except ValueError:
            parsed = None
        return exc.code, parsed, exc.headers


def make_slide(path, text="BRIDGE-SLIDE"):
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(8), Inches(1.4))
    box.text_frame.text = text
    notes = slide.notes_slide
    notes.notes_text_frame.text = "브리지 노트 " + text
    prs.save(path)
    return path


def start(port):
    cmd = [sys.executable, SERVER, "--port", str(port), "--root", tempfile.mkdtemp(prefix="xynx-edit-root-"),
           "--token", TOKEN, "--no-launch"]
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
    os.makedirs(OUT, exist_ok=True)
    v1 = make_slide(os.path.join(OUT, "bridge-slide-v1.pptx"), "BRIDGE-SLIDE-v1")
    v2 = make_slide(os.path.join(OUT, "bridge-slide-v2.pptx"), "BRIDGE-SLIDE-v2")
    b1 = open(v1, "rb").read()
    b2 = open(v2, "rb").read()

    port = free_port()
    proc = start(port)
    try:
        # ── /health 안내 ──────────────────────────────────────────────
        status, health, _ = request(port, "/health", token=None)
        eq("health", status, 200)
        eq("health.edit_endpoint", (health or {}).get("edit_endpoint"), "/edit-slide")
        check("health.edit_dir", bool((health or {}).get("edit_dir")), str((health or {}).get("edit_dir")))
        eq("세션 0개로 시작", (health or {}).get("edit_sessions"), 0)
        check("health 는 토큰을 노출하지 않음", TOKEN not in json.dumps(health), str(health)[:80])

        # ── 가드: 토큰 없음 / 나쁜 출처 ───────────────────────────────
        status, body, _ = request(port, "/edit-slide", method="POST",
                                  body={"name": "a.pptx", "data": base64.b64encode(b1).decode()}, token=None)
        eq("토큰 없는 POST /edit-slide → 401", status, 401)
        status, body, _ = request(port, "/edit-slide", method="POST",
                                  body={"name": "a.pptx", "data": base64.b64encode(b1).decode()},
                                  origin="https://evil.example.com")
        eq("허용되지 않은 Origin → 403", status, 403)
        status, body, _ = request(port, "/edit-slide/nosuchsession/status", token=None)
        eq("토큰 없는 GET status → 401", status, 401)
        status, body, _ = request(port, "/edit-slide/nosuchsession/status")
        eq("없는 세션 status → 404", status, 404)
        status, body, headers = request(port, "/edit-slide", method="POST",
                                        body={"name": "a.pptx", "data": base64.b64encode(b1).decode()},
                                        origin="https://kyuperduper.github.io")
        eq("허용 Origin POST → 200", status, 200)
        eq("CORS 헤더", headers.get("Access-Control-Allow-Origin"), "https://kyuperduper.github.io")
        first_session = (body or {}).get("sessionId")
        request(port, f"/edit-slide/{first_session}", method="DELETE")

        # ── JSON(base64) 업로드 → 세션 생성 ──────────────────────────
        status, start_body, _ = request(port, "/edit-slide", method="POST",
                                        body={"name": "보고서 2장.pptx", "data": base64.b64encode(b1).decode()})
        eq("POST /edit-slide (JSON)", status, 200)
        sid = (start_body or {}).get("sessionId")
        path = (start_body or {}).get("path") or ""
        check("sessionId 발급", bool(sid) and len(sid) >= 12, sid)
        check("세션 파일 저장", os.path.isfile(path), path)
        check("파일 바이트 보존", os.path.isfile(path) and open(path, "rb").read() == b1, os.path.basename(path))
        eq("파일명 정리(.pptx 유지)", os.path.basename(path).endswith(".pptx"), True)
        check("launch dry_run", ((start_body or {}).get("launch") or {}).get("launched") is False,
              str((start_body or {}).get("launch")))
        eq("dryRun 표시", (start_body or {}).get("dryRun"), True)
        check("기준 SHA-256", len(((start_body or {}).get("sha256") or "")) == 64,
              str((start_body or {}).get("sha256"))[:16])

        # ── 수정 전 status ───────────────────────────────────────────
        status, st, _ = request(port, f"/edit-slide/{sid}/status")
        eq("status 200", status, 200)
        eq("저장 전 changed=false", (st or {}).get("changed"), False)
        eq("writing 필드", "writing" in (st or {}), True)
        eq("저장 전 writing=false", (st or {}).get("writing"), False)
        eq("status.name", (st or {}).get("name"), (start_body or {}).get("filename"))

        # ── PowerPoint가 저장한 상황: 파일을 실제로 다시 씀 ──────────
        time.sleep(0.05)
        with open(path, "wb") as fh:
            fh.write(b2)
        status, st2, _ = request(port, f"/edit-slide/{sid}/status")
        eq("저장 후 changed=true", (st2 or {}).get("changed"), True)
        check("새 SHA-256", (st2 or {}).get("sha256") and (st2 or {}).get("sha256") != (start_body or {}).get("sha256"),
              str((st2 or {}).get("sha256"))[:16])

        status, data, headers = request(port, f"/edit-slide/{sid}/file", want_bytes=True)
        eq("GET file 200", status, 200)
        check("GET file 바이트 동일", data == b2, f"{len(data)} bytes")
        check("Content-Type pptx", "presentationml.presentation" in str(headers.get("Content-Type")), str(headers.get("Content-Type")))
        check("Content-Disposition", "attachment" in str(headers.get("Content-Disposition")), str(headers.get("Content-Disposition")))

        # ── DELETE → 정리, 두 번 지워도 안전 ─────────────────────────
        status, gone, _ = request(port, f"/edit-slide/{sid}", method="DELETE")
        eq("DELETE 200", status, 200)
        eq("DELETE removed", (gone or {}).get("removed"), True)
        check("세션 폴더 삭제", not os.path.isdir(os.path.dirname(path)), os.path.dirname(path))
        status, after, _ = request(port, f"/edit-slide/{sid}/status")
        eq("삭제 뒤 status → 404", status, 404)
        status, again, _ = request(port, f"/edit-slide/{sid}", method="DELETE")
        eq("두 번째 DELETE 도 200", status, 200)
        eq("두 번째 DELETE removed=false", (again or {}).get("removed"), False)

        # ── raw 업로드(X-Filename) + 경로 탈출 파일명 ─────────────────
        status, raw_body, _ = request(port, "/edit-slide", method="POST", body=b1, raw=True,
                                      headers={"Content-Type": PPTX_MIME_HEADER, "X-Filename": "../../etc/evil.pptx"})
        eq("raw 업로드 200", status, 200)
        raw_path = (raw_body or {}).get("path") or ""
        check("경로 탈출 제거", os.path.dirname(os.path.dirname(raw_path)) != "/etc"
              and ".." not in os.path.basename(raw_path), raw_path)
        check("raw 파일 내용", os.path.isfile(raw_path) and open(raw_path, "rb").read() == b1, raw_path)
        request(port, f"/edit-slide/{(raw_body or {}).get('sessionId')}", method="DELETE")

        # ── 잘못된 본문 ─────────────────────────────────────────────
        status, bad, _ = request(port, "/edit-slide", method="POST",
                                 body={"name": "x.pptx", "data": base64.b64encode(b"not a zip").decode()})
        eq("zip 아닌 본문 → 400", status, 400)
        check("안내문", "pptx" in str((bad or {}).get("error")), str(bad)[:120])
        status, bad, _ = request(port, "/edit-slide", method="POST", body={"name": "x.pptx"})
        eq("data 없음 → 400", status, 400)
        status, bad, _ = request(port, "/edit-slide/nosuch/file")
        eq("없는 세션 file → 404", status, 404)
        status, bad, _ = request(port, "/edit-slide/nosuch/bogus")
        eq("알 수 없는 하위 경로 → 404", status, 404)

        # ── 세션 상한(8개) ───────────────────────────────────────────
        made = []
        for i in range(10):
            status, body, _ = request(port, "/edit-slide", method="POST",
                                      body={"name": f"s{i}.pptx", "data": base64.b64encode(b1).decode()})
            made.append((body or {}).get("sessionId"))
        status, health, _ = request(port, "/health", token=None)
        check("세션은 8개까지만 유지", (health or {}).get("edit_sessions") <= 8, (health or {}).get("edit_sessions"))
        status, old, _ = request(port, f"/edit-slide/{made[0]}/status")
        eq("가장 오래된 세션은 정리됨", status, 404)
        status, newest, _ = request(port, f"/edit-slide/{made[-1]}/status")
        eq("가장 최근 세션은 살아 있음", status, 200)
        for sid in made:
            request(port, f"/edit-slide/{sid}", method="DELETE")
    finally:
        stop(proc)

    total = PASSED + len(FAILED)
    print(f"\n{PASSED}/{total} passed")
    if FAILED:
        print("\nFailures:")
        for name, detail in FAILED:
            print(f"  - {name}: {detail}")
    return 1 if FAILED else 0


PPTX_MIME_HEADER = "application/vnd.openxmlformats-officedocument.presentationml.presentation"

if __name__ == "__main__":
    sys.exit(main())
