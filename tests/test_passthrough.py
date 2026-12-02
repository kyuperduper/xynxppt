"""
figdeck — 3차: 미수정 슬라이드 원본 OOXML 패스스루 보존 검증.

시나리오
  A. 외부 .pptx(SmartArt·커스텀 도형·이미지·차트·노트)를 열고 **아무것도 고치지 않고** 내보내면
     모든 슬라이드 XML 이 원본과 바이트 단위로 같고, dgm/노트/레이아웃/미디어 파트도 그대로다.
  B. 1장만 고치고, 순서를 바꾸고, 1장을 지운 뒤 내보내면
     ① 고친 장에는 변경 내용이 반영되고
     ② 고치지 않은 장은 원본 SmartArt·XML·노트·레이아웃 그대로이며
     ③ 슬라이드 순서와 [Content_Types].xml·관계가 무결하다.
  C. "전체 새로 생성(패스스루 끄기)" 옵션은 원본을 쓰지 않고 모든 장을 다시 만든다(여전히 유효한 패키지).
  D. 새로고침해도(IndexedDB 복원) 원본 보관이 살아 있어 같은 결과가 나온다.
  E. 되돌리기로 원상복구한 장은 다시 패스스루 대상이 된다.

Run: python3 tests/test_passthrough.py
"""
import base64
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
import zipfile

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pptx_integrity import check_package  # noqa: E402
import make_passthrough_deck  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(ROOT, "tests", "out")
PORT = 8793


class Srv(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


failures = 0


def check(name, cond, detail=""):
    global failures
    ok = bool(cond)
    if not ok:
        failures += 1
    print("  [%s] %s%s" % ("OK " if ok else "FAIL", name, (" — " + str(detail)) if detail else ""))
    return ok


def export_package(page, opts=None):
    data = page.evaluate("""async (opts) => {
        const res = await FigDeck.buildPptxPackage(opts || undefined);
        const buf = new Uint8Array(await res.blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return { b64: btoa(bin), summary: res.summary, line: res.summaryLine };
    }""", opts)
    return base64.b64decode(data["b64"]), data["summary"], data["line"]


def slides_of(z):
    """sldIdLst 순서대로 슬라이드 파트 경로."""
    import xml.etree.ElementTree as ET
    from pptx_integrity import read_rels, resolve, NS_P, NS_R
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    rels = read_rels(z, "ppt/presentation.xml")
    out = []
    for sid in pres.findall("{%s}sldIdLst/{%s}sldId" % (NS_P, NS_P)):
        rel = rels[sid.get("{%s}id" % NS_R)]
        out.append(resolve("ppt/presentation.xml", rel["target"]))
    return out


def deps_of(z, slide_part):
    """슬라이드가 참조하는 레이아웃·마스터·테마·노트 경로."""
    from pptx_integrity import read_rels, resolve
    out = {}
    for rel in read_rels(z, slide_part).values():
        path = resolve(slide_part, rel["target"])
        kind = (rel["type"] or "").rsplit("/", 1)[-1]
        out.setdefault(kind, []).append(path)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    fixture = os.path.join(OUT, "passthrough-deck.pptx")
    make_passthrough_deck.build(fixture)
    src_zip = zipfile.ZipFile(fixture)
    src_slides = ["ppt/slides/slide%d.xml" % i for i in range(1, 6)]
    for p in src_slides:
        assert p in src_zip.namelist(), p

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Srv(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto("http://127.0.0.1:%d/index.html" % PORT)
        page.wait_for_selector("body[data-ready='1']")

        # ───────────── A. 아무것도 고치지 않고 내보내기 ─────────────
        print("\nA. 원본 그대로 내보내기 (수정 없음)")
        page.set_input_files("[data-testid=file-open-pptx]", fixture)
        page.wait_for_function("() => FigDeck.getDoc().slides.length === 5 && !!FigDeck.getDoc().slides[0].passthrough",
                               timeout=30000)
        page.wait_for_timeout(400)
        doc = page.evaluate("FigDeck.getDoc()")
        check("불러온 슬라이드 5장", len(doc["slides"]) == 5, len(doc["slides"]))
        check("슬라이드마다 원본 출처 기록", all(s.get("passthrough") and s["passthrough"].get("digest") for s in doc["slides"]),
              [bool(s.get("passthrough")) for s in doc["slides"]])
        counts = page.evaluate("FigDeck.passthrough.counts()")
        check("미수정 5장으로 판정", counts["preserved"] == 5 and counts["rebuilt"] == 0, counts)

        blob, summary, line = export_package(page)
        path_a = os.path.join(OUT, "passthrough-untouched.pptx")
        with open(path_a, "wb") as f:
            f.write(blob)
        check("요약: 원본 보존 5장", summary["preserved"] == 5 and summary["rebuilt"] == 0, summary)
        check("요약 문구", "원본 보존 5장" in (line or ""), line)

        za = zipfile.ZipFile(path_a)
        out_slides = slides_of(za)
        check("출력 슬라이드 5장", len(out_slides) == 5, out_slides)
        identical = [src_zip.read(s) == za.read(d) for s, d in zip(src_slides, out_slides)]
        check("모든 슬라이드 XML 바이트 동일", all(identical), identical)

        dgm_src = [n for n in src_zip.namelist() if n.startswith("ppt/diagrams/") and not n.endswith("/")]
        dgm_out = [n for n in za.namelist() if n.startswith("ppt/diagrams/") and not n.endswith("/")]
        check("SmartArt(dgm) 파트 5개 보존", len(dgm_src) == 5 and len(dgm_out) == 5, dgm_out)
        dgm_diff = [n for n in dgm_src if not n.endswith(".rels") and
                    not any(za.read(b) == src_zip.read(n) for b in dgm_out)]
        check("dgm 파트 바이트 동일 (관계 파일 제외)", not dgm_diff, dgm_diff)

        # 슬라이드 2 의 노트/레이아웃/마스터가 원본과 같은가
        deps = deps_of(za, out_slides[1])
        notes_out = deps.get("notesSlide", [])
        check("슬라이드 2 노트 페이지가 따라옴", len(notes_out) == 1, notes_out)
        if notes_out:
            check("노트 텍스트 보존", "SmartArt 슬라이드 노트" in za.read(notes_out[0]).decode("utf-8"), "")
        layout_out = deps.get("slideLayout", [])
        check("슬라이드 2 레이아웃이 따라옴", len(layout_out) == 1, layout_out)
        if layout_out:
            check("레이아웃 표식(LAYOUT-MARK) 보존", "LAYOUT-MARK" in za.read(layout_out[0]).decode("utf-8"), layout_out[0])
            from pptx_integrity import read_rels, resolve
            lay_rels = read_rels(za, layout_out[0])
            masters = [resolve(layout_out[0], r["target"]) for r in lay_rels.values()
                       if (r["type"] or "").endswith("/slideMaster")]
            check("슬라이드 2 마스터가 따라옴", len(masters) == 1 and masters[0] in za.namelist(), masters)
            if masters:
                import xml.etree.ElementTree as ET
                from pptx_integrity import read_rels as _read_rels, NS_P as _NS_P, NS_R as _NS_R
                pres_rels = _read_rels(za, "ppt/presentation.xml")
                pres_root = ET.fromstring(za.read("ppt/presentation.xml"))
                reg = [rid for rid in pres_rels
                       if _read_rels and resolve("ppt/presentation.xml", pres_rels[rid]["target"]) == masters[0]]
                listed = [m.get("{%s}id" % _NS_R)
                          for m in pres_root.findall("{%s}sldMasterIdLst/{%s}sldMasterId" % (_NS_P, _NS_P))]
                check("마스터가 presentation 에 등록됨", bool(reg) and bool(set(reg) & set(listed)),
                      "rels=%s listed=%s" % (reg, listed))

        rep_a = check_package(path_a, expect_slides=5)
        print(rep_a.text())
        check("A 패키지 무결성", rep_a.ok, [c["name"] for c in rep_a.failures()])

        # A2. 슬라이드 단위 속성(전환) 변경도 '수정됨'으로 판정 → 되돌리면 다시 미수정
        page.evaluate("FigDeck.setTransition('fade')")
        page.wait_for_timeout(250)
        counts_t = page.evaluate("FigDeck.passthrough.counts()")
        check("전환 변경 → 그 장만 새로 생성", counts_t["preserved"] == 4 and counts_t["rebuilt"] == 1, counts_t)
        page.evaluate("FigDeck.undo()")
        page.wait_for_timeout(250)
        counts_t2 = page.evaluate("FigDeck.passthrough.counts()")
        check("되돌리면 다시 5장 미수정", counts_t2["preserved"] == 5, counts_t2)

        # 내보내기 메뉴 안내 문구
        page.click("[data-testid=btn-export-menu]")
        page.wait_for_timeout(150)
        note = page.locator("[data-testid=export-passthrough-note]")
        check("내보내기 메뉴에 '원본 보존 5장' 안내", note.is_visible() and "원본 보존 5장" in note.inner_text(),
              note.inner_text() if note.count() else "없음")
        fresh_btn = page.locator("[data-testid=btn-export-fresh]")
        check("'전체 새로 생성' 메뉴 노출", fresh_btn.is_visible(), "")
        page.keyboard.press("Escape")
        page.click("body", position={"x": 700, "y": 500})

        # ───────────── B. 1장 수정 · 순서 변경 · 1장 삭제 ─────────────
        print("\nB. 1장만 고치고, 순서를 바꾸고, 1장을 지우기")
        ids = [s["id"] for s in doc["slides"]]
        page.evaluate("""(ids) => {
            FigDeck.select([], ids[0]);
            FigDeck.addElement('text', {text: '수정된-표시', x: 60, y: 600, w: 560, h: 60, fontSize: 28, color: '#C1121F'});
            FigDeck.slides.move([ids[4]], -1);
            FigDeck.slides.move([ids[4]], -1);
            FigDeck.slides.remove([ids[3]]);
        }""", ids)
        page.wait_for_timeout(400)
        doc_b = page.evaluate("FigDeck.getDoc()")
        check("모델 4장", len(doc_b["slides"]) == 4, len(doc_b["slides"]))
        order_b = [s["passthrough"]["slidePath"] for s in doc_b["slides"]]
        check("순서: 1 · 2 · 5 · 3", order_b == ["ppt/slides/slide1.xml", "ppt/slides/slide2.xml",
                                              "ppt/slides/slide5.xml", "ppt/slides/slide3.xml"], order_b)
        counts_b = page.evaluate("FigDeck.passthrough.counts()")
        check("수정한 1장만 새로 생성", counts_b["preserved"] == 3 and counts_b["rebuilt"] == 1, counts_b)

        blob_b, summary_b, line_b = export_package(page)
        path_b = os.path.join(OUT, "passthrough-mixed.pptx")
        with open(path_b, "wb") as f:
            f.write(blob_b)
        check("요약: 원본 보존 3장 · 새로 생성 1장",
              summary_b["preserved"] == 3 and summary_b["rebuilt"] == 1, summary_b)

        zb = zipfile.ZipFile(path_b)
        out_b = slides_of(zb)
        check("출력 슬라이드 4장", len(out_b) == 4, out_b)

        text1 = zb.read(out_b[0]).decode("utf-8")
        check("① 고친 장에 변경 내용이 들어감", "수정된-표시" in text1, "")
        check("① 고친 장은 원본과 다름", zb.read(out_b[0]) != src_zip.read("ppt/slides/slide1.xml"), "")

        pairs = [(out_b[1], "ppt/slides/slide2.xml"), (out_b[2], "ppt/slides/slide5.xml"),
                 (out_b[3], "ppt/slides/slide3.xml")]
        for got, want in pairs:
            check("② %s 가 원본과 바이트 동일" % want.split("/")[-1],
                  zb.read(got) == src_zip.read(want), got)
        check("② SmartArt 슬라이드 원본 XML 유지", "<dgm:relIds" in zb.read(out_b[1]).decode("utf-8"), "")
        check("② 커스텀 도형(custGeom) 유지", "<a:custGeom>" in zb.read(out_b[3]).decode("utf-8"), "")

        dgm_b = [n for n in zb.namelist() if n.startswith("ppt/diagrams/") and not n.endswith("/")]
        check("② dgm 파트 5개 보존", len(dgm_b) == 5, dgm_b)

        deps2 = deps_of(zb, out_b[1])
        notes_b = deps2.get("notesSlide", [])
        check("② 노트 페이지 보존", len(notes_b) == 1 and "SmartArt 슬라이드 노트" in zb.read(notes_b[0]).decode("utf-8"),
              notes_b)
        lay_b = deps2.get("slideLayout", [])
        check("② 레이아웃 표식 보존", len(lay_b) == 1 and "LAYOUT-MARK" in zb.read(lay_b[0]).decode("utf-8"), lay_b)

        # 이미지 파트가 그대로인지 (슬라이드 3 = 출력 4번째)
        img_src = [n for n in src_zip.namelist() if n.startswith("ppt/media/")]
        img_b = [n for n in zb.namelist() if n.startswith("ppt/media/")]
        check("② 미디어 파일 보존", len(img_b) >= len(img_src) and
              all(any(zb.read(b) == src_zip.read(a) for b in img_b) for a in img_src),
              "src=%s out=%s" % (img_src, img_b))

        rep_b = check_package(path_b, expect_slides=4,
                              expect_order=["수정된-표시", "MARK-2", "MARK-5", "MARK-3"])
        print(rep_b.text())
        check("③ B 패키지 무결성·순서", rep_b.ok, [c["name"] for c in rep_b.failures()])
        check("③ 지운 장(차트)은 나가지 않음", not any("MARK-4" in zb.read(s).decode("utf-8") for s in out_b), "")

        # ───────────── C. 전체 새로 생성 옵션 ─────────────
        print("\nC. '전체 새로 생성' 옵션")
        blob_c, summary_c, line_c = export_package(page, {"noPassthrough": True})
        path_c = os.path.join(OUT, "passthrough-fresh.pptx")
        with open(path_c, "wb") as f:
            f.write(blob_c)
        check("요약: 보존 0장", summary_c["preserved"] == 0 and summary_c["rebuilt"] == 4, summary_c)
        check("안내 문구", "전체 새로 생성" in (line_c or ""), line_c)
        zc = zipfile.ZipFile(path_c)
        check("SmartArt 파트 없음", not any(n.startswith("ppt/diagrams/") for n in zc.namelist()), "")
        rep_c = check_package(path_c, expect_slides=4, expect_order=["수정된-표시", "MARK-2", "MARK-5", "MARK-3"])
        print(rep_c.text())
        check("C 패키지 무결성", rep_c.ok, [c["name"] for c in rep_c.failures()])

        # ───────────── E. 되돌리기 → 다시 패스스루 ─────────────
        print("\nE. 되돌리기로 원상복구")
        page.evaluate("FigDeck.undo()")            # 삭제 되돌리기 → 5장
        page.wait_for_timeout(300)
        counts_e = page.evaluate("FigDeck.passthrough.counts()")
        check("삭제를 되돌리면 5장 · 원본 4장", counts_e["total"] == 5 and counts_e["preserved"] == 4, counts_e)
        for _ in range(3):                          # 이동 2번 + 텍스트 추가 되돌리기
            page.evaluate("FigDeck.undo()")
            page.wait_for_timeout(120)
        counts_e2 = page.evaluate("FigDeck.passthrough.counts()")
        check("모두 되돌리면 5장 전부 미수정", counts_e2["total"] == 5 and counts_e2["preserved"] == 5, counts_e2)
        blob_e, summary_e, _ = export_package(page)
        path_e = os.path.join(OUT, "passthrough-undo.pptx")
        with open(path_e, "wb") as f:
            f.write(blob_e)
        ze = zipfile.ZipFile(path_e)
        out_e = slides_of(ze)
        check("되돌린 뒤 다시 전장 바이트 동일",
              len(out_e) == 5 and all(ze.read(d) == src_zip.read(s) for s, d in zip(src_slides, out_e)), out_e)

        # 다시 B 상태로 (삭제·이동·수정)
        for _ in range(4):
            page.evaluate("FigDeck.redo()")
            page.wait_for_timeout(120)
        counts_r = page.evaluate("FigDeck.passthrough.counts()")
        check("다시 실행하면 4장 · 원본 3장", counts_r["total"] == 4 and counts_r["preserved"] == 3, counts_r)

        # ───────────── D. 새로고침 후에도 원본 보관 유지 ─────────────
        print("\nD. 새로고침(IndexedDB 복원) 후 내보내기")
        page.reload()
        page.wait_for_selector("body[data-ready='1']")
        page.wait_for_function("() => FigDeck.getDoc().slides.length === 4", timeout=20000)
        page.wait_for_timeout(500)
        doc_d = page.evaluate("FigDeck.getDoc()")
        check("복원된 문서에 원본 출처 남음", all(s.get("passthrough") for s in doc_d["slides"]),
              [bool(s.get("passthrough")) for s in doc_d["slides"]])
        counts_d = page.evaluate("FigDeck.passthrough.counts()")
        check("복원 후 3장 미수정 판정", counts_d["preserved"] == 3 and counts_d["rebuilt"] == 1, counts_d)
        blob_d, summary_d, _ = export_package(page)
        path_d = os.path.join(OUT, "passthrough-reload.pptx")
        with open(path_d, "wb") as f:
            f.write(blob_d)
        check("복원 후에도 원본 보존 3장", summary_d["preserved"] == 3, summary_d)
        zd = zipfile.ZipFile(path_d)
        out_d = slides_of(zd)
        check("복원 후 슬라이드 2가 원본과 동일", zd.read(out_d[1]) == src_zip.read("ppt/slides/slide2.xml"), out_d[1])
        rep_d = check_package(path_d, expect_slides=4)
        check("D 패키지 무결성", rep_d.ok, [c["name"] for c in rep_d.failures()])

        # ───────────── F. Python/MCP 경로 호환 ─────────────
        print("\nF. Python(local/deck.py) 경로 — 패스스루 메타가 있어도 깨지지 않는다")
        doc_json = page.evaluate("FigDeck.getDoc()")
        sys.path.insert(0, os.path.join(ROOT, "local"))
        import deck as decklib  # noqa: E402
        normalized = decklib.normalize_doc(doc_json)
        check("normalize_doc 가 passthrough 메타를 보존",
              all("passthrough" in s for s in normalized["slides"]), "")
        path_f = os.path.join(OUT, "passthrough-python.pptx")
        try:
            decklib.export_pptx(normalized, path_f)
            check("Python 내보내기 성공", True, "")
        except Exception as exc:  # noqa: BLE001
            check("Python 내보내기 성공", False, "%s: %s" % (type(exc).__name__, exc))
            path_f = None
        if path_f and os.path.exists(path_f):
            rep_f = check_package(path_f, expect_slides=len(normalized["slides"]))
            check("F Python 출력도 유효한 패키지", rep_f.ok, [c["name"] for c in rep_f.failures()])

        # ───────────── G. 원본 보관 상한 ─────────────
        print("\nG. 원본 보관 상한(4개) — 오래된 보관이 정리돼도 내보내기는 안전")
        b64 = base64.b64encode(open(fixture, "rb").read()).decode()
        for _ in range(4):
            page.evaluate("async (b64) => { await FigDeck.importPptxBase64Merge(b64, 'again.pptx'); }", b64)
            page.wait_for_timeout(250)
        archives = page.evaluate("FigDeck.passthrough.archives()")
        check("보관은 4개까지만 유지", len(archives) == 4, len(archives))
        doc_g = page.evaluate("FigDeck.getDoc()")
        check("병합으로 24장", len(doc_g["slides"]) == 24, len(doc_g["slides"]))
        # 새로고침해 메모리 캐시를 비운다 — 이제 오래된 보관은 실제로 없다
        page.reload()
        page.wait_for_selector("body[data-ready='1']")
        page.wait_for_function("() => FigDeck.getDoc().slides.length === 24", timeout=20000)
        page.wait_for_timeout(400)
        blob_g, summary_g, line_g = export_package(page)
        path_g = os.path.join(OUT, "passthrough-pruned.pptx")
        with open(path_g, "wb") as f:
            f.write(blob_g)
        check("요약에 원본 보관 없는 장 표시",
              summary_g["preserved"] == 20 and summary_g["rebuilt"] == 4 and
              summary_g["reasons"].get("missing") == 3 and summary_g["reasons"].get("modified") == 1,
              summary_g)
        check("안내 문구에 보관 없는 장", "원본 보관 없는 장" in (line_g or ""), line_g)
        rep_g = check_package(path_g, expect_slides=24)
        check("G 패키지 무결성", rep_g.ok, [c["name"] for c in rep_g.failures()])

        check("콘솔 에러 없음", errors == [], errors[:3])
        browser.close()

    httpd.shutdown()
    print("\n요약:", "모든 검증 통과" if failures == 0 else "%d개 검증 실패" % failures)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
