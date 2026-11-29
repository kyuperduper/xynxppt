"""
figdeck E2E test suite — Playwright (Chromium).

Serves web/ over a local HTTP server, drives the real UI, and checks both the
DOM and the document model exposed as window.FigDeck.

Run:  python3 tests/test_e2e.py [--headed] [--only name]
"""
import argparse
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
import traceback

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(ROOT, "tests", "out")
PORT = 8790

TESTS = []
RESULTS = []


def test(fn):
    TESTS.append(fn)
    return fn


class Server(socketserver.TCPServer):
    allow_reuse_address = True


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Server(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# ─────────────────────────── helpers ───────────────────────────

def open_app(browser, viewport=(1500, 950)):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]},
                              accept_downloads=True)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console." + m.type + ": " + m.text)
            if m.type == "error" else None)
    page.goto(f"http://127.0.0.1:{PORT}/index.html")
    page.wait_for_selector("body[data-ready='1']")
    page.wait_for_timeout(250)
    page.errors = errors
    return page


def doc(page):
    return page.evaluate("FigDeck.getDoc()")


def state(page):
    return page.evaluate("FigDeck.getState()")


def slides(page):
    return doc(page)["slides"]


def find_el(page, el_id):
    for s in slides(page):
        for e in s["elements"]:
            if e["id"] == el_id:
                return e
    return None


def el_box(page, el_id):
    return page.locator(f'.el[data-el="{el_id}"]:visible').first.bounding_box()


def canvas_box(page, slide_id):
    return page.locator(f'.slide-canvas[data-slide="{slide_id}"]:not(.thumb-canvas):visible').first.bounding_box()


def click_el(page, el_id, dx=0.5, dy=0.5):
    b = el_box(page, el_id)
    page.mouse.click(b["x"] + b["width"] * dx, b["y"] + b["height"] * dy)


def drag(page, x1, y1, x2, y2, steps=12, hold=None):
    if hold:
        page.keyboard.down(hold)
    page.mouse.move(x1, y1)
    page.mouse.down()
    page.mouse.move(x2, y2, steps=steps)
    page.mouse.up()
    if hold:
        page.keyboard.up(hold)
    page.wait_for_timeout(120)


def first_text_el(page, slide_index=0):
    for e in slides(page)[slide_index]["elements"]:
        if e["type"] == "text" and e["text"]:
            return e
    raise AssertionError("no text element")


def assert_eq(actual, expected, msg=""):
    if actual != expected:
        raise AssertionError(f"{msg} — expected {expected!r}, got {actual!r}")


def assert_true(cond, msg=""):
    if not cond:
        raise AssertionError(msg or "assertion failed")


def assert_close(a, b, tol=2.0, msg=""):
    if abs(a - b) > tol:
        raise AssertionError(f"{msg} — expected ~{b}, got {a}")


# ─────────────────────────── tests ───────────────────────────

@test
def focus_view_boots(page):
    """앱이 뜨고 데모 덱(3장, 16:9)이 포커스 뷰에 렌더된다."""
    d = doc(page)
    assert_eq(len(d["slides"]), 3, "slide count")
    assert_eq(d["slideW"], 1280, "slide width")
    assert_eq(d["slideH"], 720, "slide height")
    canvas = canvas_box(page, d["slides"][0]["id"])
    assert_close(canvas["width"] / canvas["height"], 16 / 9, 0.02, "canvas aspect")
    assert_true(page.locator("#stage .slide-canvas").count() == 1, "one focused slide")
    assert_eq(page.locator(".slide-item").count(), 3, "thumbnails")
    assert_eq(state(page)["mode"], "focus", "mode")
    assert_eq(page.errors, [], "console errors")


@test
def select_and_inspect(page):
    """요소 클릭 → 선택 + 인스펙터에 좌표/크기가 채워진다."""
    el = first_text_el(page)
    click_el(page, el["id"])
    assert_eq(state(page)["selection"], [el["id"]], "selection")
    assert_true(page.locator(f'.el.sel[data-el="{el["id"]}"]').count() == 1, "selected class on canvas")
    assert_close(float(page.input_value("#insp-x")), round(el["x"]), 1.5, "inspector X")
    assert_close(float(page.input_value("#insp-y")), round(el["y"]), 1.5, "inspector Y")
    assert_eq(page.locator("#sec-element").is_hidden(), False, "element inspector visible")
    assert_eq(page.locator("#sec-slide").is_hidden(), True, "slide inspector hidden")


@test
def drag_moves_element(page):
    """캔버스에서 드래그하면 픽셀 좌표가 실제로 바뀐다."""
    el = first_text_el(page)
    click_el(page, el["id"])
    b = el_box(page, el["id"])
    scale = canvas_box(page, slides(page)[0]["id"])["width"] / 1280
    cx, cy = b["x"] + b["width"] / 2, b["y"] + b["height"] / 2
    drag(page, cx, cy, cx + 100, cy + 50)
    moved = find_el(page, el["id"])
    assert_close(moved["x"], el["x"] + 100 / scale, 6, "moved x")
    assert_close(moved["y"], el["y"] + 50 / scale, 6, "moved y")


@test
def arrow_keys_nudge(page):
    """화살표 1px, Shift+화살표 10px 이동."""
    el = first_text_el(page)
    click_el(page, el["id"])
    page.keyboard.press("ArrowRight")
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 1, "1px right")
    page.keyboard.press("ArrowDown")
    assert_eq(find_el(page, el["id"])["y"], el["y"] + 1, "1px down")
    page.keyboard.press("Shift+ArrowRight")
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 11, "10px right")
    page.keyboard.press("Shift+ArrowUp")
    assert_eq(find_el(page, el["id"])["y"], el["y"] - 9, "10px up")


@test
def inspector_edits_properties(page):
    """인스펙터로 X/W/회전/투명도/채우기/폰트크기를 바꾸면 모델에 반영된다."""
    el = first_text_el(page)
    click_el(page, el["id"])

    page.fill("#insp-x", "300")
    page.press("#insp-x", "Enter")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["x"], 300, "x from inspector")

    page.fill("#insp-w", "640")
    page.press("#insp-w", "Enter")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["w"], 640, "w from inspector")

    page.fill("#insp-rot", "15")
    page.press("#insp-rot", "Enter")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["rotation"], 15, "rotation")
    assert_true("rotate(15deg)" in page.get_attribute(f'.el[data-el="{el["id"]}"]', "style"), "rotation applied to dom")

    page.fill("#insp-opacity", "40")
    page.press("#insp-opacity", "Enter")
    page.wait_for_timeout(120)
    assert_close(find_el(page, el["id"])["opacity"], 0.4, 0.01, "opacity")

    page.fill("#insp-font-size", "48")
    page.press("#insp-font-size", "Enter")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["fontSize"], 48, "font size")

    page.fill("#insp-fill-hex", "#FF0055")
    page.press("#insp-fill-hex", "Enter")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["fill"].upper(), "#FF0055", "fill color")

    page.click('[data-align="hcenter"]')
    page.wait_for_timeout(100)
    centered = find_el(page, el["id"])
    assert_close(centered["x"], (1280 - centered["w"]) / 2, 1.5, "horizontal center align")


@test
def create_shapes_with_tools(page):
    """R/O/L/T 도구로 드래그해 요소를 만든다."""
    sid = slides(page)[0]["id"]
    page.keyboard.press("r")
    c = canvas_box(page, sid)
    scale = c["width"] / 1280
    drag(page, c["x"] + 100, c["y"] + 100, c["x"] + 100 + 200 * scale, c["y"] + 100 + 120 * scale)
    s = slides(page)[0]
    rect = s["elements"][-1]
    assert_eq(rect["type"], "rect", "rect created")
    assert_close(rect["w"], 200, 8, "rect width")
    assert_close(rect["h"], 120, 8, "rect height")
    assert_eq(state(page)["selection"], [rect["id"]], "new rect selected")
    assert_eq(state(page)["tool"], "select", "tool returns to select")

    page.keyboard.press("o")
    drag(page, c["x"] + 400, c["y"] + 100, c["x"] + 400 + 120 * scale, c["y"] + 100 + 120 * scale)
    ellipse = slides(page)[0]["elements"][-1]
    assert_eq(ellipse["type"], "ellipse", "ellipse created")

    page.keyboard.press("l")
    drag(page, c["x"] + 600, c["y"] + 100, c["x"] + 600 + 180 * scale, c["y"] + 100 + 80 * scale)
    line = slides(page)[0]["elements"][-1]
    assert_eq(line["type"], "line", "line created")
    assert_close(line["w"], 180, 8, "line width")

    page.keyboard.press("t")
    drag(page, c["x"] + 100, c["y"] + 300, c["x"] + 100 + 260 * scale, c["y"] + 300 + 60 * scale)
    text = slides(page)[0]["elements"][-1]
    assert_eq(text["type"], "text", "text created")
    page.keyboard.type("새 텍스트")
    page.mouse.click(c["x"] + 20, c["y"] + 600)   # click outside to commit
    page.wait_for_timeout(150)
    assert_eq(find_el(page, text["id"])["text"], "새 텍스트", "typed text stored")


@test
def text_edit_by_double_click(page):
    """텍스트 요소 더블클릭 → 인라인 편집 → 내용 반영."""
    el = first_text_el(page)
    b = el_box(page, el["id"])
    page.mouse.dblclick(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
    page.wait_for_timeout(150)
    assert_true(page.locator(f'.el.editing[data-el="{el["id"]}"]').count() == 1, "editing mode")
    page.keyboard.type("바뀐 문장")
    page.keyboard.press("Escape")
    page.wait_for_timeout(150)
    assert_eq(find_el(page, el["id"])["text"], "바뀐 문장", "edited text")
    assert_eq(page.locator(".el.editing").count(), 0, "editing ended")


@test
def undo_redo_multi_step(page):
    """여러 동작 뒤 Ctrl+Z / Ctrl+Y가 단계별로 되돌린다."""
    el = first_text_el(page)
    click_el(page, el["id"])
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 3, "3 nudges")

    page.keyboard.press("Control+z")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 2, "undo 1")
    page.keyboard.press("Control+z")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 1, "undo 2")
    page.keyboard.press("Control+y")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["x"], el["x"] + 2, "redo 1")

    # a structural change is undoable too
    n = len(slides(page)[0]["elements"])
    page.keyboard.press("Control+d")
    page.wait_for_timeout(150)
    assert_eq(len(slides(page)[0]["elements"]), n + 1, "duplicated")
    page.keyboard.press("Control+z")
    page.wait_for_timeout(150)
    assert_eq(len(slides(page)[0]["elements"]), n, "undo duplicbecause")


@test
def duplicate_and_delete(page):
    """Ctrl+D 복제, Delete 삭제."""
    el = first_text_el(page)
    click_el(page, el["id"])
    n = len(slides(page)[0]["elements"])
    page.keyboard.press("Control+d")
    page.wait_for_timeout(150)
    s = slides(page)[0]
    assert_eq(len(s["elements"]), n + 1, "element duplicated")
    copy = s["elements"][-1]
    assert_true(copy["id"] != el["id"], "copy has new id")
    assert_eq(state(page)["selection"], [copy["id"]], "copy selected")
    page.keyboard.press("Delete")
    page.wait_for_timeout(150)
    assert_eq(len(slides(page)[0]["elements"]), n, "deleted")


@test
def grid_view_toggle(page):
    """G 키/버튼으로 그리드 뷰 전환, 모든 슬라이드가 캔버스로 펼쳐진다."""
    page.keyboard.press("g")
    page.wait_for_timeout(300)
    assert_eq(state(page)["mode"], "grid", "grid mode by key")
    assert_eq(page.locator(".slide-cell").count(), 3, "cells")
    assert_eq(page.locator(".slide-cell .slide-canvas").count(), 3, "canvases in grid")
    assert_true(page.locator("#focus-wrap").is_hidden(), "focus pane hidden")
    page.click("[data-testid=view-focus]")
    page.wait_for_timeout(300)
    assert_eq(state(page)["mode"], "focus", "back to focus")
    assert_true(page.locator("#focus-wrap").is_visible(), "focus pane visible")


@test
def grid_cross_slide_drag(page):
    """그리드 뷰에서 슬라이드 A의 요소를 B로 드래그해 이동."""
    s = slides(page)
    el = first_text_el(page, 0)
    page.keyboard.press("g")
    page.wait_for_timeout(350)

    src = el_box(page, el["id"])
    target = canvas_box(page, s[1]["id"])
    drag(page, src["x"] + src["width"] / 2, src["y"] + src["height"] / 2,
         target["x"] + target["width"] * 0.45, target["y"] + target["height"] * 0.55, steps=18)
    page.wait_for_timeout(250)

    assert_eq(page.evaluate(f"FigDeck.slideOf('{el['id']}')"), s[1]["id"], "element moved to slide 2")
    d = doc(page)
    assert_true(el["id"] not in [e["id"] for e in d["slides"][0]["elements"]], "removed from slide 1")
    moved = find_el(page, el["id"])
    assert_true(0 <= moved["x"] <= 1280 and 0 <= moved["y"] <= 720, "coords inside slide 2")
    assert_eq(page.errors, [], "no console errors")


@test
def grid_alt_drag_copies(page):
    """그리드 뷰에서 Alt+드래그로 슬라이드 간 복사."""
    s = slides(page)
    el = first_text_el(page, 0)
    before = len(s[1]["elements"])
    page.keyboard.press("g")
    page.wait_for_timeout(350)

    src = el_box(page, el["id"])
    target = canvas_box(page, s[1]["id"])
    drag(page, src["x"] + src["width"] / 2, src["y"] + src["height"] / 2,
         target["x"] + target["width"] * 0.5, target["y"] + target["height"] * 0.4,
         steps=18, hold="Alt")
    page.wait_for_timeout(250)

    d = doc(page)
    assert_true(el["id"] in [e["id"] for e in d["slides"][0]["elements"]], "original stays on slide 1")
    assert_eq(len(d["slides"][1]["elements"]), before + 1, "copy landed on slide 2")
    copy_id = state(page)["selection"][0]
    assert_eq(page.evaluate(f"FigDeck.slideOf('{copy_id}')"), s[1]["id"], "copy selected on slide 2")


@test
def copy_paste_between_slides(page):
    """Ctrl+C / Ctrl+V로 다른 슬라이드에 붙여넣기."""
    d0 = doc(page)
    el = first_text_el(page, 0)
    click_el(page, el["id"])
    page.keyboard.press("Control+c")
    page.click('[data-testid="slide-item-2"]')
    page.wait_for_timeout(200)
    before = len(slides(page)[1]["elements"])
    page.keyboard.press("Control+v")
    page.wait_for_timeout(200)
    s1 = slides(page)[1]
    assert_eq(len(s1["elements"]), before + 1, "pasted element")
    pasted = s1["elements"][-1]
    assert_eq(pasted["text"], el["text"], "same text")
    assert_eq(pasted["id"] == el["id"], False, "new id")


@test
def layers_visibility_and_lock(page):
    """레이어 패널에서 숨기기/잠금이 동작한다."""
    el = first_text_el(page)
    row = page.locator(f'.layer-row[data-el="{el["id"]}"]')
    row.locator('[data-act="visible"]').click()
    page.wait_for_timeout(200)
    assert_eq(find_el(page, el["id"])["visible"], False, "hidden in model")
    assert_eq(page.locator(f'.el[data-el="{el["id"]}"]').count(), 0, "not rendered")
    row.locator('[data-act="visible"]').click()
    page.wait_for_timeout(200)
    assert_eq(find_el(page, el["id"])["visible"], True, "visible again")

    page.locator(f'.layer-row[data-el="{el["id"]}"]').locator('[data-act="lock"]').click()
    page.wait_for_timeout(200)
    assert_eq(find_el(page, el["id"])["locked"], True, "locked in model")
    page.keyboard.press("Escape")
    click_el(page, el["id"])
    page.wait_for_timeout(150)
    assert_eq(state(page)["selection"], [], "locked element not selectable by click")


@test
def slide_management(page):
    """슬라이드 추가/복제/순서 이동/삭제."""
    assert_eq(len(slides(page)), 3, "start")
    page.click("[data-testid=btn-add-slide]")
    page.wait_for_timeout(250)
    assert_eq(len(slides(page)), 4, "added")
    page.click("[data-testid=btn-dup-slide]")
    page.wait_for_timeout(250)
    d = doc(page)
    assert_eq(len(d["slides"]), 5, "duplicated")
    assert_true(d["slides"][2]["name"].endswith("복사"), "copy name")

    cur = state(page)["currentSlideId"]
    idx_before = page.evaluate(f"FigDeck.slideIndex('{cur}')")
    page.click("[data-testid=btn-slide-up]")
    page.wait_for_timeout(200)
    assert_eq(page.evaluate(f"FigDeck.slideIndex('{cur}')"), idx_before - 1, "moved up")

    page.click("[data-testid=btn-del-slide]")
    page.wait_for_timeout(250)
    assert_eq(len(slides(page)), 4, "deleted")


@test
def aspect_switch(page):
    """16:9 → 4:3 전환 시 캔버스와 문서 크기가 바뀐다."""
    page.click("[data-testid='aspect-4-3']")
    page.wait_for_timeout(300)
    d = doc(page)
    assert_eq(d["slideW"], 960, "slideW 4:3")
    assert_eq(d["aspect"], "4:3", "aspect")
    assert_close(d["slideW"] / d["slideH"], 4 / 3, 0.01, "ratio")
    page.click("[data-testid='aspect-16-9']")
    page.wait_for_timeout(300)
    assert_eq(doc(page)["slideW"], 1280, "back to 16:9")


@test
def present_mode(page):
    """발표 모드: 전체화면 오버레이, 좌/우 이동, ESC 종료."""
    page.click("[data-testid=btn-present]")
    page.wait_for_timeout(400)
    assert_true(page.locator("#present").is_visible(), "overlay visible")
    assert_eq(page.text_content("#present-counter").strip(), "1 / 3", "counter start")
    assert_eq(page.locator("#present-stage .slide-canvas").count(), 1, "one slide shown")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(200)
    assert_eq(page.text_content("#present-counter").strip(), "2 / 3", "next")
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(200)
    assert_eq(page.text_content("#present-counter").strip(), "1 / 3", "prev")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert_true(page.locator("#present").is_hidden(), "overlay closed")
    assert_eq(len(slides(page)), 3, "document intact after present")


@test
def json_round_trip(page):
    """JSON 저장 → 다른 세션에서 불러오기."""
    el = first_text_el(page)
    click_el(page, el["id"])
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(120)

    with page.expect_download() as dl:
        page.click("[data-testid=btn-save-json]")
    path = os.path.join(OUT, "deck.json")
    dl.value.save_as(path)
    data = json.load(open(path, encoding="utf-8"))
    assert_eq(len(data["slides"]), 3, "json slide count")
    assert_eq(data["app"], "figdeck", "app tag")

    # mutate the loaded doc through the public loader
    data["title"] = "불러온 덱"
    data["slides"][0]["elements"][0]["x"] = 42
    page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(data))
    page.wait_for_timeout(300)
    d = doc(page)
    assert_eq(d["title"], "불러온 덱", "title from json")
    assert_eq(d["slides"][0]["elements"][0]["x"], 42, "element from json")
    assert_eq(page.input_value("#doc-title"), "불러온 덱", "title input synced")


@test
def autosave_localstorage(page):
    """새로고침해도 localStorage에서 문서가 복원된다."""
    el = first_text_el(page)
    click_el(page, el["id"])
    page.keyboard.press("Shift+ArrowDown")
    page.wait_for_timeout(600)
    expected_y = find_el(page, el["id"])["y"]
    page.reload()
    page.wait_for_selector("body[data-ready='1']")
    page.wait_for_timeout(300)
    restored = find_el(page, el["id"])
    assert_true(restored is not None, "document restored")
    assert_eq(restored["y"], expected_y, "element position restored")


@test
def export_pptx_download(page):
    """내보내기 버튼이 실제 .pptx 파일을 다운로드한다 (E2E)."""
    with page.expect_download(timeout=60000) as dl:
        page.click("[data-testid=btn-export]")
    d = dl.value
    name = d.suggested_filename
    path = os.path.join(OUT, "e2e-export.pptx")
    d.save_as(path)
    assert_true(name.endswith(".pptx"), f"filename {name}")
    assert_true(os.path.getsize(path) > 15000, "file has content")
    with open(path, "rb") as f:
        assert_eq(f.read(2), b"PK", "zip magic")


@test
def offline_bundle(page):
    """PptxGenJS가 로컬 번들로 로드된다(CDN 미사용)."""
    assert_eq(page.evaluate("typeof window.PptxGenJS"), "function", "PptxGenJS global")
    html = page.content()
    assert_true("cdn" not in html.lower(), "no cdn reference in html")
    assert_true(page.evaluate("!!document.querySelector('script[src=\"vendor/pptxgen.bundle.js\"]')"),
                "vendor bundle tag")




@test
def space_drag_pans(page):
    """Space+드래그로 캔버스를 패닝한다."""
    before = page.get_attribute("#stage", "style")
    c = canvas_box(page, slides(page)[0]["id"])
    page.keyboard.down("Space")
    page.mouse.move(c["x"] + 60, c["y"] + 60)
    page.mouse.down()
    page.mouse.move(c["x"] + 160, c["y"] + 130, steps=10)
    page.mouse.up()
    page.keyboard.up("Space")
    after = page.get_attribute("#stage", "style")
    assert_true(before != after, f"transform changed ({before} → {after})")
    assert_true("translate" in after, after)
    page.click("[data-testid=zoom-fit]")
    page.wait_for_timeout(150)


@test
def ctrl_wheel_zooms(page):
    """Ctrl+휠로 확대/축소."""
    z0 = state(page)["zoom"]
    c = canvas_box(page, slides(page)[0]["id"])
    page.mouse.move(c["x"] + c["width"] / 2, c["y"] + c["height"] / 2)
    page.keyboard.down("Control")
    page.mouse.wheel(0, -240)
    page.keyboard.up("Control")
    page.wait_for_timeout(250)
    z1 = state(page)["zoom"]
    assert_true(z1 > z0, f"zoom in {z0} → {z1}")
    page.click("[data-testid=zoom-fit]")
    page.wait_for_timeout(150)


@test
def resize_handle(page):
    """선택 요소의 SE 핸들로 크기를 바꾼다."""
    el = [e for e in slides(page)[1]["elements"] if e["type"] == "rect"][0]
    page.click('[data-testid="slide-item-2"]')
    page.wait_for_timeout(250)
    b0 = el_box(page, el["id"])
    page.mouse.click(b0["x"] + 12, b0["y"] + b0["height"] - 12)   # empty corner of the card
    page.wait_for_timeout(150)
    assert_eq(state(page)["selection"], [el["id"]], "card selected")
    h = page.locator(f'.el[data-el="{el["id"]}"] .handle[data-h="se"]').first.bounding_box()
    scale = canvas_box(page, slides(page)[1]["id"])["width"] / 1280
    drag(page, h["x"] + h["width"] / 2, h["y"] + h["height"] / 2,
         h["x"] + h["width"] / 2 + 60, h["y"] + h["height"] / 2 + 40)
    after = find_el(page, el["id"])
    assert_close(after["w"], el["w"] + 60 / scale, 8, "width grew")
    assert_close(after["h"], el["h"] + 40 / scale, 8, "height grew")


@test
def rotate_handle(page):
    """회전 핸들로 요소를 회전한다."""
    el = [e for e in slides(page)[1]["elements"] if e["type"] == "rect"][0]
    page.click('[data-testid="slide-item-2"]')
    page.wait_for_timeout(250)
    b0 = el_box(page, el["id"])
    page.mouse.click(b0["x"] + 12, b0["y"] + b0["height"] - 12)
    page.wait_for_timeout(150)
    assert_eq(state(page)["selection"], [el["id"]], "card selected")
    h = page.locator(f'.el[data-el="{el["id"]}"] .handle[data-h="rot"]').first.bounding_box()
    box = el_box(page, el["id"])
    drag(page, h["x"] + h["width"] / 2, h["y"] + h["height"] / 2,
         box["x"] + box["width"] + 120, box["y"] + box["height"] / 2, steps=14)
    rot = find_el(page, el["id"])["rotation"]
    assert_true(abs(rot - 90) < 12, f"rotated ~90°, got {rot}")


@test
def smart_snap_guides(page):
    """드래그 중 스마트 스냅 가이드가 나타나고 정렬된다."""
    page.click('[data-testid="slide-item-3"]')
    page.wait_for_timeout(300)
    bars = [e for e in slides(page)[2]["elements"] if e["type"] == "rect"]
    a, b = bars[0], bars[1]
    click_el(page, a["id"])
    ab, bb = el_box(page, a["id"]), el_box(page, b["id"])
    page.mouse.move(ab["x"] + ab["width"] / 2, ab["y"] + ab["height"] / 2)
    page.mouse.down()
    page.mouse.move(bb["x"] - 40, bb["y"] + bb["height"] / 2, steps=14)
    page.wait_for_timeout(150)
    guides = page.locator(".slide-canvas .guide").count()
    page.mouse.up()
    page.wait_for_timeout(150)
    assert_true(guides > 0, f"guides visible while dragging ({guides})")
    moved = find_el(page, a["id"])
    assert_close(moved["y"] + moved["h"] / 2, b["y"] + b["h"] / 2, 1.0, "centres snapped")


@test
def insert_image_file(page):
    """이미지 도구로 파일을 넣으면 image 요소가 생긴다."""
    from PIL import Image
    path = os.path.join(OUT, "tiny.png")
    Image.new("RGB", (120, 60), (110, 91, 255)).save(path)
    page.set_input_files("#image-input", path)
    page.wait_for_timeout(500)
    els = [e for e in slides(page)[0]["elements"] if e["type"] == "image"]
    assert_eq(len(els), 1, "image element created")
    assert_true(els[0]["src"].startswith("data:image/png"), "data url stored")
    assert_eq(state(page)["selection"], [els[0]["id"]], "image selected")

# ─────────────────────────── runner ───────────────────────────

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default=None)
    args = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)
    httpd = serve()
    failures = 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for fn in TESTS:
            if args.only and args.only not in fn.__name__:
                continue
            page = open_app(browser)
            try:
                fn(page)
                RESULTS.append((fn.__name__, True, ""))
                print(f"  PASS  {fn.__name__} — {fn.__doc__.strip().splitlines()[0]}")
            except Exception as e:
                failures += 1
                RESULTS.append((fn.__name__, False, str(e)))
                print(f"  FAIL  {fn.__name__} — {e}")
                if os.environ.get("VERBOSE"):
                    traceback.print_exc()
            finally:
                page.context.close()
        browser.close()
    httpd.shutdown()

    total = len(RESULTS)
    passed = total - failures
    print(f"\n{passed}/{total} passed" + ("" if not failures else f" · {failures} failed"))
    if failures:
        print("\nFailures:")
        for name, ok, err in RESULTS:
            if not ok:
                print(f"  - {name}: {err}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
