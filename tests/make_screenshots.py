"""Capture the marketing screenshots from the real app."""
import functools
import http.server
import json
import os
import socketserver
import threading
from urllib.parse import urlparse, parse_qs

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
SHOTS = os.path.join(ROOT, "screenshots")
PORT = 8792

GIS_STUB = """
window.google = { accounts: { oauth2: { initTokenClient: function (cfg) {
  return { requestAccessToken: function () {
    setTimeout(function () {
      cfg.callback({ access_token: 'ya29.demo-token', expires_in: 3600, scope: cfg.scope });
    }, 5);
  } };
} } } };
"""


class Srv(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    os.makedirs(SHOTS, exist_ok=True)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Srv(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_context(viewport={"width": 1600, "height": 1000},
                                   device_scale_factor=2).new_page()
        page.goto(f"http://127.0.0.1:{PORT}/index.html")
        page.wait_for_selector("body[data-ready='1']")
        page.wait_for_timeout(500)

        # 01 — focus view, cover slide with a selected headline
        title = page.evaluate("""() => {
            const s = FigDeck.getDoc().slides[0];
            return s.elements.find(e => e.name === 'title').id;
        }""")
        box = page.locator(f'.el[data-el="{title}"]:visible').first.bounding_box()
        page.mouse.click(box["x"] + 60, box["y"] + 40)
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(SHOTS, "01-focus.png"))
        print("01-focus.png")

        # 02 — grid view, element mid-drag from slide 1 to slide 2
        page.keyboard.press("Escape")
        page.keyboard.press("g")
        page.wait_for_timeout(500)
        slides = page.evaluate("FigDeck.getDoc().slides.map(s => s.id)")
        card = page.evaluate("""() => {
            const s = FigDeck.getDoc().slides[1];
            return s.elements.find(e => e.name === 'card 3 bg').id;
        }""")
        src = page.locator(f'.el[data-el="{card}"]:visible').first.bounding_box()
        target = page.locator(f'.slide-canvas[data-slide="{slides[0]}"]:not(.thumb-canvas):visible').first.bounding_box()
        page.mouse.move(src["x"] + 14, src["y"] + src["height"] - 14)   # card corner, away from its text
        page.mouse.down()
        page.mouse.move(target["x"] + target["width"] * 0.62, target["y"] + target["height"] * 0.58, steps=20)
        page.wait_for_timeout(250)
        page.screenshot(path=os.path.join(SHOTS, "02-grid-drag.png"))
        print("02-grid-drag.png")
        page.mouse.up()
        page.wait_for_timeout(300)
        page.keyboard.press("Control+z")   # restore the demo deck after the drag shot
        page.wait_for_timeout(300)

        # 03 — inspector close-up on a text element (focus view)
        page.keyboard.press("g")
        page.wait_for_timeout(400)
        page.click('[data-testid="slide-item-2"]')
        page.wait_for_timeout(350)
        head = page.evaluate("""() => {
            const s = FigDeck.getDoc().slides[1];
            return s.elements.find(e => e.name === 'heading').id;
        }""")
        b = page.locator(f'.el[data-el="{head}"]:visible').first.bounding_box()
        page.mouse.click(b["x"] + 40, b["y"] + b["height"] / 2)
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(SHOTS, "03-inspector.png"))
        print("03-inspector.png")

        # 04 — present mode
        page.keyboard.press("Escape")
        page.keyboard.press("p")
        page.wait_for_timeout(700)
        page.screenshot(path=os.path.join(SHOTS, "04-present.png"))
        print("04-present.png")
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)

        # 05 — export toast (proof the pptx download fired)
        with page.expect_download(timeout=60000) as dl:
            page.click("[data-testid=btn-export]")
        dl.value.save_as(os.path.join(ROOT, "tests", "out", "screenshot-export.pptx"))
        page.wait_for_timeout(500)
        page.screenshot(path=os.path.join(SHOTS, "05-export.png"))
        print("05-export.png")
        page.wait_for_timeout(3000)   # let the toast fade before the next shot

        # ── 06~09 — 1차 패리티 (표 · 차트 · 그룹 · 노트 · Drive) ──
        import json
        parity = {
            "app": "figdeck", "version": 2, "title": "Parity Deck", "aspect": "16:9",
            "slideW": 1280, "slideH": 720,
            "slides": [{
                "name": "표와 차트", "background": "#0B0D12", "transition": "fade",
                "notes": "표는 분기 실적, 오른쪽은 월별 매출 차트입니다. \n오른쪽 아래 카드 그룹은 팀 단위 요약입니다.",
                "elements": [
                    {"type": "text", "name": "eyebrow", "x": 72, "y": 48, "w": 420, "h": 26,
                     "text": "XYNXPPT · PARITY", "fontSize": 15, "fontWeight": 600, "color": "#8F7DFF"},
                    {"type": "text", "name": "title", "x": 70, "y": 74, "w": 720, "h": 62,
                     "text": "표 · 차트 · 그룹 한 화면에", "fontSize": 40, "fontWeight": 700, "color": "#F5F7FF"},
                    {"type": "table", "name": "실적 표", "x": 72, "y": 160, "w": 520, "h": 250,
                     "rows": 3, "cols": 4, "headerRow": True, "fill": "#FFFFFF",
                     "borderColor": "#D8DEE9", "borderWidth": 2, "fontSize": 16,
                     "cells": [
                         [{"text": "구분"}, {"text": "Q1"}, {"text": "Q2"}, {"text": "Q3"}],
                         [{"text": "매출"}, {"text": "120"}, {"text": "185"}, {"text": "240"}],
                         [{"text": "성장률"}, {"text": "8%"}, {"text": "12%"}, {"text": "19%"}]]},
                    {"type": "chart", "name": "월별 차트", "x": 632, "y": 145, "w": 576, "h": 300,
                     "chartType": "bar", "labels": ["1월", "2월", "3월", "4월"],
                     "values": [42, 68, 55, 81], "seriesName": "매출", "showLegend": True,
                     "chartTitle": "월별 매출"},
                    {"type": "rect", "name": "그라데이션", "x": 72, "y": 440, "w": 250, "h": 120,
                     "radius": 18, "fillType": "gradient",
                     "gradient": {"from": "#6E5BFF", "to": "#2FBF8F", "angle": 120},
                     "text": "GRADIENT", "fontSize": 20, "fontWeight": 700, "color": "#FFFFFF",
                     "align": "center", "valign": "middle"},
                    {"type": "rect", "name": "별", "x": 350, "y": 440, "w": 120, "h": 120, "shape": "star",
                     "fill": "#FF8A3D",
                     "shadow": {"on": True, "color": "#000000", "opacity": 0.5, "blur": 26, "dx": 0, "dy": 14}},
                    {"type": "group", "name": "팀 카드", "x": 470, "y": 486, "w": 400, "h": 120,
                     "children": [
                         {"type": "rect", "name": "카드 배경", "x": 0, "y": 0, "w": 400, "h": 120,
                          "radius": 16, "fill": "#161B26", "stroke": "#2A3244", "strokeWidth": 1.5},
                         {"type": "text", "name": "카드 제목", "x": 24, "y": 22, "w": 340, "h": 30,
                          "text": "그룹화된 카드", "fontSize": 20, "fontWeight": 700, "color": "#E8ECF5"},
                         {"type": "text", "name": "카드 본문", "x": 24, "y": 56, "w": 350, "h": 44,
                          "text": "자식 요소 좌표까지 .pptx에 그대로", "fontSize": 14, "color": "#9AA4BA"}]
                     },
                    {"type": "text", "name": "bullet note", "x": 900, "y": 500, "w": 300, "h": 90,
                     "text": "· Ctrl+G 그룹\n· 셀 더블클릭 편집\n· 차트 타입 전환",
                     "fontSize": 14, "color": "#8F9AB0", "lineHeight": 1.7},
                ]
            }]
        }
        page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(parity))
        page.wait_for_timeout(600)
        page.evaluate("FigDeck.fit()")
        page.wait_for_timeout(300)

        # 06 — table selected, cell picked, table inspector
        tbl = page.evaluate("FigDeck.getDoc().slides[0].elements.find(e => e.type === 'table').id")
        cell = page.locator(f'.el[data-el="{tbl}"] .tbl-cell[data-r="1"][data-c="0"]').first.bounding_box()
        page.mouse.click(cell["x"] + cell["width"] / 2, cell["y"] + cell["height"] / 2)
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, "06-table.png"))
        print("06-table.png")

        # 07 — chart selected with the chart inspector
        ch = page.evaluate("FigDeck.getDoc().slides[0].elements.find(e => e.type === 'chart').id")
        b = page.locator(f'.el[data-el="{ch}"]:visible').first.bounding_box()
        page.mouse.click(b["x"] + 30, b["y"] + 30)
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, "07-chart.png"))
        print("07-chart.png")

        # 08 — group selected + speaker notes panel open
        grp = page.evaluate("FigDeck.getDoc().slides[0].elements.find(e => e.type === 'group').id")
        page.evaluate("id => FigDeck.select([id])", grp)
        page.wait_for_timeout(200)
        page.click("[data-testid=btn-notes]")
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, "08-group-notes.png"))
        print("08-group-notes.png")
        page.click("[data-testid=btn-notes]")
        page.wait_for_timeout(200)

        # 09 — Google Drive backup dialog
        page.click("[data-testid=btn-drive]")
        page.wait_for_timeout(500)
        page.screenshot(path=os.path.join(SHOTS, "09-drive.png"))
        print("09-drive.png")
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)

        # 10 — layout presets popover
        page.click("[data-testid=btn-layout]")
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, "10-layout.png"))
        print("10-layout.png")

        # 11 — .pptx import: an existing deck opened through the toolbar
        page2 = browser.new_context(viewport={"width": 1600, "height": 1000},
                                    device_scale_factor=2).new_page()
        page2.goto(f"http://127.0.0.1:{PORT}/index.html")
        page2.wait_for_selector("body[data-ready='1']")
        page2.wait_for_timeout(500)
        page2.set_input_files("[data-testid=file-open-pptx]", os.path.join(ROOT, "sample-deck.pptx"))
        page2.wait_for_function("() => FigDeck.getDoc().slides[0].notes.length > 0", timeout=30000)
        page2.wait_for_timeout(3400)          # let the import toast fade before the shot
        page2.evaluate("FigDeck.toggleNotes(true)")
        page2.wait_for_timeout(400)
        page2.screenshot(path=os.path.join(SHOTS, "11-pptx-import.png"))
        print("11-pptx-import.png")
        page2.context.close()

        # ── 12~13 — 2차 확장 (우클릭 메뉴 · 프레임 · 컴포넌트) ──
        page3 = browser.new_context(viewport={"width": 1600, "height": 1000},
                                    device_scale_factor=2).new_page()
        page3.goto(f"http://127.0.0.1:{PORT}/index.html")
        page3.wait_for_selector("body[data-ready='1']")
        page3.wait_for_timeout(500)

        # 12 — element right-click menu on the feature slide
        page3.click('[data-testid="slide-item-2"]')
        page3.wait_for_timeout(400)
        head = page3.evaluate("""() => {
            const s = FigDeck.getDoc().slides[1];
            return s.elements.find(e => e.name === 'heading').id;
        }""")
        b = page3.locator(f'.el[data-el="{head}"]:visible').first.bounding_box()
        page3.mouse.click(b["x"] + 90, b["y"] + b["height"] / 2, button="right")
        page3.wait_for_timeout(400)
        page3.screenshot(path=os.path.join(SHOTS, "12-context-menu.png"))
        print("12-context-menu.png")
        page3.keyboard.press("Escape")
        page3.wait_for_timeout(200)

        # 13 — a card wrapped in a frame, registered as a component, two synced instances
        demo = {
            "app": "figdeck", "version": 2, "title": "Component demo", "aspect": "16:9",
            "slideW": 1280, "slideH": 720,
            "slides": [{
                "name": "컴포넌트", "background": "#E9EDF5",
                "elements": [
                    {"type": "text", "name": "heading", "x": 80, "y": 56, "w": 900, "h": 56,
                     "text": "컴포넌트 하나로 카드 여러 장", "fontSize": 40, "fontWeight": 700, "color": "#101828"},
                    {"type": "text", "name": "lead", "x": 80, "y": 120, "w": 820, "h": 30,
                     "text": "마스터를 고치면 연결된 인스턴스가 즉시 따라옵니다",
                     "fontSize": 18, "color": "#5B6478"},
                    {"type": "rect", "name": "card bg", "x": 0, "y": 0, "w": 340, "h": 230,
                     "radius": 20, "fill": "#FFFFFF", "stroke": "#DCE2EE", "strokeWidth": 1,
                     "shadow": {"on": True, "color": "#1B2540", "opacity": 0.18, "blur": 24, "dx": 0, "dy": 10}},
                    {"type": "rect", "name": "accent", "x": 28, "y": 28, "w": 48, "h": 48,
                     "radius": 14, "fill": "#6E5BFF"},
                    {"type": "text", "name": "card title", "x": 28, "y": 96, "w": 284, "h": 36,
                     "text": "Feature card", "fontSize": 24, "fontWeight": 700, "color": "#101828"},
                    {"type": "text", "name": "card body", "x": 28, "y": 138, "w": 284, "h": 66,
                     "text": "마스터를 수정하면\n연결된 인스턴스가 함께 바뀝니다",
                     "fontSize": 14, "color": "#4A5468", "lineHeight": 1.5}
                ]
            }]
        }
        page3.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(demo))
        page3.wait_for_timeout(500)
        ids = page3.evaluate("() => FigDeck.getDoc().slides[0].elements.slice(2).map(e => e.id)")
        page3.evaluate("ids => FigDeck.select(ids)", ids)
        page3.wait_for_timeout(200)
        page3.keyboard.press("Control+Alt+g")
        page3.wait_for_timeout(400)
        fid = page3.evaluate("() => FigDeck.getState().selection[0]")
        page3.evaluate("""() => { const f = FD.model.selectedEl(); f.x = 80; f.y = 260; f.name = 'Feature card'; }""")
        page3.keyboard.press("Control+Alt+k")
        page3.wait_for_timeout(500)
        comp_id = page3.evaluate("() => FigDeck.getDoc().components[0].id")
        page3.evaluate("""(comp) => {
            for (const x of [470, 860]) {
                const inst = FD.components.addInstance(comp);
                inst.x = x; inst.y = 260; inst.w = 340; inst.h = 230;
            }
            FD.model.tx(() => {});
            FD.model.select([FD.model.doc.components[0].masterId]);
            FD.view.render();
        }""", comp_id)
        page3.wait_for_timeout(3600)          # let the toast fade
        page3.evaluate("id => FigDeck.select([id])", fid)
        page3.wait_for_timeout(300)
        page3.evaluate("FigDeck.fit()")
        page3.wait_for_timeout(300)
        page3.screenshot(path=os.path.join(SHOTS, "13-components-frame.png"))
        print("13-components-frame.png")
        page3.context.close()

        # 14 — Google Slides 왕복 연동 (Drive API는 모킹)
        slides_state = {"rows": [
            {"id": "s1", "name": "2026 제품 로드맵", "modifiedTime": "2026-11-30T09:12:00.000Z",
             "webViewLink": "https://docs.google.com/presentation/d/s1/edit"},
            {"id": "s2", "name": "Q4 실적 보고 (팀 공유)", "modifiedTime": "2026-11-27T18:40:00.000Z",
             "webViewLink": "https://docs.google.com/presentation/d/s2/edit"},
            {"id": "s3", "name": "브랜드 가이드 v3", "modifiedTime": "2026-11-21T11:05:00.000Z",
             "webViewLink": "https://docs.google.com/presentation/d/s3/edit"},
        ]}

        def slides_route(route):
            url = route.request.url
            method = route.request.method
            if "accounts.google.com" in url:
                return route.fulfill(status=200, content_type="application/javascript", body=GIS_STUB)
            u = urlparse(url)
            q = parse_qs(u.query)
            if u.path == "/drive/v3/files" and method == "GET":
                if "presentation" in q.get("q", [""])[0]:
                    return route.fulfill(status=200, content_type="application/json",
                                         body=json.dumps({"files": slides_state["rows"]}))
                return route.fulfill(status=200, content_type="application/json", body='{"files": []}')
            if u.path == "/drive/v3/files" and method == "POST":
                return route.fulfill(status=200, content_type="application/json", body='{"id": "folder-slides"}')
            if u.path.startswith("/upload/drive/v3/files"):
                return route.fulfill(status=200, content_type="application/json", body=json.dumps({
                    "id": "s1", "name": "2026 제품 로드맵",
                    "webViewLink": "https://docs.google.com/presentation/d/s1/edit"}))
            return route.fulfill(status=404, body="{}")

        page4 = browser.new_context(viewport={"width": 1600, "height": 1000},
                                    device_scale_factor=2).new_page()
        page4.route("https://accounts.google.com/**", slides_route)
        page4.route("https://www.googleapis.com/**", slides_route)
        page4.goto(f"http://127.0.0.1:{PORT}/index.html")
        page4.wait_for_selector("body[data-ready='1']")
        page4.wait_for_timeout(500)
        page4.fill("#doc-title", "2026 제품 로드맵")
        page4.press("#doc-title", "Tab")
        page4.evaluate("FigDeck.gdrive.setClientId('482913-demo.apps.googleusercontent.com')")
        page4.wait_for_timeout(300)
        page4.click("[data-testid=btn-drive]")
        page4.wait_for_timeout(400)
        page4.click("[data-testid=drive-connect]")
        page4.wait_for_function("() => FigDeck.gdrive.status().connected", timeout=10000)
        page4.wait_for_function("() => document.querySelectorAll('#drive-slides-list .drive-row').length >= 3",
                                timeout=15000)
        page4.click("[data-testid=drive-slides-export]")
        page4.wait_for_function("() => FigDeck.gdrive.lastExport() !== null", timeout=30000)
        page4.wait_for_timeout(3400)          # let the toast fade
        page4.evaluate("""() => {
            const card = document.querySelector('#drive-modal .modal-card');
            card.scrollTop = card.scrollHeight;
        }""")
        page4.wait_for_timeout(400)
        page4.screenshot(path=os.path.join(SHOTS, "14-google-slides-sync.png"))
        print("14-google-slides-sync.png")
        page4.context.close()

        # 15 — 상단 파일 메뉴: 열기 · 불러오기 · 저장 라벨 + Ctrl+O / Ctrl+S
        page5 = browser.new_context(viewport={"width": 1600, "height": 1000},
                                    device_scale_factor=2).new_page()
        page5.goto(f"http://127.0.0.1:{PORT}/index.html")
        page5.wait_for_selector("body[data-ready='1']")
        page5.wait_for_timeout(500)
        page5.click("[data-testid=btn-open-menu]")
        page5.wait_for_timeout(400)
        page5.screenshot(path=os.path.join(SHOTS, "15-file-menu-ui.png"))
        print("15-file-menu-ui.png")
        page5.context.close()

        browser.close()
    httpd.shutdown()


if __name__ == "__main__":
    main()
