"""
figdeck — 2.8 한 장 PowerPoint 왕복 편집 (브리지 자동 반영 + 웹 1장 내보내기/교체).

시나리오
  A. 원본 패스스루가 살아 있는 장(SmartArt·노트·레이아웃)을 **1장 .pptx로 추출**하면
     원본 slide XML 이 바이트 그대로이고 dgm·노트·레이아웃이 따라온다(1장짜리 유효한 패키지).
  B. 그 1장을 PowerPoint가 저장한 것처럼 고쳐 **이 슬라이드 교체**하면
     모델(개체·노트)이 갱신되고 새 원본 아카이브가 바인딩되며 `미수정`으로 판정된다.
     전체 덱을 내보내면 그 장은 고친 원본 XML 그대로, 나머지 장은 처음 그대로 나간다.
  C. `Ctrl+Z` 한 번으로 교체가 통째로 되돌아가고, 다시 전 장이 원본 바이트로 나간다.
  D. 고친 장은 패스스루가 없으므로 '웹에서 다시 그림' 1장으로 나가고 패키지는 유효하다.
  E. 슬라이드 우클릭 메뉴에 세 항목이 있고, 1장 내보내기가 실제 파일로 내려온다.
  F. 로컬 브리지 왕복 — 편집 시작(dry_run) → 상태 모달 → 파일 저장 감지 → 자동 교체 → 세션 정리.
  G. 비율이 다른 .pptx 는 그대로 넣지 않고 알린다.

Run: python3 tests/test_slide_io.py
"""
import base64
import functools
import http.server
import io
import json
import os
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile

from playwright.sync_api import sync_playwright
from pptx import Presentation
from pptx.util import Inches
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pptx_integrity import check_package, read_rels, resolve, NS_P, NS_R  # noqa: E402
import make_passthrough_deck  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(ROOT, "tests", "out")
PORT = 8794
SERVER = os.path.join(ROOT, "local", "server.py")
TOKEN = "slide-io-token"

failures = 0


def check(name, cond, detail=""):
    global failures
    ok = bool(cond)
    if not ok:
        failures += 1
    print("  [%s] %s%s" % ("OK " if ok else "FAIL", name, (" — " + str(detail)[:200]) if detail else ""))
    return ok


class Srv(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


def free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def server_req(port, path, method="GET", token=TOKEN):
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, path), method=method,
                                 headers={"X-Xynx-Token": token} if token else {})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            raw = res.read()
            return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read()
        try:
            body = json.loads(raw) if raw else None
        except ValueError:
            body = None
        return exc.code, body


def start_bridge(port):
    cmd = [sys.executable, SERVER, "--port", str(port), "--root",
           tempfile.mkdtemp(prefix="xynx-slide-io-"), "--token", TOKEN, "--no-launch"]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True, cwd=ROOT)
    deadline = time.time() + 25
    while time.time() < deadline:
        try:
            status, body = server_req(port, "/health", token=None)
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


def slides_of(path_or_zip):
    z = path_or_zip if isinstance(path_or_zip, zipfile.ZipFile) else zipfile.ZipFile(path_or_zip)
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    rels = read_rels(z, "ppt/presentation.xml")
    out = []
    for sid in pres.findall("{%s}sldIdLst/{%s}sldId" % (NS_P, NS_P)):
        rel = rels[sid.get("{%s}id" % NS_R)]
        out.append(resolve("ppt/presentation.xml", rel["target"]))
    return out


def zip_bytes(files):
    """[(name, bytes)] → zip bytes"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files:
            z.writestr(name, data)
    return buf.getvalue()


def edit_slide_pptx(src_bytes, replacements):
    """PowerPoint가 저장한 것처럼 슬라이드/다이어그램 XML의 글자를 바꿔 다시 묶는다."""
    zin = zipfile.ZipFile(io.BytesIO(src_bytes))
    files = []
    for info in zin.infolist():
        data = zin.read(info.filename)
        if info.filename.endswith(".xml") or info.filename.endswith(".rels"):
            text = data.decode("utf-8")
            for old, new in replacements:
                text = text.replace(old, new)
            data = text.encode("utf-8")
        files.append((info, data))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info, data in files:
            z.writestr(info, data)
    return out.getvalue()


def all_text(doc_slide):
    out = []

    def walk(els):
        for e in els or []:
            if e.get("text"):
                out.append(str(e["text"]))
            walk(e.get("children"))

    walk(doc_slide.get("elements"))
    return "\n".join(out)


def main():
    os.makedirs(OUT, exist_ok=True)
    fixture = os.path.join(OUT, "slide-io-deck.pptx")
    make_passthrough_deck.build(fixture)
    src = zipfile.ZipFile(fixture)
    src_slides = slides_of(src)
    check("픽스처 5장", len(src_slides) == 5, src_slides)

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Srv(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    bridge_port = free_port()
    bridge = start_bridge(bridge_port)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto("http://127.0.0.1:%d/index.html" % PORT)
            page.wait_for_selector("body[data-ready='1']")
            check("앱 버전 2.8.0", page.evaluate("FigDeck.version") == "2.8.0", page.evaluate("FigDeck.version"))

            page.evaluate("""async ([base, token]) => {
                await FigDeck.localBridge.setBase(base);
                await FigDeck.localBridge.setToken(token);
                await FigDeck.localBridge.probe();
                return FigDeck.localBridge.status();
            }""", ["http://127.0.0.1:%d" % bridge_port, TOKEN])

            # ───────────── A. 1장 추출 ─────────────
            print("\nA. 1장만 .pptx로 추출 (원본 패스스루)")
            page.set_input_files("[data-testid=file-open-pptx]", fixture)
            page.wait_for_function("() => FigDeck.getDoc().slides.length === 5 && !!FigDeck.getDoc().slides[1].passthrough",
                                   timeout=30000)
            page.wait_for_timeout(400)
            check("불러온 뒤 5장 모두 미수정", page.evaluate("FigDeck.passthrough.counts()")["preserved"] == 5,
                  page.evaluate("FigDeck.passthrough.counts()"))

            one = page.evaluate("FigDeck.slideIO.single(1)")
            one_path = os.path.join(OUT, "slide-2-only.pptx")
            with open(one_path, "wb") as f:
                f.write(base64.b64decode(one["b64"]))
            check("추출 파일명", one["name"].endswith("-slide-2.pptx"), one["name"])
            check("추출은 원본 그대로(preserved)", one["preserved"] is True, one["summary"])
            z1 = zipfile.ZipFile(one_path)
            out_slides_1 = slides_of(z1)
            check("추출 패키지는 1장", len(out_slides_1) == 1, out_slides_1)
            check("추출 slide XML == 원본 slide2", z1.read(out_slides_1[0]) == src.read(src_slides[1]),
                  "%d vs %d bytes" % (len(z1.read(out_slides_1[0])), len(src.read(src_slides[1]))))
            check("추출본에 SmartArt(dgm)", any(n.startswith("ppt/diagrams/data") for n in z1.namelist()),
                  [n for n in z1.namelist() if n.startswith("ppt/diagrams/")][:3])
            dgm_text = b"".join(z1.read(n) for n in z1.namelist() if n.startswith("ppt/diagrams/data"))
            check("추출본 dgm 에 SmartArt 텍스트", "SMARTART-MARK".encode() in dgm_text, "")
            notes = [n for n in z1.namelist() if n.startswith("ppt/notesSlides/notesSlide")]
            check("추출본에 노트 페이지", len(notes) == 1, notes)
            rep1 = check_package(one_path, expect_slides=1)
            print(rep1.text())
            check("A 패키지 무결성", rep1.ok, [c["name"] for c in rep1.failures()])

            # ───────────── B. 교체 (PowerPoint 저장본) ─────────────
            print("\nB. 수정된 1장 .pptx 로 교체")
            one_bytes = open(one_path, "rb").read()
            mod_bytes = edit_slide_pptx(one_bytes, [
                ("MARK-2", "MARK-2-POWERPOINT"),
                ("SMARTART-MARK 첫 단계", "SMARTART-POWERPOINT 수정"),
            ])
            mod_path = os.path.join(OUT, "slide-2-powerpoint-saved.pptx")
            open(mod_path, "wb").write(mod_bytes)
            mod_slide_xml = zipfile.ZipFile(io.BytesIO(mod_bytes)).read(
                slides_of(zipfile.ZipFile(io.BytesIO(mod_bytes)))[0])
            before = page.evaluate("FigDeck.getDoc().slides[1]")
            result = page.evaluate("""async (b64) => await FigDeck.slideIO.replaceFromBase64(1, b64, 'slide-2-powerpoint-saved.pptx')""",
                                   base64.b64encode(mod_bytes).decode())
            page.wait_for_timeout(500)
            check("교체 결과 passthrough=true", result.get("passthrough") is True, result)
            # SmartArt(graphicFrame)는 모델에 넣지 않고 원본 XML로만 보존한다 → 글상자 2개
            check("교체 결과 개체 수", result.get("elements", 0) >= 2, result.get("elements"))
            doc_after = page.evaluate("FigDeck.getDoc()")
            check("모델에 PowerPoint 글자 반영", "MARK-2-POWERPOINT" in all_text(doc_after["slides"][1]),
                  all_text(doc_after["slides"][1])[:120])
            check("노트 유지", "SmartArt 슬라이드 노트" in (doc_after["slides"][1].get("notes") or ""),
                  (doc_after["slides"][1].get("notes") or "")[:60])
            check("슬라이드 id 유지", doc_after["slides"][1]["id"] == before["id"], doc_after["slides"][1]["id"])
            check("교체 뒤에도 5장 미수정", page.evaluate("FigDeck.passthrough.counts()")["preserved"] == 5,
                  page.evaluate("FigDeck.passthrough.counts()"))
            check("새 아카이브로 바인딩", doc_after["slides"][1]["passthrough"]["archiveId"] != before["passthrough"]["archiveId"],
                  [before["passthrough"]["archiveId"], doc_after["slides"][1]["passthrough"]["archiveId"]])

            pkg = page.evaluate("""async () => {
                const res = await FigDeck.buildPptxPackage();
                const buf = new Uint8Array(await res.blob.arrayBuffer());
                let bin = '';
                for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
                return { b64: btoa(bin), summary: res.summary };
            }""")
            path_b = os.path.join(OUT, "slide-io-replaced.pptx")
            open(path_b, "wb").write(base64.b64decode(pkg["b64"]))
            check("내보내기 요약 5장 보존", pkg["summary"]["preserved"] == 5, pkg["summary"])
            zb = zipfile.ZipFile(path_b)
            out_b = slides_of(zb)
            check("① 교체한 장은 PowerPoint가 저장한 XML 그대로", zb.read(out_b[1]) == mod_slide_xml,
                  "%d vs %d bytes" % (len(zb.read(out_b[1])), len(mod_slide_xml)))
            check("① 교체한 장에 고친 글자", "MARK-2-POWERPOINT" in zb.read(out_b[1]).decode("utf-8"), "")
            for i, want in [(0, 0), (2, 2), (3, 3), (4, 4)]:
                check("② %d번째 장 원본 그대로" % (i + 1), zb.read(out_b[i]) == src.read(src_slides[want]), out_b[i])
            dgm_b = b"".join(zb.read(n) for n in zb.namelist() if n.startswith("ppt/diagrams/data"))
            check("② 바뀐 SmartArt 데이터가 나감", "SMARTART-POWERPOINT".encode() in dgm_b, "")
            notes_b = [n for n in zb.namelist() if n.startswith("ppt/notesSlides/notesSlide")]
            check("② 노트 페이지 보존", len(notes_b) >= 1 and any(
                "SmartArt 슬라이드 노트" in zb.read(n).decode("utf-8") for n in notes_b), notes_b)
            rep_b = check_package(path_b, expect_slides=5)
            print(rep_b.text())
            check("B 패키지 무결성", rep_b.ok, [c["name"] for c in rep_b.failures()])

            # ───────────── C. Ctrl+Z ─────────────
            print("\nC. Ctrl+Z 로 교체 되돌리기")
            page.keyboard.press("Control+z")
            page.wait_for_timeout(500)
            doc_c = page.evaluate("FigDeck.getDoc()")
            check("되돌리면 원래 글자", "MARK-2-POWERPOINT" not in all_text(doc_c["slides"][1]),
                  all_text(doc_c["slides"][1])[:100])
            check("되돌리면 5장 모두 미수정", page.evaluate("FigDeck.passthrough.counts()")["preserved"] == 5,
                  page.evaluate("FigDeck.passthrough.counts()"))
            pkg_c = page.evaluate("""async () => {
                const res = await FigDeck.buildPptxPackage();
                const buf = new Uint8Array(await res.blob.arrayBuffer());
                let bin = '';
                for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
                return btoa(bin);
            }""")
            path_c = os.path.join(OUT, "slide-io-undo.pptx")
            open(path_c, "wb").write(base64.b64decode(pkg_c))
            zc = zipfile.ZipFile(path_c)
            out_c = slides_of(zc)
            check("되돌린 뒤 전 장 원본과 바이트 동일",
                  len(out_c) == 5 and all(zc.read(out_c[i]) == src.read(src_slides[i]) for i in range(5)), out_c)
            page.keyboard.press("Control+Shift+z")
            page.wait_for_timeout(500)
            check("다시 실행하면 교체 상태", "MARK-2-POWERPOINT" in all_text(page.evaluate("FigDeck.getDoc()")["slides"][1]),
                  "")

            # ───────────── D. 고친 장 1장 내보내기 ─────────────
            print("\nD. 웹에서 고친 장은 다시 그려서 1장으로 나간다")
            page.evaluate("""() => {
                FigDeck.select([], FigDeck.getDoc().slides[0].id);
                FigDeck.addElement('text', {text: '고친-장-표시', x: 40, y: 620, w: 500, h: 50, fontSize: 24});
            }""")
            page.wait_for_timeout(300)
            check("고친 장만 새로 생성", page.evaluate("FigDeck.passthrough.counts()")["rebuilt"] == 1,
                  page.evaluate("FigDeck.passthrough.counts()"))
            one_d = page.evaluate("FigDeck.slideIO.single(0)")
            path_d = os.path.join(OUT, "slide-1-rebuilt.pptx")
            open(path_d, "wb").write(base64.b64decode(one_d["b64"]))
            check("D preserved=false", one_d["preserved"] is False, one_d["summary"])
            zd = zipfile.ZipFile(path_d)
            check("D 1장 패키지", len(slides_of(zd)) == 1, slides_of(zd))
            check("D 고친 글자 포함", "고친-장-표시" in "".join(
                zd.read(n).decode("utf-8", "ignore") for n in zd.namelist() if n.startswith("ppt/slides/slide")), "")
            rep_d = check_package(path_d, expect_slides=1)
            check("D 패키지 무결성", rep_d.ok, [c["name"] for c in rep_d.failures()])

            # ───────────── E. 우클릭 메뉴 + 1장 내보내기 다운로드 ─────────────
            print("\nE. 슬라이드 우클릭 메뉴")
            item = page.locator('[data-testid="slide-item-2"]').bounding_box()   # 1부터 시작하는 번호
            page.mouse.click(item["x"] + 20, item["y"] + 20, button="right")
            page.wait_for_timeout(300)
            labels = page.evaluate("FigDeck.contextMenu.labels()")
            for want in ["PowerPoint에서 이 슬라이드 편집", "이 슬라이드만 .pptx 내보내기", "이 슬라이드 교체 (.pptx)"]:
                check("메뉴에 '%s'" % want, want in labels, labels)
            check("메뉴 아이콘(SVG)", page.locator('#context-menu [data-testid="ctx-pptx-edit"] .c-ico svg').count() == 1, "")
            with page.expect_download(timeout=60000) as dl:
                page.click('#context-menu [data-testid="ctx-pptx-export"]')
            page.wait_for_timeout(300)
            fname = dl.value.suggested_filename
            dpath = os.path.join(OUT, "menu-" + fname)
            dl.value.save_as(dpath)
            check("메뉴에서 내려온 1장 파일", fname.endswith("-slide-2.pptx") and os.path.getsize(dpath) > 1000, fname)
            check("내려온 파일도 1장", len(slides_of(dpath)) == 1, slides_of(dpath))

            # ───────────── F. 브리지 왕복 (자동 반영) ─────────────
            print("\nF. 로컬 브리지 — 편집 시작 → 저장 감지 → 자동 교체")
            opened = page.evaluate("FigDeck.slideIO.edit(1)")
            page.wait_for_timeout(500)
            check("편집 세션 시작", bool(opened and opened.get("sessionId")), str(opened)[:120])
            modal = page.evaluate("FigDeck.slideIO.modal()")
            check("상태 모달 표시", modal["visible"] is True, modal)
            check("배지: 저장만 함", "저장만" in modal["badge"], modal["badge"])
            check("모달에 슬라이드 파일 경로", "-slide-2.pptx" in modal["file"], modal["file"])
            state = page.evaluate("FigDeck.localBridge.editState()")
            session_path = state["path"]
            check("세션 파일 존재", os.path.isfile(session_path), session_path)

            # PowerPoint 가 저장한 것처럼 세션 파일을 덮어쓴다
            bridge_mod = edit_slide_pptx(open(one_path, "rb").read(), [
                ("MARK-2", "MARK-2-BRIDGE"),
            ])
            time.sleep(0.1)
            with open(session_path, "wb") as f:
                f.write(bridge_mod)
            page.wait_for_function("() => FigDeck.localBridge.editState() && FigDeck.localBridge.editState().status === 'done'",
                                   timeout=25000)
            page.wait_for_timeout(400)
            doc_f = page.evaluate("FigDeck.getDoc()")
            check("자동 교체로 모델 갱신", "MARK-2-BRIDGE" in all_text(doc_f["slides"][1]),
                  all_text(doc_f["slides"][1])[:120])
            listed = page.evaluate("FigDeck.passthrough.list()")
            check("교체한 장은 미수정으로 판정", listed[1]["unmodified"] is True, listed[1])
            modal_f = page.evaluate("FigDeck.slideIO.modal()")
            check("배지: 반영 완료", "반영 완료" in modal_f["badge"], modal_f["badge"])
            check("세션 정리(모달의 취소/닫기 가능)", page.evaluate("FigDeck.localBridge.editState().stopped") is True, "")
            status, body = server_req(bridge_port, "/edit-slide/%s/status" % opened["sessionId"])
            check("브리지 세션 삭제됨(404)", status == 404, status)
            page.evaluate("FigDeck.localBridge.cancelEdit()")
            page.wait_for_timeout(200)
            check("모달 닫힘", page.evaluate("FigDeck.slideIO.modal()")["visible"] is False, "")

            # ───────────── G. 비율이 다른 파일은 거부 ─────────────
            print("\nG. 비율이 다른 .pptx 는 넣지 않는다")
            wide = os.path.join(OUT, "slide-wide-16x9.pptx")
            prs = Presentation()
            prs.slide_width = Inches(13.333)
            prs.slide_height = Inches(7.5)
            s = prs.slides.add_slide(prs.slide_layouts[6])
            s.shapes.add_textbox(Inches(1), Inches(1), Inches(6), Inches(1)).text_frame.text = "WIDE"
            prs.save(wide)
            wide_b64 = base64.b64encode(open(wide, "rb").read()).decode()
            err = page.evaluate("""async (b64) => {
                try { await FigDeck.slideIO.replaceFromBase64(2, b64, 'wide.pptx'); return null; }
                catch (e) { return String(e && e.message || e); }
            }""", wide_b64)
            check("비율 불일치 오류", err and "비율" in err, err)
            check("거부되면 모델 그대로", "MARK-3" in all_text(page.evaluate("FigDeck.getDoc()")["slides"][2]), "")

            check("콘솔 에러 없음", errors == [], errors[:3])
            browser.close()
    finally:
        stop(bridge)
    httpd.shutdown()
    print("\n요약:", "모든 검증 통과" if failures == 0 else "%d개 검증 실패" % failures)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
