"""
figdeck — export verification (E2E export → OOXML/python-pptx inspection).

Builds a deterministic deck through the public document API, exports it with the real
toolbar button, then opens the produced file and checks that every element survived as
a native, editable PowerPoint object with correct geometry, colour, rotation and type.

Run: python3 tests/test_export.py
"""
import functools
import http.server
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from verify_pptx import inspect, shapes_table  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(ROOT, "tests", "out")
PORT = 8791
EMU_PER_PX = 914400 / 96  # 9525


class Srv(socketserver.TCPServer):
    allow_reuse_address = True


def make_doc(image_data_url):
    return {
        "app": "figdeck", "version": 1, "title": "Export Check",
        "aspect": "16:9", "slideW": 1280, "slideH": 720,
        "slides": [
            {"name": "검증", "background": "#101828", "elements": [
                {"type": "text", "name": "헤드라인", "x": 100, "y": 80, "w": 600, "h": 100,
                 "text": "검증 텍스트", "fontSize": 40, "fontWeight": 700,
                 "color": "#FFCC00", "align": "center"},
                {"type": "rect", "name": "둥근사각", "x": 100, "y": 240, "w": 300, "h": 180,
                 "radius": 24, "fill": "#6E5BFF", "opacity": 0.6, "rotation": 30},
                {"type": "ellipse", "name": "원", "x": 500, "y": 240, "w": 200, "h": 200,
                 "fill": "#2FBF8F", "stroke": "#101828", "strokeWidth": 4},
                {"type": "line", "name": "화살표", "x": 760, "y": 420, "w": 340, "h": 180,
                 "stroke": "#FF0055", "strokeWidth": 3, "arrow": True},
                {"type": "image", "name": "이미지", "x": 900, "y": 80, "w": 160, "h": 80,
                 "src": image_data_url},
            ]},
            {"name": "두번째", "background": "#FFFFFF", "elements": [
                {"type": "text", "x": 80, "y": 80, "w": 800, "h": 80,
                 "text": "두 번째 슬라이드", "fontSize": 36, "color": "#101828"},
            ]},
            {"name": "세번째", "background": "#0E1117", "elements": [
                {"type": "rect", "x": 100, "y": 300, "w": 400, "h": 60, "fill": "#8F7DFF"},
            ]},
        ],
    }


def main():
    os.makedirs(OUT, exist_ok=True)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Srv(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    failures = 0

    def check(name, cond, detail=""):
        nonlocal failures
        ok = bool(cond)
        if not ok:
            failures += 1
        print(f"  [{'OK ' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"http://127.0.0.1:{PORT}/index.html")
        page.wait_for_selector("body[data-ready='1']")

        png = page.evaluate("""() => {
            const c = document.createElement('canvas'); c.width = 160; c.height = 80;
            const x = c.getContext('2d');
            const g = x.createLinearGradient(0, 0, 160, 80);
            g.addColorStop(0, '#6E5BFF'); g.addColorStop(1, '#2FBF8F');
            x.fillStyle = g; x.fillRect(0, 0, 160, 80);
            x.fillStyle = '#fff'; x.font = 'bold 20px sans-serif'; x.fillText('IMG', 48, 48);
            return c.toDataURL('image/png');
        }""")

        import json as _json
        page.evaluate("t => FigDeck.loadJsonText(t)", _json.dumps(make_doc(png)))
        page.wait_for_timeout(400)

        # ── 16:9 export through the toolbar button ──
        with page.expect_download(timeout=60000) as dl:
            page.click("[data-testid=btn-export]")
        path169 = os.path.join(OUT, "verify-16x9.pptx")
        dl.value.save_as(path169)
        print(f"\n16:9 export → {path169} ({os.path.getsize(path169)} bytes)")

        res, metrics = inspect(path169, expect_slides=3, expect_aspect="16:9", expect_pictures=1,
                               expect_texts=["검증 텍스트", "두 번째 슬라이드"])
        print(res.report())
        if not res.ok:
            failures += len(res.failures())

        # ── deep structural checks with python-pptx ──
        from pptx import Presentation
        from pptx.util import Emu
        prs = Presentation(path169)
        s1 = prs.slides[0]
        by_text = {sh.text_frame.text.strip(): sh for sh in s1.shapes if sh.has_text_frame and sh.text_frame.text.strip()}
        by_name = {}
        for sh in s1.shapes:
            by_name.setdefault(sh.shape_type, []).append(sh)

        head = by_text.get("검증 텍스트")
        check("헤드라인 텍스트가 네이티브 도형", head is not None)
        if head is not None:
            check("헤드라인 위치 x=100px", abs(head.left - round(100 * EMU_PER_PX)) <= 9525,
                  f"{Emu(head.left).inches:.3f}in")
            check("헤드라인 위치 y=80px", abs(head.top - round(80 * EMU_PER_PX)) <= 9525,
                  f"{Emu(head.top).inches:.3f}in")
            check("헤드라인 폭 600px", abs(head.width - round(600 * EMU_PER_PX)) <= 9525,
                  f"{Emu(head.width).inches:.3f}in")
            run = head.text_frame.paragraphs[0].runs[0]
            check("폰트 크기 40px → 30pt", abs(run.font.size.pt - 30) < 0.1, f"{run.font.size.pt}pt")
            check("폰트 색 #FFCC00", str(run.font.color.rgb) == "FFCC00", str(run.font.color.rgb))
            check("정렬 center", str(head.text_frame.paragraphs[0].alignment) == "CENTER (2)",
                  str(head.text_frame.paragraphs[0].alignment))

        # rotated rounded rectangle
        rotated = [sh for sh in s1.shapes if abs(sh.rotation - 30) < 0.01]
        check("회전 30° 도형 유지", len(rotated) == 1, f"{len(rotated)}개")
        if rotated:
            sh = rotated[0]
            prst = sh._element.spPr.find(
                "{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom").get("prst")
            check("모서리 둥글기 → roundRect", prst == "roundRect", prst)
            check("채우기 #6E5BFF", str(sh.fill.fore_color.rgb) == "6E5BFF", str(sh.fill.fore_color.rgb))
            alpha = sh.fill.fore_color._xFill.find(".//{http://schemas.openxmlformats.org/drawingml/2006/main}alpha")
            check("투명도 40% → alpha 60%", alpha is not None and abs(int(alpha.get("val")) - 60000) < 200,
                  alpha.get("val") if alpha is not None else "no alpha")

        # ellipse with stroke
        ellipses = [sh for sh in s1.shapes
                    if sh._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom")
                    is not None
                    and sh._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom").get("prst") == "ellipse"]
        check("원이 ellipse 도형으로", len(ellipses) == 1, f"{len(ellipses)}개")
        if ellipses:
            check("원 채우기 #2FBF8F", str(ellipses[0].fill.fore_color.rgb) == "2FBF8F")
            check("원 테두리 색", str(ellipses[0].line.color.rgb) == "101828", str(ellipses[0].line.color.rgb))

        # arrow line
        lines = [sh for sh in s1.shapes
                 if sh._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom")
                 is not None
                 and sh._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom").get("prst") == "line"]
        check("선이 line 도형으로", len(lines) == 1, f"{len(lines)}개")
        if lines:
            ln = lines[0]._element.spPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}ln")
            tail = ln.find("{http://schemas.openxmlformats.org/drawingml/2006/main}tailEnd")
            check("화살표 끝(tailEnd triangle)", tail is not None and tail.get("type") == "triangle",
                  tail.get("type") if tail is not None else "none")

        # picture
        pics = [sh for sh in s1.shapes if str(sh.shape_type).startswith("PICTURE")]
        check("이미지가 PICTURE 객체로", len(pics) == 1, f"{len(pics)}개")
        if pics:
            check("이미지 크기 160x80px",
                  abs(pics[0].width - round(160 * EMU_PER_PX)) <= 9525 and
                  abs(pics[0].height - round(80 * EMU_PER_PX)) <= 9525,
                  f"{Emu(pics[0].width).inches:.2f}x{Emu(pics[0].height).inches:.2f}in")
        media = [n for n in __import__("zipfile").ZipFile(path169).namelist()
                 if n.startswith("ppt/media/") and n.endswith((".png", ".jpg", ".jpeg", ".gif"))]
        check("미디어 파일 포함", len(media) == 1, str(media))
        check("슬라이드 배경색 매핑", metrics["backgrounds"] == ["101828", "FFFFFF", "0E1117"],
              str(metrics.get("backgrounds")))

        # ── 4:3 export ──
        page.click("[data-testid='aspect-4-3']")
        page.wait_for_timeout(400)
        with page.expect_download(timeout=60000) as dl2:
            page.click("[data-testid=btn-export]")
        path43 = os.path.join(OUT, "verify-4x3.pptx")
        dl2.value.save_as(path43)
        print(f"\n4:3 export → {path43} ({os.path.getsize(path43)} bytes)")
        res2, metrics2 = inspect(path43, expect_slides=3, expect_aspect="4:3",
                                 expect_texts=["검증 텍스트"])
        print(res2.report())
        if not res2.ok:
            failures += len(res2.failures())

        check("콘솔 에러 없음", errors == [], str(errors[:3]))
        browser.close()

    httpd.shutdown()

    print("\n도형 매트릭스 (16:9, 첫 8개):")
    for row in shapes_table(path169, limit=8):
        print("   ", row)

    print("\n요약:", "모든 검증 통과" if failures == 0 else f"{failures}개 검증 실패")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
