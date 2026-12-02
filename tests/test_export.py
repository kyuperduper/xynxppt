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


class Srv(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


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


def make_parity_doc():
    """Deck exercising the 1차 parity objects: table, chart, group, gradient, bullets, notes."""
    return {
        "app": "figdeck", "version": 2, "title": "Parity Check",
        "aspect": "16:9", "slideW": 1280, "slideH": 720,
        "slides": [{
            "name": "1차", "background": "#0E1117", "transition": "fade",
            "notes": "발표자 노트입니다. 표와 차트를 설명합니다.",
            "elements": [
                {"type": "text", "name": "제목", "x": 80, "y": 60, "w": 700, "h": 70,
                 "text": "표 · 차트 · 그룹", "fontSize": 40, "fontWeight": 700, "color": "#FFFFFF",
                 "letterSpacing": 2},
                {"type": "rect", "name": "그라데이션", "x": 80, "y": 150, "w": 220, "h": 90, "radius": 16,
                 "fillType": "gradient", "gradient": {"from": "#6E5BFF", "to": "#2FBF8F", "angle": 45},
                 "text": "GRAD", "fontSize": 22, "color": "#FFFFFF", "align": "center"},
                {"type": "rect", "name": "별", "x": 330, "y": 150, "w": 110, "h": 110, "shape": "star",
                 "fill": "#FF8A3D",
                 "shadow": {"on": True, "color": "#000000", "opacity": 0.45, "blur": 20, "dx": 0, "dy": 12}},
                {"type": "group", "name": "그룹", "x": 620, "y": 150, "w": 300, "h": 110, "rotation": 0,
                 "children": [
                     {"type": "rect", "name": "카드", "x": 0, "y": 0, "w": 300, "h": 110, "radius": 14, "fill": "#1B2130"},
                     {"type": "text", "name": "카드글자", "x": 20, "y": 30, "w": 260, "h": 50, "text": "그룹 자식",
                      "fontSize": 24, "color": "#E8ECF5"}]},
                {"type": "table", "name": "표", "x": 80, "y": 300, "w": 520, "h": 240, "rows": 3, "cols": 3,
                 "headerRow": True, "borderColor": "#D8DEE9", "borderWidth": 2, "fontSize": 16,
                 "cells": [
                     [{"text": "구분"}, {"text": "Q1"}, {"text": "Q2"}],
                     [{"text": "매출", "fill": "#EEF1FF"}, {"text": "120"}, {"text": "185"}],
                     [{"text": "성장", "bold": True}, {"text": "8%"}, {"text": "12%"}]]},
                {"type": "chart", "name": "차트", "x": 640, "y": 300, "w": 560, "h": 330, "chartType": "bar",
                 "labels": ["1월", "2월", "3월", "4월"], "values": [42, 68, 55, 81],
                 "seriesName": "매출", "showLegend": True, "chartTitle": "월별 매출"},
                {"type": "text", "name": "불릿", "x": 80, "y": 570, "w": 520, "h": 120,
                 "text": "첫 번째 요점\n두 번째 요점\n세 번째 요점", "fontSize": 18, "color": "#C9D2E3",
                 "bullet": True, "lineHeight": 1.5}]
        }]
    }


def make_container_doc():
    """frame·instance 공통 테스트 덱 — 웹(PptxGenJS)과 Python(python-pptx) 두 경로에 같은 파일을 쓴다."""
    return {
        "app": "figdeck", "version": 2, "title": "Container Parity",
        "aspect": "16:9", "slideW": 1280, "slideH": 720,
        "slides": [{
            "name": "컨테이너", "background": "#FFFFFF", "notes": "",
            "elements": [
                {"type": "frame", "name": "프레임", "x": 80, "y": 80, "w": 480, "h": 300,
                 "fill": "#F2F0FF", "stroke": "#6E5BFF", "strokeWidth": 3, "radius": 18,
                 "clipContent": True,
                 "children": [
                     {"type": "text", "name": "프레임 안 텍스트", "x": 24, "y": 24, "w": 400, "h": 60,
                      "text": "프레임 자식", "fontSize": 28, "color": "#101828"}]},
                {"type": "instance", "name": "인스턴스", "x": 640, "y": 80, "w": 400, "h": 240,
                 "componentId": None,
                 "self": {"type": "rect", "fill": "#E9F8F2", "radius": 14, "clipContent": True},
                 "children": [
                     {"type": "text", "name": "인스턴스 텍스트", "x": 20, "y": 40, "w": 340, "h": 60,
                      "text": "인스턴스 자식", "fontSize": 24, "color": "#101828"}]}]}]
    }


def make_override_doc():
    """컴포넌트 마스터 + 인스턴스(overrides) — 웹과 Python 이 같은 결과를 내야 한다."""
    kids = [
        {"id": "el_c1", "childId": "ch_title", "type": "text", "name": "제목", "x": 20, "y": 20,
         "w": 380, "h": 50, "text": "마스터 제목", "fontSize": 28, "color": "#101828"},
        {"id": "el_c2", "childId": "ch_body", "type": "text", "name": "본문", "x": 20, "y": 90,
         "w": 380, "h": 80, "text": "마스터 본문", "fontSize": 18, "color": "#4A5468"},
    ]
    inst_kids = [
        {"id": "el_i1", "childId": "ch_title", "type": "text", "x": 20, "y": 20, "w": 380, "h": 50,
         "text": "마스터 제목", "fontSize": 28, "color": "#101828"},
        {"id": "el_i2", "childId": "ch_body", "type": "text", "x": 20, "y": 90, "w": 380, "h": 80,
         "text": "마스터 본문", "fontSize": 18, "color": "#4A5468"},
    ]
    return {
        "app": "figdeck", "version": 2, "title": "Override Parity",
        "aspect": "16:9", "slideW": 1280, "slideH": 720,
        "components": [{"id": "cmp_1", "name": "카드", "masterId": "el_master"}],
        "slides": [{
            "name": "오버라이드", "background": "#FFFFFF", "notes": "",
            "elements": [
                {"id": "el_master", "type": "group", "name": "카드", "x": 60, "y": 60, "w": 420, "h": 200,
                 "componentId": "cmp_1", "isMaster": True, "children": kids},
                {"id": "el_inst", "type": "instance", "name": "인스턴스", "x": 600, "y": 60, "w": 420, "h": 200,
                 "componentId": "cmp_1",
                 "self": {"type": "rect", "fill": "#E9F8F2", "radius": 12, "clipContent": True},
                 "children": inst_kids,
                 "overrides": {"ch_title": {"text": "인스턴스만의 제목"}, "@self": {"fill": "#FF8800"}}},
            ]
        }]
    }


def all_texts(path):
    """그룹 안까지 내려가며 모든 텍스트를 모은다 (네이티브 group 은 top-level shapes 에 안 보임)."""
    from pptx import Presentation
    out = []

    def walk(shapes):
        for sh in shapes:
            if getattr(sh, "has_text_frame", False) and sh.text_frame.text.strip():
                out.append(sh.text_frame.text.strip())
            if getattr(sh, "shape_type", None) is not None and hasattr(sh, "shapes"):
                try:
                    walk(sh.shapes)
                except Exception:  # noqa: BLE001
                    pass

    for slide in Presentation(path).slides:
        walk(slide.shapes)
    return out


def text_boxes(path):
    """PPTX 안의 텍스트 상자 → {텍스트: (x,y,w,h) px} (비교용)."""
    from pptx import Presentation
    out = {}
    for sh in Presentation(path).slides[0].shapes:
        if sh.has_text_frame and sh.text_frame.text.strip():
            out[sh.text_frame.text.strip()] = (sh.left / EMU_PER_PX, sh.top / EMU_PER_PX,
                                               sh.width / EMU_PER_PX, sh.height / EMU_PER_PX)
    return out


def solid_fills(path):
    from pptx import Presentation
    colors = []
    for sh in Presentation(path).slides[0].shapes:
        try:
            if sh.fill.type is not None:
                colors.append(str(sh.fill.fore_color.rgb))
        except Exception:  # noqa: BLE001
            pass
    return colors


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

        # ── parity deck: native table / chart / group / gradient / notes / bullets ──
        page.evaluate("t => FigDeck.loadJsonText(t)", _json.dumps(make_parity_doc()))
        page.wait_for_timeout(500)
        with page.expect_download(timeout=60000) as dl3:
            page.click("[data-testid=btn-export]")
        path_par = os.path.join(OUT, "verify-parity.pptx")
        dl3.value.save_as(path_par)
        print(f"\n1차 패리티 export → {path_par} ({os.path.getsize(path_par)} bytes)")
        res3, m3 = inspect(path_par, expect_slides=1, expect_aspect="16:9",
                           expect_texts=["표 · 차트 · 그룹", "그룹 자식", "매출"],
                           expect_tables=1, expect_charts=1, expect_groups=1, expect_gradients=1,
                           expect_notes=["발표자 노트입니다"])
        print(res3.report())
        if not res3.ok:
            failures += len(res3.failures())

        prs_p = Presentation(path_par)
        pslide = prs_p.slides[0]
        by_kind = {}
        for sh in pslide.shapes:
            by_kind.setdefault(str(sh.shape_type).split(" ")[0], []).append(sh)

        tbls = by_kind.get("TABLE", [])
        check("표가 네이티브 TABLE 객체", len(tbls) == 1, str(by_kind.keys()))
        if tbls:
            t = tbls[0].table
            check("표 3행 3열", len(t.rows) == 3 and len(t.columns) == 3,
                  f"{len(t.rows)}x{len(t.columns)}")
            check("셀 텍스트 '매출'", t.cell(1, 0).text == "매출", t.cell(1, 0).text)
            check("머리글 굵게", t.cell(0, 0).text_frame.paragraphs[0].runs[0].font.bold is True,
                  str(t.cell(0, 0).text_frame.paragraphs[0].runs[0].font.bold))
            check("셀 채우기 #EEF1FF", str(t.cell(1, 0).fill.fore_color.rgb) == "EEF1FF",
                  str(t.cell(1, 0).fill.fore_color.rgb))
            check("표 위치 80px", abs(tbls[0].left - round(80 * EMU_PER_PX)) <= 9525,
                  f"{Emu(tbls[0].left).inches:.3f}in")

        charts = by_kind.get("CHART", [])
        check("차트가 네이티브 CHART 객체", len(charts) == 1, str(by_kind.keys()))
        if charts:
            ch = charts[0].chart
            check("차트 종류 COLUMN_CLUSTERED", str(ch.chart_type) == "COLUMN_CLUSTERED (51)",
                  str(ch.chart_type))
            check("차트 값 4개", len(ch.plots[0].series[0].values) == 4, str(ch.plots[0].series[0].values))
            check("차트 라벨 1월", "1월" in list(ch.plots[0].categories), str(list(ch.plots[0].categories)))

        groups = by_kind.get("GROUP", [])
        check("그룹이 native GROUP", len(groups) == 1, str(by_kind.keys()))
        if groups:
            kids = list(groups[0].shapes)
            check("그룹 자식 2개", len(kids) == 2, str([k.name for k in kids]))
            geo = {k.name.split("-")[0]: k for k in kids}
            check("그룹 자식 텍스트", any(k.has_text_frame and k.text_frame.text == "그룹 자식" for k in kids))

        # notes page
        check("발표자 노트 페이지", pslide.has_notes_slide, "")
        if pslide.has_notes_slide:
            check("노트 텍스트", "표와 차트를 설명합니다" in pslide.notes_slide.notes_text_frame.text,
                  pslide.notes_slide.notes_text_frame.text[:40])

        # gradient + bullets + letter spacing in OOXML
        import zipfile as _zip
        pxml = _zip.ZipFile(path_par).read("ppt/slides/slide1.xml").decode()
        check("gradFill 2 stop", pxml.count("<a:gs ") == 2, f"{pxml.count('<a:gs ')} stops")
        # CSS 45deg(오른쪽 위) → OOXML 315° (시계방향, 3시 기준) = 18900000
        check("그라데이션 각도 <a:lin ang>", 'ang="18900000"' in pxml,
              (pxml.split("<a:lin")[1][:40] if "<a:lin" in pxml else "none"))
        check("글머리 buChar 3개", pxml.count("<a:buChar") == 3, str(pxml.count("<a:buChar")))
        check("자간 spc 속성", 'spc="150"' in pxml, "")
        check("드롭섀도 outerShdw", "<a:outerShdw" in pxml, "")

        # 그라데이션·드롭섀도 같은 포스트패스 대상이 아닌 요소가 있어도 frame·instance 는 손실 없이 나간다


        # ── frame · instance: 웹 경로와 Python 경로가 같은 덱을 같게 내보낸다 ──
        container_doc = make_container_doc()
        page.evaluate("t => FigDeck.loadJsonText(t, {noSnapshot: true})", _json.dumps(container_doc))
        page.wait_for_timeout(400)
        with page.expect_download(timeout=60000) as dl4:
            page.click("[data-testid=btn-export]")
        path_web = os.path.join(OUT, "verify-containers-web.pptx")
        dl4.value.save_as(path_web)
        print(f"\nframe·instance 웹 내보내기 → {path_web} ({os.path.getsize(path_web)} bytes)")
        res4, _m4 = inspect(path_web, expect_slides=1, expect_aspect="16:9",
                            expect_texts=["프레임 자식", "인스턴스 자식"])
        print(res4.report())
        if not res4.ok:
            failures += len(res4.failures())

        # Python 경로 — 같은 덱을 local/deck.py 로 직접 내보낸다
        sys.path.insert(0, os.path.join(ROOT, "local"))
        import deck as deck_mod  # noqa: E402
        path_py = os.path.join(OUT, "verify-containers-py.pptx")
        try:
            deck_mod.export_pptx(container_doc, path_py)
            check("Python: frame·instance 중단 없이 내보냄", True)
        except Exception as exc:  # noqa: BLE001
            check("Python: frame·instance 중단 없이 내보냄", False, f"{type(exc).__name__}: {exc}")
            path_py = None
        if path_py:
            res5, _m5 = inspect(path_py, expect_slides=1, expect_aspect="16:9",
                                expect_texts=["프레임 자식", "인스턴스 자식"])
            print(res5.report())
            if not res5.ok:
                failures += len(res5.failures())
            web_boxes, py_boxes = text_boxes(path_web), text_boxes(path_py)
            for text in ("프레임 자식", "인스턴스 자식"):
                check(f"양쪽 경로에 '{text}'", text in web_boxes and text in py_boxes,
                      f"web={list(web_boxes)} py={list(py_boxes)}")
                if text in web_boxes and text in py_boxes:
                    dw = max(abs(a - b) for a, b in zip(web_boxes[text][:2], py_boxes[text][:2]))
                    check(f"'{text}' 위치 일치(≤2px)", dw <= 2.0, f"차이 {dw:.1f}px")
            check("프레임 자식 절대 위치(x=104)", abs(py_boxes.get("프레임 자식", (0,))[0] - 104) <= 1.5,
                  str(py_boxes.get("프레임 자식")))
            check("frame·instance 배경색 양쪽 유지",
                  {"F2F0FF", "E9F8F2"}.issubset(set(solid_fills(path_web)))
                  and {"F2F0FF", "E9F8F2"}.issubset(set(solid_fills(path_py))),
                  f"web={solid_fills(path_web)} py={solid_fills(path_py)}")

        # ── 컴포넌트 인스턴스 오버라이드: 웹·Python 모두 같은 값으로 나간다 ──
        override_doc = make_override_doc()
        page.evaluate("t => FigDeck.loadJsonText(t, {noSnapshot: true})", _json.dumps(override_doc))
        page.wait_for_timeout(500)
        with page.expect_download(timeout=60000) as dl5:
            page.click("[data-testid=btn-export]")
        path_web_ov = os.path.join(OUT, "verify-overrides-web.pptx")
        dl5.value.save_as(path_web_ov)
        res6, _m6 = inspect(path_web_ov, expect_slides=1, expect_aspect="16:9",
                            expect_texts=["마스터 제목", "인스턴스만의 제목", "마스터 본문"])
        print(res6.report())
        if not res6.ok:
            failures += len(res6.failures())
        web_texts = all_texts(path_web_ov)
        check("웹: 인스턴스 제목은 오버라이드 값", web_texts.count("인스턴스만의 제목") == 1, str(web_texts))
        check("웹: 마스터 쪽은 그대로", web_texts.count("마스터 제목") == 1, str(web_texts))
        check("웹: 오버라이드 안 된 자식은 양쪽에", web_texts.count("마스터 본문") == 2, str(web_texts))

        path_py_ov = os.path.join(OUT, "verify-overrides-py.pptx")
        try:
            deck_mod.export_pptx(override_doc, path_py_ov)
            check("Python: 인스턴스 오버라이드 내보내기", True)
        except Exception as exc:  # noqa: BLE001
            check("Python: 인스턴스 오버라이드 내보내기", False, f"{type(exc).__name__}: {exc}")
            path_py_ov = None
        if path_py_ov:
            res7, _m7 = inspect(path_py_ov, expect_slides=1, expect_aspect="16:9",
                                expect_texts=["마스터 제목", "인스턴스만의 제목", "마스터 본문"])
            print(res7.report())
            if not res7.ok:
                failures += len(res7.failures())
            py_boxes = text_boxes(path_py_ov)
            check("Python: 인스턴스 오버라이드 글자", "인스턴스만의 제목" in py_boxes, str(list(py_boxes)))
            check("Python: 오버라이드가 원본 글자를 덮어씀",
                  list(py_boxes).count("마스터 제목") == 1, str(list(py_boxes)))
            check("Python: @self 채우기 오버라이드", "FF8800" in solid_fills(path_py_ov),
                  str(solid_fills(path_py_ov)))
            check("웹: @self 채우기 오버라이드", "FF8800" in solid_fills(path_web_ov),
                  str(solid_fills(path_web_ov)))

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
