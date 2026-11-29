"""Capture the marketing screenshots from the real app."""
import functools
import http.server
import os
import socketserver
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
SHOTS = os.path.join(ROOT, "screenshots")
PORT = 8792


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

        browser.close()
    httpd.shutdown()


if __name__ == "__main__":
    main()
