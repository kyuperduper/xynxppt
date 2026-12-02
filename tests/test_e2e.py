"""
figdeck E2E test suite — Playwright (Chromium).

Serves web/ over a local HTTP server, drives the real UI, and checks both the
DOM and the document model exposed as window.FigDeck.

Run:  python3 tests/test_e2e.py [--headed] [--only name]
"""
import argparse
import base64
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
BROWSER = None


def test(fn):
    TESTS.append(fn)
    return fn


class Server(socketserver.ThreadingTCPServer):
    """Windows에서도 앱 셸을 동시에 여러 개 요청할 수 있게 스레드 서버를 쓴다."""
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128


def serve():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Server(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# ─────────────────────────── helpers ───────────────────────────

def open_app(browser, viewport=(1500, 950), init_script=None):
    ctx = browser.new_context(viewport={"width": viewport[0], "height": viewport[1]},
                              accept_downloads=True)
    page = ctx.new_page()
    if init_script:
        page.add_init_script(init_script)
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


def reveal_drive_client(page):
    """Client ID 입력칸은 Drive 모달의 “고급 설정” details 안에 접혀 있다."""
    field = page.locator("#drive-client-id")
    if not field.is_visible():
        page.click("#drive-advanced > summary")
        page.wait_for_timeout(150)
    assert_true(field.is_visible(), "advanced Client ID field revealed")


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
def file_menu_labels_and_shortcuts(page):
    """상단 파일 그룹: 열기·불러오기·저장 라벨 + Ctrl+O / Ctrl+S 단축키."""
    for tid, label in (("btn-open-pptx", "열기"), ("btn-load-json", "불러오기"), ("btn-save-json", "저장")):
        btn = page.locator(f"[data-testid={tid}]")
        assert_eq(btn.count(), 1, tid)
        assert_true(btn.is_visible(), f"{tid} visible")
        assert_eq(btn.locator(".fb-t").inner_text().strip(), label, f"{tid} text label")
    assert_true("Ctrl O" in page.locator("[data-testid=btn-open-pptx] .fb-tip").inner_text(), "Ctrl+O tooltip")
    assert_true("Ctrl S" in page.locator("[data-testid=btn-save-json] .fb-tip").inner_text(), "Ctrl+S tooltip")

    file_box = page.locator(".tb-file").bounding_box()
    tools_box = page.locator(".tb-tools").bounding_box()
    assert_true(file_box["x"] + file_box["width"] <= tools_box["x"] + 1,
                f"file group overlaps the tool palette ({file_box} vs {tools_box})")

    # 열기 옵션 메뉴 — 새로 열기 / 병합 / JSON 불러오기
    page.click("[data-testid=btn-open-menu]")
    page.wait_for_timeout(150)
    assert_true(page.locator("#open-menu").is_visible(), "open menu visible")
    assert_eq(page.locator("#open-menu [data-open-mode]").count(), 2, "replace + merge")
    assert_eq(page.locator("[data-testid=open-json]").count(), 1, "json open item")
    page.keyboard.press("Escape")
    page.wait_for_timeout(150)
    assert_true(page.locator("#open-menu").is_hidden(), "Escape closes the open menu")

    # Ctrl+O → .pptx 선택창 (입력창 포커스 중에는 동작하지 않는다)
    choosers = []
    page.on("filechooser", lambda fc: choosers.append(fc))
    page.press("#doc-title", "Control+o")
    page.wait_for_timeout(300)
    assert_eq(len(choosers), 0, "Ctrl+O must stay quiet while typing in a field")
    page.press("#doc-title", "Tab")
    page.keyboard.press("Control+o")
    page.wait_for_timeout(400)
    assert_eq(len(choosers), 1, "Ctrl+O opens the .pptx file chooser")

    # Ctrl+S → 프로젝트 JSON 다운로드
    with page.expect_download() as dl:
        page.keyboard.press("Control+s")
    path = os.path.join(OUT, "ctrl-s.json")
    dl.value.save_as(path)
    data = json.load(open(path, encoding="utf-8"))
    assert_eq(data["app"], "figdeck", "Ctrl+S saves the project json")
    assert_eq(len(data["slides"]), 3, "slides in the saved json")
    assert_true(page.locator("#toast").is_visible(), "save toast")
    assert_eq(page.errors, [], "console errors")


@test
def file_menu_items_open_correct_inputs(page):
    """열기 옵션 메뉴의 각 항목이 알맞은 파일 입력을 연다."""
    opened = []
    page.on("filechooser", lambda fc: opened.append(fc.element.get_attribute("id") if fc.element else "?"))
    for tid, expected in (("open-replace", "file-open-pptx"),
                          ("open-merge", "file-merge-pptx"),
                          ("open-json", "file-load-json")):
        page.click("[data-testid=btn-open-menu]")
        page.wait_for_timeout(150)
        page.click(f"[data-testid={tid}]")
        page.wait_for_timeout(350)
        assert_eq(opened[-1] if opened else None, expected, f"{tid} input")
        assert_true(page.locator("#open-menu").is_hidden(), f"{tid} closes the menu")
    assert_eq(page.errors, [], "console errors")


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
    """PptxGenJS와 JSZip이 로컬 번들로 로드된다(CDN 미사용)."""
    assert_eq(page.evaluate("typeof window.PptxGenJS"), "function", "PptxGenJS global")
    assert_eq(page.evaluate("typeof window.JSZip"), "function", "JSZip global")
    html = page.content()
    assert_true("cdn" not in html.lower(), "no cdn reference in html")
    assert_true(page.evaluate("!!document.querySelector('script[src=\"vendor/pptxgen.bundle.js\"]')"),
                "vendor bundle tag")
    assert_true(page.evaluate("!!document.querySelector('script[src=\"vendor/jszip.min.js\"]')"),
                "local jszip tag")
    assert_true(page.evaluate("fetch('vendor/jszip.min.js').then(r => r.ok)"), "jszip served locally")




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

# ─────────────────────────── 1차 확장 (표·차트·그룹·노트·PDF·PWA·Drive) ───────────────────────────

def set_input(page, selector, value):
    """set a field's value and fire input+change (color inputs, textareas, selects)."""
    page.evaluate("""([s, v]) => {
        const el = document.querySelector(s);
        if (!el) throw new Error('no element ' + s);
        el.value = v;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }""", [selector, value])


def els_of_type(page, slide_index, kind):
    return [e for e in slides(page)[slide_index]["elements"] if e["type"] == kind]


@test
def polygon_shapes_tools(page):
    """삼각형·다이아몬드·별 도구로 다각형 도형을 만들고 clip-path로 그린다."""
    sid = slides(page)[0]["id"]
    c = canvas_box(page, sid)
    scale = c["width"] / 1280
    for tool, shape in [("tool-triangle", "triangle"), ("tool-diamond", "diamond"), ("tool-star", "star")]:
        page.click(f"[data-testid={tool}]")
        page.wait_for_timeout(60)
        drag(page, c["x"] + 90, c["y"] + 90, c["x"] + 90 + 110 * scale, c["y"] + 90 + 110 * scale)
        el = slides(page)[0]["elements"][-1]
        assert_eq(el["type"], "rect", f"{shape} type")
        assert_eq(el["shape"], shape, f"{shape} shape")
        style = page.get_attribute(f'.el[data-el="{el["id"]}"] .el-face', "style") or ""
        assert_true("clip-path" in style and "polygon" in style, f"{shape} clip-path ({style[:60]})")
    assert_eq(page.errors, [], "no console errors")


@test
def gradient_fill_and_shadow(page):
    """인스펙터로 그라데이션(2색·각도)과 드롭 섀도를 적용한다."""
    el = els_of_type(page, 1, "rect")[0]
    page.click('[data-testid="slide-item-2"]')
    page.wait_for_timeout(250)
    b0 = el_box(page, el["id"])
    page.mouse.click(b0["x"] + 10, b0["y"] + b0["height"] - 10)
    page.wait_for_timeout(200)
    assert_eq(state(page)["selection"], [el["id"]], "card selected")
    page.click("[data-testid=fill-mode-gradient]")
    page.wait_for_timeout(150)
    cur = find_el(page, el["id"])
    assert_eq(cur["fillType"], "gradient", "fill type")
    assert_eq(cur["gradient"]["from"].upper(), "#6E5BFF", "gradient from")
    style = page.get_attribute(f'.el[data-el="{el["id"]}"] .el-face', "style") or ""
    assert_true("linear-gradient" in style, f"gradient css ({style[:80]})")

    set_input(page, "#grad-angle", "45")
    page.wait_for_timeout(150)
    assert_eq(find_el(page, el["id"])["gradient"]["angle"], 45, "gradient angle")
    set_input(page, "#grad-to", "#FF0055")
    page.wait_for_timeout(120)
    assert_eq(find_el(page, el["id"])["gradient"]["to"].upper(), "#FF0055", "gradient to")

    page.click("[data-testid=shadow-on]")
    page.wait_for_timeout(180)
    assert_eq(find_el(page, el["id"])["shadow"]["on"], True, "shadow on")
    style = page.get_attribute(f'.el[data-el="{el["id"]}"] .el-face', "style") or ""
    assert_true("box-shadow" in style, f"shadow css ({style[:80]})")
    set_input(page, "#shadow-blur", "32")
    page.wait_for_timeout(150)
    assert_eq(find_el(page, el["id"])["shadow"]["blur"], 32, "shadow blur")


@test
def group_move_duplicate_ungroup(page):
    """Ctrl+G 그룹, 그룹 이동/복제, Ctrl+Shift+G 그룹 해제."""
    texts = els_of_type(page, 0, "text")[:2]
    click_el(page, texts[0]["id"])
    page.keyboard.down("Shift")
    click_el(page, texts[1]["id"])
    page.keyboard.up("Shift")
    page.wait_for_timeout(120)
    assert_eq(len(state(page)["selection"]), 2, "two selected")
    assert_true(page.locator(".slide-canvas .multibox").count() == 1, "multi box shown")

    page.keyboard.press("Control+g")
    page.wait_for_timeout(250)
    groups = els_of_type(page, 0, "group")
    assert_eq(len(groups), 1, "group created")
    g = groups[0]
    assert_eq(len(g["children"]), 2, "group children")
    assert_eq(state(page)["selection"], [g["id"]], "group selected")
    for child in g["children"]:
        assert_eq([e["id"] for e in slides(page)[0]["elements"]].count(child["id"]), 0,
                  "child removed from slide root")

    # move the whole group — children keep their local offsets
    b = el_box(page, g["id"])
    scale = canvas_box(page, slides(page)[0]["id"])["width"] / 1280
    drag(page, b["x"] + b["width"] / 2, b["y"] + b["height"] / 2,
         b["x"] + b["width"] / 2 + 80, b["y"] + b["height"] / 2 + 40)
    moved = find_el(page, g["id"])
    assert_close(moved["x"], g["x"] + 80 / scale, 8, "group moved x")
    assert_eq(moved["children"][0]["x"], g["children"][0]["x"], "child local x kept")

    # duplicate the group
    n = len(slides(page)[0]["elements"])
    page.keyboard.press("Control+d")
    page.wait_for_timeout(250)
    assert_eq(len(slides(page)[0]["elements"]), n + 1, "group duplicated")
    copy_id = state(page)["selection"][0]
    assert_true(copy_id != g["id"], "copy is a new element")

    # ungroup the copy back into flat children
    page.keyboard.press("Control+Shift+G")
    page.wait_for_timeout(300)
    left = els_of_type(page, 0, "group")
    assert_eq(len(left), 1, "one group ungrouped")
    kids = [e for e in slides(page)[0]["elements"] if e["id"] in state(page)["selection"]]
    assert_eq(len(kids), 2, "two children restored")
    src = [g2 for g2 in slides(page)[0]["elements"] if g2["type"] == "group"][0]
    assert_true(all(0 <= k["x"] <= 1280 for k in kids), "children absolute coords")
    assert_eq(page.errors, [], "no console errors")


@test
def multi_select_resize(page):
    """다중 선택 바운딩 박스로 여러 요소를 한 번에 리사이즈한다."""
    page.click('[data-testid="slide-item-3"]')
    page.wait_for_timeout(300)
    bars = els_of_type(page, 2, "rect")
    a, b = bars[0], bars[1]
    click_el(page, a["id"])
    page.keyboard.down("Shift")
    click_el(page, b["id"])
    page.keyboard.up("Shift")
    page.wait_for_timeout(150)
    assert_eq(len(state(page)["selection"]), 2, "two bars selected")
    box = page.locator(".slide-canvas .multibox").first.bounding_box()
    assert_true(box is not None, "bounding box rendered")
    h = page.locator('.multibox .handle[data-mh="se"]').first.bounding_box()
    drag(page, h["x"] + h["width"] / 2, h["y"] + h["height"] / 2,
         h["x"] + h["width"] / 2 + 60, h["y"] + h["height"] / 2 + 30)
    page.wait_for_timeout(200)
    a2, b2 = find_el(page, a["id"]), find_el(page, b["id"])
    assert_true(a2["w"] > a["w"] and b2["w"] > b["w"], f"widths grew {a['w']}->{a2['w']}, {b['w']}->{b2['w']}")
    assert_true(a2["h"] > a["h"], f"height grew {a['h']}->{a2['h']}")


@test
def table_create_edit_and_style(page):
    """표 도구로 표를 넣고 셀 편집·행/열 추가·머리글·셀 채우기를 적용한다."""
    c = canvas_box(page, slides(page)[0]["id"])
    page.click("[data-testid=tool-table]")
    page.mouse.click(c["x"] + c["width"] * 0.45, c["y"] + c["height"] * 0.45)
    page.wait_for_timeout(300)
    tables = els_of_type(page, 0, "table")
    assert_eq(len(tables), 1, "table created")
    tbl = tables[0]
    assert_eq(tbl["rows"], 3, "default rows")
    assert_eq(tbl["cols"], 3, "default cols")
    assert_eq(tbl["headerRow"], True, "header row on")
    assert_eq(page.locator(f'.el[data-el="{tbl["id"]}"] .tbl-cell').count(), 9, "9 cells rendered")

    cell = page.locator(f'.el[data-el="{tbl["id"]}"] .tbl-cell[data-r="1"][data-c="0"]').first
    cb = cell.bounding_box()
    page.mouse.dblclick(cb["x"] + cb["width"] / 2, cb["y"] + cb["height"] / 2)
    page.wait_for_timeout(250)
    assert_eq(page.locator(".tbl-cell.editing").count(), 1, "cell editing")
    page.keyboard.type("매출")
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, tbl["id"])["cells"][1][0]["text"], "매출", "cell text stored")

    page.click("[data-testid=tbl-row-add]")
    page.wait_for_timeout(200)
    assert_eq(find_el(page, tbl["id"])["rows"], 4, "row added")
    page.click("[data-testid=tbl-col-add]")
    page.wait_for_timeout(200)
    assert_eq(find_el(page, tbl["id"])["cols"], 4, "col added")
    assert_eq(len(find_el(page, tbl["id"])["cells"][0]), 4, "cells matrix grew")

    page.click("[data-testid=tbl-header]")
    page.wait_for_timeout(200)
    assert_eq(find_el(page, tbl["id"])["headerRow"], False, "header toggled off")

    cell = page.locator(f'.el[data-el="{tbl["id"]}"] .tbl-cell[data-r="1"][data-c="0"]').first
    cb = cell.bounding_box()
    page.mouse.click(cb["x"] + cb["width"] / 2, cb["y"] + cb["height"] / 2)
    page.wait_for_timeout(200)
    assert_eq(state(page)["cellSel"], {"r": 1, "c": 0}, "cell selected")
    set_input(page, "#cell-fill", "#ff0055")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, tbl["id"])["cells"][1][0]["fill"].upper(), "#FF0055", "cell fill")
    assert_eq(page.errors, [], "no console errors")


@test
def chart_type_and_data(page):
    """차트 도구 → 타입 전환(막대/꺾은선/원형) + 라벨·값 편집."""
    c = canvas_box(page, slides(page)[0]["id"])
    page.click("[data-testid=tool-chart]")
    page.mouse.click(c["x"] + c["width"] * 0.5, c["y"] + c["height"] * 0.5)
    page.wait_for_timeout(300)
    charts = els_of_type(page, 0, "chart")
    assert_eq(len(charts), 1, "chart created")
    ch = charts[0]
    assert_eq(ch["chartType"], "bar", "default bar")
    svg = page.inner_html(f'.el[data-el="{ch["id"]}"] .chart-wrap')
    assert_true("<rect" in svg and "<text" in svg, "bar preview svg")

    page.click("[data-testid=chart-type-line]")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, ch["id"])["chartType"], "line", "line type")
    svg = page.inner_html(f'.el[data-el="{ch["id"]}"] .chart-wrap')
    assert_true("polyline" in svg, "line preview svg")

    page.click("[data-testid=chart-type-pie]")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, ch["id"])["chartType"], "pie", "pie type")
    svg = page.inner_html(f'.el[data-el="{ch["id"]}"] .chart-wrap')
    assert_true("<path" in svg and "%" in svg, "pie preview svg")

    page.click("[data-testid=chart-type-bar]")
    page.wait_for_timeout(200)
    page.fill("#chart-labels", "A\nB\nC")
    page.press("#chart-labels", "Tab")
    page.wait_for_timeout(250)
    page.fill("#chart-values", "10\n20\n30")
    page.press("#chart-values", "Tab")
    page.wait_for_timeout(250)
    cur = find_el(page, ch["id"])
    assert_eq(cur["labels"], ["A", "B", "C"], "labels edited")
    assert_eq(cur["values"], [10, 20, 30], "values edited")
    svg = page.inner_html(f'.el[data-el="{ch["id"]}"] .chart-wrap')
    assert_true("A" in svg and "30" in svg, "preview follows data")


@test
def speaker_notes_and_transition(page):
    """발표자 노트 입력·저장, 슬라이드 전환, 발표 모드 노트/전환 적용."""
    page.click("[data-testid=btn-notes]")
    page.wait_for_timeout(200)
    assert_true(page.locator("#notes-input").is_visible(), "notes panel open")
    page.fill("#notes-input", "첫 슬라이드에서 이렇게 말합니다")
    page.press("#notes-input", "Tab")
    page.wait_for_timeout(300)
    assert_eq(slides(page)[0]["notes"], "첫 슬라이드에서 이렇게 말합니다", "notes stored")

    c = canvas_box(page, slides(page)[0]["id"])
    page.mouse.click(c["x"] + 8, c["y"] + c["height"] - 8)
    page.wait_for_timeout(200)
    page.select_option("#slide-transition", "fade")
    page.wait_for_timeout(250)
    assert_eq(slides(page)[0]["transition"], "fade", "transition stored")

    page.click("[data-testid=btn-present]")
    page.wait_for_timeout(450)
    assert_eq(page.locator(".present-frame.present-fade").count(), 1, "fade applied in present")
    page.keyboard.press("n")
    page.wait_for_timeout(200)
    assert_true(page.locator("#present-notes").is_visible(), "notes overlay visible")
    assert_true("이렇게 말합니다" in page.text_content("#present-notes-body"), "notes text shown")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert_true(page.locator("#present").is_hidden(), "present closed")


@test
def layout_presets(page):
    """레이아웃 템플릿 6종을 제공하고 표+요약 프리셋이 표를 만든다."""
    page.click("[data-testid=btn-layout]")
    page.wait_for_timeout(200)
    assert_true(page.locator("#layout-menu").is_visible(), "layout menu visible")
    assert_eq(page.locator("#layout-menu .layout-item").count(), 6, "six presets")
    page.click("[data-testid=layout-table-summary]")
    page.wait_for_timeout(400)
    assert_eq(len(slides(page)), 4, "slide added")
    new_slide = [s2 for s2 in slides(page) if s2["name"] == "표 + 요약"][0]
    assert_eq(state(page)["currentSlideId"], new_slide["id"], "new slide is current")
    assert_eq(len([e for e in new_slide["elements"] if e["type"] == "table"]), 1, "table in preset")
    assert_true(len(new_slide["elements"]) >= 4, "preset has content")

    page.click("[data-testid=btn-layout]")
    page.wait_for_timeout(150)
    page.click("[data-testid=layout-title]")
    page.wait_for_timeout(400)
    assert_eq(len(slides(page)), 5, "second slide added")
    titled = [s2 for s2 in slides(page) if s2["name"] == "제목 + 부제"]
    assert_eq(len(titled), 1, "title preset")
    assert_true(len(titled[0]["elements"]) >= 3, "title preset elements")


@test
def png_export_current_slide(page):
    """현재 슬라이드를 2배 해상도 PNG로 내려받는다."""
    from PIL import Image
    with page.expect_download(timeout=60000) as dl:
        page.click("[data-testid=btn-export-menu]")
        page.click("[data-testid=btn-export-png]")
    path = os.path.join(OUT, "e2e-slide.png")
    dl.value.save_as(path)
    assert_true(dl.value.suggested_filename.endswith(".png"), dl.value.suggested_filename)
    im = Image.open(path)
    assert_eq(im.size, (2560, 1440), "2x png size")
    colors = im.convert("RGB").getcolors(maxcolors=200000)
    assert_true(colors is not None and len(colors) > 4, "image has real pixels")


@test
def pdf_export_all_slides(page):
    """모든 슬라이드를 16:9 PDF 페이지로 저장한다."""
    with page.expect_download(timeout=90000) as dl:
        page.click("[data-testid=btn-export-menu]")
        page.click("[data-testid=btn-export-pdf]")
    path = os.path.join(OUT, "e2e-deck.pdf")
    dl.value.save_as(path)
    data = open(path, "rb").read()
    assert_eq(data[:5], b"%PDF-", "pdf header")
    assert_eq(data.count(b"/Type /Page "), 3, "three pages")
    assert_true(b"/MediaBox [0 0 960 540]" in data, "16:9 page box")
    assert_true(b"%%EOF" in data[-32:], "pdf trailer")


@test
def paste_image_from_clipboard(page):
    """클립보드의 PNG를 Ctrl+V(붙여넣기 이벤트)로 슬라이드에 삽입한다."""
    page.evaluate("""async () => {
        const c = document.createElement('canvas');
        c.width = 96; c.height = 48;
        const x = c.getContext('2d');
        x.fillStyle = '#6E5BFF'; x.fillRect(0, 0, 96, 48);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const file = new File([blob], 'clip.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const ev = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', { value: dt });
        document.body.dispatchEvent(ev);
    }""")
    page.wait_for_timeout(700)
    imgs = els_of_type(page, 0, "image")
    assert_eq(len(imgs), 1, "image from clipboard")
    assert_true(imgs[0]["src"].startswith("data:image/png"), imgs[0]["src"][:30])
    assert_eq(state(page)["selection"], [imgs[0]["id"]], "pasted image selected")


@test
def svg_file_insert(page):
    """SVG 파일을 슬라이드에 벡터 이미지로 삽입한다."""
    path = os.path.join(OUT, "mark.svg")
    with open(path, "w", encoding="utf-8") as f:
        f.write('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90">'
                '<rect width="160" height="90" rx="12" fill="#2FBF8F"/>'
                '<circle cx="80" cy="45" r="18" fill="#0E1117"/></svg>')
    page.set_input_files("#svg-input", path)
    page.wait_for_timeout(600)
    imgs = els_of_type(page, 0, "image")
    assert_eq(len(imgs), 1, "svg inserted")
    assert_true(imgs[0]["src"].startswith("data:image/svg"), imgs[0]["src"][:40])
    assert_eq(imgs[0]["name"], "SVG", "named as svg")


@test
def text_spacing_bullets_and_shape_text(page):
    """자간·줄간격·글머리 기호, 그리고 도형 내부 텍스트 편집."""
    el = first_text_el(page)
    click_el(page, el["id"])
    set_input(page, "#insp-letter-spacing", "3")
    page.wait_for_timeout(200)
    assert_eq(find_el(page, el["id"])["letterSpacing"], 3, "letter spacing")
    style = page.get_attribute(f'.el[data-el="{el["id"]}"] .el-text', "style") or ""
    assert_true("letter-spacing" in style, style[:80])

    set_input(page, "#insp-line-height", "1.8")
    page.wait_for_timeout(200)
    assert_close(find_el(page, el["id"])["lineHeight"], 1.8, 0.01, "line height")

    page.click("[data-testid=insp-bullet]")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, el["id"])["bullet"], True, "bullet on")
    assert_true(page.locator(f'.el[data-el="{el["id"]}"] .t-inner.bulleted .t-line').count() >= 1,
                "bullet lines rendered")

    # shape with text: draw a rect, double-click, type inside it
    c = canvas_box(page, slides(page)[0]["id"])
    scale = c["width"] / 1280
    page.click("[data-testid=tool-rect]")
    drag(page, c["x"] + 520, c["y"] + 120, c["x"] + 520 + 200 * scale, c["y"] + 120 + 100 * scale)
    rect = slides(page)[0]["elements"][-1]
    assert_eq(rect["type"], "rect", "rect created")
    b = el_box(page, rect["id"])
    page.mouse.dblclick(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
    page.wait_for_timeout(250)
    assert_eq(page.locator(f'.el.editing[data-el="{rect["id"]}"]').count(), 1, "shape text editing")
    page.keyboard.type("도형 안 텍스트")
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    assert_eq(find_el(page, rect["id"])["text"], "도형 안 텍스트", "shape text stored")


@test
def pwa_manifest_and_service_worker(page):
    """PWA 매니페스트와 서비스 워커가 등록되고 pptxgen 번들이 캐시된다."""
    man = page.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
    assert_true(man["name"].startswith("XynxPPT"), man["name"])
    assert_eq(man["display"], "standalone", "standalone display")
    assert_true(len(man["icons"]) >= 2, "icons declared")
    assert_true(any(i["sizes"] == "512x512" for i in man["icons"]), "512 icon")
    assert_eq(man["start_url"], "./", "start_url is the directory index")
    for sc in man.get("shortcuts") or []:
        assert_true("index.html" not in sc["url"], f"shortcut url {sc['url']}")

    page.wait_for_function("() => navigator.serviceWorker && navigator.serviceWorker.controller !== null || true")
    reg = page.evaluate("""async () => {
        const r = await navigator.serviceWorker.ready;
        return { scope: r.scope, active: !!r.active, script: r.active ? r.active.scriptURL : null };
    }""")
    assert_true(reg["active"], "service worker active")
    assert_true(reg["script"].endswith("/sw.js"), reg["script"])

    page.wait_for_timeout(600)
    urls = page.evaluate("""async () => {
        const out = [];
        for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            (await cache.keys()).forEach((r) => out.push(r.url));
        }
        return out;
    }""")
    assert_true(any("pptxgen.bundle.js" in u for u in urls), "bundle cached")
    assert_true(any("jszip.min.js" in u for u in urls), "jszip cached")
    assert_true(any("importer.js" in u for u in urls), "importer cached")
    assert_true(any(u.endswith("/index.html") or u.endswith("/") for u in urls), "app shell cached")


@test
def indexeddb_migration_from_localstorage(page):
    """localStorage(v1) 문서를 최초 로드 시 IndexedDB로 옮기고 복원한다."""
    legacy = {
        "app": "figdeck", "version": 1, "title": "레거시 덱", "aspect": "16:9",
        "slideW": 1280, "slideH": 720,
        "slides": [
            {"name": "1", "background": "#FFFFFF", "elements": [
                {"type": "text", "id": "legacyEl1", "x": 10, "y": 20, "w": 300, "h": 60,
                 "text": "예전 문서", "fontSize": 30, "color": "#101828"}]},
            {"name": "2", "background": "#EEF1FF", "elements": []},
        ],
    }
    p2 = open_app(BROWSER, init_script="localStorage.setItem('figdeck.doc.v1', %s)" % json.dumps(json.dumps(legacy)))
    try:
        assert_eq(p2.evaluate("FigDeck.getDoc().title"), "레거시 덱", "legacy doc loaded")
        info = p2.evaluate("FigDeck.storeInfo()")
        assert_eq(info["mode"], "idb", "indexeddb mode")
        assert_eq(info["db"], "xynxppt-db", "db name")
        assert_eq(info["migrated"], True, "migration flag")
        assert_eq(p2.evaluate("localStorage.getItem('figdeck.doc.v1')"), None, "legacy key removed")
        p2.reload()
        p2.wait_for_selector("body[data-ready='1']")
        p2.wait_for_timeout(300)
        assert_eq(p2.evaluate("FigDeck.getDoc().title"), "레거시 덱", "restored after reload")
        assert_eq(p2.evaluate("FigDeck.getDoc().slides.length"), 2, "slides restored")
    finally:
        p2.context.close()


@test
def indexeddb_large_document(page):
    """5MB localStorage 한계를 넘는 큰 문서도 IndexedDB에 저장·복원된다."""
    size = 6 * 1024 * 1024
    page.evaluate("""(n) => {
        const big = 'data:image/png;base64,' + 'A'.repeat(n);
        const doc = FigDeck.getDoc();
        doc.title = '큰 문서';
        doc.slides[0].elements.push({ id: 'bigEl', type: 'image', name: 'big', x: 10, y: 10,
            w: 100, h: 100, src: big });
        FigDeck.loadJsonText(JSON.stringify(doc));
    }""", size)
    page.wait_for_timeout(1200)
    info = page.evaluate("FigDeck.storeInfo()")
    assert_true(info["bytes"] > 5 * 1024 * 1024, f"doc bytes {info['bytes']}")
    assert_eq(page.evaluate("localStorage.getItem('fd.doc')"), None, "not stored in localStorage")
    page.reload()
    page.wait_for_selector("body[data-ready='1']")
    page.wait_for_timeout(500)
    got = page.evaluate("FigDeck.element('bigEl')")
    assert_true(got is not None, "big element restored")
    assert_true(len(got["src"]) > 5 * 1024 * 1024, "big data url restored")
    assert_eq(page.evaluate("FigDeck.getDoc().title"), "큰 문서", "title restored")


GIS_STUB = """
window.google = { accounts: { oauth2: { initTokenClient: function (cfg) {
  return { requestAccessToken: function () {
    setTimeout(function () {
      cfg.callback({ access_token: 'ya29.test-token', expires_in: 3600, scope: cfg.scope });
    }, 5);
  } };
} } } };
"""


@test
def google_drive_backup_and_restore(page):
    """GIS 연결 → Drive 폴더 생성 → .json(+.pptx) 백업 → 목록 → 복원 (API는 모킹)."""
    from urllib.parse import urlparse, parse_qs
    store = {"folder": False, "files": [], "uploads": [], "updates": []}
    restored_doc = {
        "app": "figdeck", "version": 2, "title": "복원된 덱", "aspect": "16:9",
        "slideW": 1280, "slideH": 720,
        "slides": [{"name": "복원", "background": "#FFFFFF", "elements": [
            {"type": "text", "x": 40, "y": 40, "w": 300, "h": 60, "text": "복원 완료", "fontSize": 28}]}],
    }

    def handler(route):
        url = route.request.url
        method = route.request.method
        if "accounts.google.com" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=GIS_STUB)
        u = urlparse(url)
        q = parse_qs(u.query)
        if u.path == "/drive/v3/files" and method == "GET":
            query = q.get("q", [""])[0]
            if "mimeType" in query:
                files = [{"id": "folder1", "name": "XynxPPT Backups"}] if store["folder"] else []
            else:
                import re as _re
                m = _re.search(r"name='([^']+)'", query)
                files = [f for f in store["files"] if (m.group(1) in f["name"])] if m else store["files"]
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"files": files}))
        if u.path == "/drive/v3/files" and method == "POST":
            body = json.loads(route.request.post_data or "{}")
            store["folder"] = True
            return route.fulfill(status=200, content_type="application/json",
                                body=json.dumps({"id": "folder1", "name": body.get("name")}))
        if u.path.startswith("/upload/drive/v3/files"):
            upload_type = q.get("uploadType", [""])[0]
            post = route.request.post_data or ""
            if upload_type == "multipart":
                name = ""
                marker = 'Content-Type: application/json; charset=UTF-8\r\n\r\n'
                if marker in post:
                    try:
                        name = json.loads(post.split(marker, 1)[1].split("\r\n--", 1)[0]).get("name", "")
                    except Exception:
                        name = ""
                store["uploads"].append({"name": name, "size": len(post), "has_title": "백업 테스트" in post})
                store["files"].insert(0, {"id": "file%d" % len(store["uploads"]), "name": name,
                                          "modifiedTime": "2026-11-29T12:00:00.000Z",
                                          "mimeType": "application/json"})
                return route.fulfill(status=200, content_type="application/json",
                                    body=json.dumps({"id": "file1", "name": name}))
            store["updates"].append({"size": len(post), "has_title": "백업 테스트" in post})
            return route.fulfill(status=200, content_type="application/json",
                                body=json.dumps({"id": "file1", "name": "x.figdeck.json"}))
        if u.path.startswith("/drive/v3/files/"):
            if "alt=media" in url:
                return route.fulfill(status=200, content_type="application/json", body=json.dumps(restored_doc))
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"id": "file1"}))
        return route.fulfill(status=404, body="{} ")

    page.route("https://accounts.google.com/**", handler)
    page.route("https://www.googleapis.com/**", handler)

    page.click("[data-testid=btn-drive]")
    page.wait_for_timeout(250)
    assert_true(page.locator("#drive-modal").is_visible(), "drive modal")
    reveal_drive_client(page)
    page.fill("#drive-client-id", "1234-test.apps.googleusercontent.com")
    page.click("[data-testid=drive-save-client]")
    page.wait_for_timeout(300)
    page.click("[data-testid=drive-connect]")
    page.wait_for_function("() => FigDeck.gdrive.status().connected", timeout=8000)
    assert_eq(page.evaluate("FigDeck.gdrive.status().clientId"), "1234-test.apps.googleusercontent.com", "client id")

    page.fill("#doc-title", "백업 테스트")
    page.press("#doc-title", "Tab")
    page.wait_for_timeout(250)
    page.click("[data-testid=drive-backup]")
    page.wait_for_function("() => document.querySelectorAll('.drive-row').length > 0", timeout=30000)
    assert_true(any(u["has_title"] for u in store["uploads"] + store["updates"]),
                "json body carried the deck title")
    names = " ".join(u["name"] for u in store["uploads"])
    assert_true("figdeck.json" in names or ".json" in names, names)
    assert_true(any(".pptx" in u["name"] for u in store["uploads"]), "pptx uploaded too")

    page.click("[data-testid=drive-restore]")
    page.wait_for_timeout(900)
    assert_eq(page.evaluate("FigDeck.getDoc().title"), "복원된 덱", "restored from drive")
    assert_eq(page.evaluate("FigDeck.getDoc().slides[0].elements[0].text"), "복원 완료", "restored content")


SLIDES_GIS_VIEW = "https://docs.google.com/presentation/d/present-new/edit"


@test
def google_slides_export_and_import(page):
    """Google Slides 변환 업로드(webViewLink) → 목록 → .pptx export로 새로 열기·병합 (API 모킹)."""
    from urllib.parse import urlparse, parse_qs

    state = {"folders": [], "slides": [], "uploads": [], "exports": []}
    b64 = page.evaluate("""async () => {
        const blob = await FigDeck.buildPptxBlob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }""")
    pptx_bytes = base64.b64decode(b64)
    deck_slides = page.evaluate("FigDeck.getDoc().slides.length")
    deck_title = page.evaluate("FigDeck.getDoc().title")

    def handler(route):
        url = route.request.url
        method = route.request.method
        if "accounts.google.com" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=GIS_STUB)
        u = urlparse(url)
        q = parse_qs(u.query)
        if u.path == "/drive/v3/files" and method == "GET":
            query = q.get("q", [""])[0]
            if "application/vnd.google-apps.presentation" in query:
                return route.fulfill(status=200, content_type="application/json",
                                    body=json.dumps({"files": state["slides"]}))
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"files": []}))
        if u.path == "/drive/v3/files" and method == "POST":
            body = json.loads(route.request.post_data or "{}")
            state["folders"].append(body.get("name"))
            return route.fulfill(status=200, content_type="application/json",
                                body=json.dumps({"id": "sldfolder1", "name": body.get("name")}))
        if u.path.startswith("/upload/drive/v3/files"):
            buf = route.request.post_data_buffer or b""
            post = buf.decode("utf-8", "replace")
            meta = {}
            marker = "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            if marker in post:
                try:
                    meta = json.loads(post.split(marker, 1)[1].split("\r\n--", 1)[0])
                except Exception:
                    meta = {}
            state["uploads"].append({
                "meta": meta,
                "content_type": route.request.headers.get("content-type", ""),
                "media_pptx": "Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation" in post,
                "size": len(buf),
            })
            name = meta.get("name") or ""
            state["slides"].insert(0, {"id": "present-new", "name": name,
                                       "modifiedTime": "2026-11-30T00:00:00.000Z",
                                       "webViewLink": SLIDES_GIS_VIEW})
            return route.fulfill(status=200, content_type="application/json",
                                body=json.dumps({"id": "present-new", "name": name,
                                                 "webViewLink": SLIDES_GIS_VIEW}))
        if u.path.startswith("/drive/v3/files/") and u.path.endswith("/export"):
            state["exports"].append({"id": u.path.split("/")[-2], "mime": q.get("mimeType", [""])[0]})
            return route.fulfill(status=200,
                                content_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
                                body=pptx_bytes)
        return route.fulfill(status=404, body="{} ")

    page.route("https://accounts.google.com/**", handler)
    page.route("https://www.googleapis.com/**", handler)

    page.click("[data-testid=btn-drive]")
    page.wait_for_timeout(250)
    reveal_drive_client(page)
    page.fill("#drive-client-id", "1234-slides.apps.googleusercontent.com")
    page.click("[data-testid=drive-save-client]")
    page.wait_for_timeout(300)
    page.click("[data-testid=drive-connect]")
    page.wait_for_function("() => FigDeck.gdrive.status().connected", timeout=8000)

    note = page.locator("[data-testid=drive-slides-note]").inner_text()
    assert_true("drive.file" in note, note)

    # ① Google Slides로 내보내기 → 변환 업로드 + webViewLink
    page.click("[data-testid=drive-slides-export]")
    page.wait_for_function("() => FigDeck.gdrive.lastExport() !== null", timeout=30000)
    up = state["uploads"][-1]
    assert_eq(up["meta"].get("mimeType"), "application/vnd.google-apps.presentation", "converted mimeType")
    assert_eq(up["meta"].get("parents"), ["sldfolder1"], "uploaded into the slides folder")
    assert_true("XynxPPT Slides" in state["folders"], str(state["folders"]))
    assert_true(up["content_type"].startswith("multipart/related"), up["content_type"])
    assert_true(up["media_pptx"], "media part is pptx")
    assert_true(up["size"] > 20000, f"upload size {up['size']}")
    export_info = page.evaluate("FigDeck.gdrive.lastExport()")
    assert_eq(export_info["webViewLink"], SLIDES_GIS_VIEW, "webViewLink kept")
    link = page.locator("[data-testid=drive-slides-open]")
    assert_true(link.is_visible(), "open-in-Slides link visible")
    assert_eq(link.get_attribute("href"), SLIDES_GIS_VIEW, "link href")
    assert_eq(link.get_attribute("target"), "_blank", "opens in a new tab")
    page.wait_for_function("() => document.querySelectorAll('#drive-slides-list .drive-row').length > 0", timeout=15000)
    row_name = page.locator("#drive-slides-list .drive-row .d-name").first.inner_text()
    assert_eq(row_name, deck_title, "slides list shows the deck title")

    # ② 목록에서 “병합” → 현재 덱 끝에 슬라이드 추가
    before = page.evaluate("FigDeck.getDoc().slides.length")
    page.click("[data-testid=drive-slide-merge]")
    page.wait_for_function(f"() => FigDeck.getDoc().slides.length > {before}", timeout=30000)
    assert_eq(page.evaluate("FigDeck.getDoc().slides.length"), before + deck_slides, "merged slide count")
    assert_eq(state["exports"][-1]["mime"],
              "application/vnd.openxmlformats-officedocument.presentationml.presentation", "export mime")
    assert_eq(state["exports"][-1]["id"], "present-new", "exported the listed presentation")

    # ③ “새로 열기” → 다운로드한 .pptx를 캔버스에 복원
    page.click("[data-testid=drive-slide-open]")
    page.wait_for_function(f"() => FigDeck.getDoc().slides.length === {deck_slides}", timeout=30000)
    assert_eq(page.evaluate("FigDeck.getDoc().title"), deck_title, "replaced with the Google Slides copy")
    assert_true(page.evaluate("document.querySelectorAll('.slide-canvas').length") > 0, "canvas rendered")
    assert_eq(page.errors, [], "console errors")


@test
def google_slides_all_scope_switch(page):
    """“Drive 전체 Slides 보기”를 켜고 연결하면 drive.readonly가 함께 요청되고 안내 문구가 바뀐다."""

    def handler(route):
        from urllib.parse import urlparse, parse_qs
        url = route.request.url
        if "accounts.google.com" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=GIS_STUB)
        u = urlparse(url)
        q = parse_qs(u.query)
        if u.path == "/drive/v3/files" and route.request.method == "GET":
            if "presentation" in q.get("q", [""])[0]:
                return route.fulfill(status=200, content_type="application/json",
                                     body=json.dumps({"files": [{"id": "p9", "name": "회사 템플릿",
                                                                  "webViewLink": SLIDES_GIS_VIEW}]}))
            return route.fulfill(status=200, content_type="application/json", body='{"files": []}')
        return route.fulfill(status=404, body="{}")

    page.route("https://accounts.google.com/**", handler)
    page.route("https://www.googleapis.com/**", handler)
    page.click("[data-testid=btn-drive]")
    page.wait_for_timeout(200)
    reveal_drive_client(page)
    page.fill("#drive-client-id", "1234-all.apps.googleusercontent.com")
    page.click("[data-testid=drive-save-client]")
    page.wait_for_timeout(250)
    page.check("[data-testid=drive-slides-all]")
    page.click("[data-testid=drive-connect]")
    page.wait_for_function("() => FigDeck.gdrive.status().connected", timeout=8000)
    scope = page.evaluate("FigDeck.gdrive.scope()")
    assert_true("drive.readonly" in scope, scope)
    assert_true("drive.file" in scope, scope)
    assert_eq(page.evaluate("FigDeck.gdrive.allSlidesScope()"), True, "all-slides scope flag")
    note = page.locator("[data-testid=drive-slides-note]").inner_text()
    assert_true("drive.readonly" in note, note)
    page.wait_for_function("() => document.querySelectorAll('#drive-slides-list .drive-row').length > 0", timeout=15000)


@test
def powerpoint_local_bridge(page):
    """내보내기 메뉴 → POST /open-pptx(실제 로컬 서버) → 파일 저장, 미연결이면 실행 명령 안내."""
    import socket
    import subprocess
    import time as _time
    import urllib.request
    import zipfile

    def free_port():
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        return port

    port = free_port()
    open_dir = os.path.join(OUT, "open-bridge")
    if os.path.isdir(open_dir):
        for name in os.listdir(open_dir):
            try:
                os.remove(os.path.join(open_dir, name))
            except OSError:
                pass
    env = dict(os.environ, XYNXPPT_NO_LAUNCH="1", XYNX_BRIDGE_TOKEN="e2e-bridge-token")
    proc = subprocess.Popen([sys.executable, os.path.join(ROOT, "local", "server.py"),
                             "--port", str(port), "--root", open_dir, "--open-dir", open_dir],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
    try:
        deadline = _time.time() + 20
        up = False
        while _time.time() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as res:
                    up = res.status == 200
                if up:
                    break
            except Exception:
                _time.sleep(0.2)
        assert_true(up, "local bridge started")

        page.evaluate("p => FigDeck.localBridge.setBase(p)", f"http://127.0.0.1:{port}")
        page.evaluate("t => FigDeck.localBridge.setToken(t)", "e2e-bridge-token")
        info = page.evaluate("FigDeck.localBridge.probe()")
        assert_eq(info.get("open_endpoint"), "/open-pptx", "health wiring")
        assert_eq(page.evaluate("FigDeck.localBridge.status().connected"), True, "bridge connected")

        page.fill("#doc-title", "브리지 테스트")
        page.press("#doc-title", "Tab")
        page.wait_for_timeout(250)
        page.click("[data-testid=btn-export-menu]")
        page.wait_for_timeout(200)
        page.click("[data-testid=btn-export-open-local]")
        page.wait_for_function("() => { const r = FigDeck.localBridge.lastResult(); return r && r.ok; }", timeout=40000)
        res = page.evaluate("FigDeck.localBridge.lastResult()")
        assert_true(res["ok"], str(res))
        assert_eq(res["filename"], "브리지 테스트.pptx", "safe name sent")
        assert_eq(res["dryRun"], True, "headless: no app launch")
        assert_eq((res.get("launch") or {}).get("launched"), False, "not launched")
        saved = res["path"]
        assert_true(os.path.realpath(os.path.dirname(saved)) == os.path.realpath(open_dir), saved)
        assert_true(os.path.isfile(saved), "file saved by the bridge")
        assert_true(os.path.getsize(saved) > 20000, f"saved size {os.path.getsize(saved)}")
        with zipfile.ZipFile(saved) as z:
            names = z.namelist()
        assert_true("ppt/presentation.xml" in names, "saved file is a real .pptx")
        assert_true(page.locator("#toast").is_visible(), "toast shown")

        # 연결되지 않았을 때 → 실행 명령 안내 모달
        page.evaluate("FigDeck.localBridge.setBase('http://127.0.0.1:%d')" % free_port())
        page.click("[data-testid=btn-export-menu]")
        page.wait_for_timeout(200)
        page.click("[data-testid=btn-export-open-local]")
        page.wait_for_function("() => !document.getElementById('local-modal').hidden", timeout=15000)
        cmd = page.locator("[data-testid=local-modal] #local-cmd").inner_text()
        assert_true("python3 local/server.py" in cmd, cmd)
        modal_text = page.locator("[data-testid=local-modal]").inner_text()
        assert_true("4790" in modal_text, "port guidance")
        page.click("#local-close")
        page.wait_for_timeout(200)
        assert_eq(page.evaluate("document.getElementById('local-modal').hidden"), True, "help closes")
        noise = [e for e in page.errors if "ERR_CONNECTION_REFUSED" not in e]
        assert_eq(noise, [], "console errors (aside from the deliberate offline probe)")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()


@test
def pwa_file_handlers_and_launch_queue(page):
    """manifest.file_handlers(.pptx/.figdeck.json) + launchQueue로 OS에서 넘어온 파일 자동 열기."""
    manifest = page.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
    handlers = manifest.get("file_handlers") or []
    assert_eq(len(handlers), 1, "one file handler")
    accept = handlers[0].get("accept") or {}
    pptx_exts = accept.get("application/vnd.openxmlformats-officedocument.presentationml.presentation") or []
    json_exts = accept.get("application/json") or []
    assert_true(".pptx" in pptx_exts, str(accept))
    assert_true(".figdeck.json" in json_exts, str(accept))
    # 루트 서빙(Cloudflare Pages)과 하위 경로 서빙(GitHub Pages /web/) 양쪽에서
    # 리다이렉트 없이 열리도록 디렉터리 인덱스를 쓴다 (./index.html은 Cloudflare가 308 → /)
    assert_eq(handlers[0].get("action"), "./", "handler action")

    page.add_init_script("""
        window.__launchCb = null;
        Object.defineProperty(window, 'launchQueue', {
            value: { setConsumer: function (cb) { window.__launchCb = cb; } },
            configurable: true, writable: true
        });
    """)
    page.reload()
    page.wait_for_selector("body[data-ready='1']")
    assert_eq(page.evaluate("FigDeck.launch.supported()"), True, "launchQueue consumer registered")
    assert_eq(page.evaluate("typeof window.__launchCb"), "function", "consumer captured")

    b64 = base64.b64encode(open(os.path.join(ROOT, "sample-deck.pptx"), "rb").read()).decode()
    page.evaluate("""async (b64) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const f = new File([bytes], '런칭 덱.pptx',
            { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
        const cb = window.__launchCb || FigDeck.launch.deliver;
        cb({ files: [f] });
    }""", b64)
    page.wait_for_function("() => FigDeck.launch.last() !== null", timeout=10000)
    last = page.evaluate("FigDeck.launch.last()")
    assert_eq(last["count"], 1, "one launched file")
    assert_eq(last["names"][0], "런칭 덱.pptx", "launched file name")
    page.wait_for_function("() => FigDeck.getDoc().title === 'Product Deck'", timeout=30000)
    assert_eq(page.evaluate("FigDeck.getDoc().slides.length"), 3, "pptx opened from the OS association")
    assert_true(page.locator(".slide-canvas").count() > 0, "rendered")

    page.evaluate("""() => {
        const doc = FigDeck.getDoc();
        doc.title = '런칭 JSON';
        doc.slides = doc.slides.slice(0, 2);
        const f = new File([JSON.stringify(doc)], '런칭.JSON', { type: 'application/json' });
        const cb = window.__launchCb || FigDeck.launch.deliver;
        cb({ files: [f] });
    }""")
    page.wait_for_function("() => FigDeck.getDoc().title === '런칭 JSON'", timeout=20000)
    assert_eq(page.evaluate("FigDeck.getDoc().slides.length"), 2, "json opened from the OS association")
    assert_eq(page.errors, [], "console errors")


@test
def drive_modal_one_click_layout(page):
    """Drive 모달: 'Google로 로그인'이 전면, Client ID 입력은 고급 설정 details 안에 접혀 있다."""
    page.click("[data-testid=btn-drive]")
    page.wait_for_timeout(250)
    connect = page.locator("[data-testid=drive-connect]")
    assert_true(connect.is_visible(), "connect button visible")
    assert_eq(connect.locator("#drive-connect-label").inner_text().strip(), "Google로 로그인", "login label")
    adv = page.locator("#drive-advanced")
    assert_true(adv.is_visible(), "advanced summary visible")
    assert_eq(adv.get_attribute("open"), None, "advanced section closed by default")
    assert_true(page.locator("#drive-client-id").is_hidden(), "client id input folded away")
    assert_eq(page.evaluate("FigDeck.gdrive.status().defaultClientId"), "", "default client id slot")
    cb, ab = connect.bounding_box(), adv.bounding_box()
    assert_true(cb["y"] < ab["y"], "login sits above the advanced settings")

    # Client ID가 없으면 로그인 대신 고급 설정을 펼쳐 안내한다
    page.click("[data-testid=drive-connect]")
    page.wait_for_timeout(250)
    assert_true(page.locator("#drive-client-id").is_visible(), "missing client id opens the advanced settings")
    assert_true("고급 설정" in page.locator("#toast").inner_text(), page.locator("#toast").inner_text())

    page.fill("#drive-client-id", "4242-ui.apps.googleusercontent.com")
    page.click("[data-testid=drive-save-client]")
    page.wait_for_timeout(250)
    assert_eq(page.evaluate("FigDeck.gdrive.status().clientId"),
              "4242-ui.apps.googleusercontent.com", "client id stored")
    assert_true("저장됨" in page.locator("#drive-status").inner_text(), page.locator("#drive-status").inner_text())
    page.keyboard.press("Escape")
    assert_eq(page.errors, [], "console errors")


@test
def google_drive_client_id_persists(page):
    """OAuth Client ID는 IndexedDB 설정에 남아 새로고침 후에도 유지된다."""
    page.evaluate("FigDeck.gdrive.setClientId('9999-persist.apps.googleusercontent.com')")
    page.wait_for_timeout(400)
    page.reload()
    page.wait_for_selector("body[data-ready='1']")
    page.wait_for_function("() => FigDeck.gdrive.status().clientId.length > 0", timeout=8000)
    assert_eq(page.evaluate("FigDeck.gdrive.status().clientId"),
              "9999-persist.apps.googleusercontent.com", "client id persisted")
    assert_eq(page.evaluate("FigDeck.gdrive.status().connected"), False, "not connected without token")


@test
def group_cross_slide_drag(page):
    """그룹을 그리드 뷰에서 다른 슬라이드로 드래그(이동)한다."""
    s = slides(page)
    texts = els_of_type(page, 0, "text")[:2]
    click_el(page, texts[0]["id"])
    page.keyboard.down("Shift")
    click_el(page, texts[1]["id"])
    page.keyboard.up("Shift")
    page.keyboard.press("Control+g")
    page.wait_for_timeout(250)
    grp = els_of_type(page, 0, "group")[0]

    page.keyboard.press("g")
    page.wait_for_timeout(400)
    src = el_box(page, grp["id"])
    target = canvas_box(page, s[1]["id"])
    drag(page, src["x"] + src["width"] / 2, src["y"] + src["height"] / 2,
         target["x"] + target["width"] * 0.5, target["y"] + target["height"] * 0.55, steps=18)
    page.wait_for_timeout(300)

    assert_eq(page.evaluate(f"FigDeck.slideOf('{grp['id']}')"), s[1]["id"], "group moved to slide 2")
    moved = find_el(page, grp["id"])
    assert_eq(moved["type"], "group", "still a group")
    assert_eq(len(moved["children"]), 2, "children travelled with it")
    assert_true(all(e.get("w", 0) > 0 for e in moved["children"]), "children keep geometry")
    page.keyboard.press("g")
    page.wait_for_timeout(300)


# ─────────────────────────── 2차 확장 (.pptx Import) ───────────────────────────

SAMPLE_PPTX = os.path.join(ROOT, "sample-deck.pptx")


def tiny_png_data_url():
    """A 60×40 solid PNG as a data URL (no Pillow needed)."""
    import struct
    import zlib
    w, h, rgb = 60, 40, (40, 120, 220)
    rows = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = (b"\x89PNG\r\n\x1a\n" +
           chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
           chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))
    return "data:image/png;base64," + base64.b64encode(png).decode()


def rich_doc():
    """A deck that exercises every importer path after a real .pptx export."""
    return {
        "app": "figdeck", "version": 2, "title": "Round Trip", "aspect": "16:9",
        "slideW": 1280, "slideH": 720,
        "slides": [{
            "id": "sl_rt1", "name": "복원 확인", "background": "#101828",
            "notes": "라운드트립 노트입니다.", "transition": "none",
            "elements": [
                {"id": "el_rt_title", "type": "text", "name": "제목", "x": 70, "y": 50, "w": 640, "h": 100,
                 "text": "라운드트립\n두 번째 줄", "fontSize": 40, "fontWeight": 700,
                 "color": "#F5F7FF", "lineHeight": 1.2},
                {"id": "el_rt_grad", "type": "rect", "name": "그라데이션", "x": 70, "y": 180, "w": 300, "h": 160,
                 "fillType": "gradient", "gradient": {"from": "#6E5BFF", "to": "#2FBF8F", "angle": 45},
                 "radius": 18, "stroke": "#F5F7FF", "strokeWidth": 2},
                {"id": "el_rt_ell", "type": "ellipse", "name": "반투명 원", "x": 410, "y": 180, "w": 150, "h": 150,
                 "fill": "#FF8A3D", "opacity": 0.6, "rotation": 12},
                {"id": "el_rt_star", "type": "rect", "shape": "star", "name": "별", "x": 600, "y": 180, "w": 120, "h": 120,
                 "fill": "#F2C025", "radius": 0},
                {"id": "el_rt_line", "type": "line", "name": "화살표", "x": 70, "y": 400, "w": 400, "h": 2,
                 "stroke": "#6E5BFF", "strokeWidth": 4, "arrow": True},
                {"id": "el_rt_img", "type": "image", "name": "사진", "x": 760, "y": 180, "w": 180, "h": 120,
                 "src": tiny_png_data_url()},
                {"id": "el_rt_table", "type": "table", "name": "표", "x": 70, "y": 460, "w": 520, "h": 160,
                 "rows": 2, "cols": 3, "headerRow": True, "headerFill": "#EEF1FF", "fontSize": 18,
                 "cells": [[{"text": "구분"}, {"text": "A"}, {"text": "B"}],
                           [{"text": "값"}, {"text": "1"}, {"text": "2"}]]},
                {"id": "el_rt_chart", "type": "chart", "name": "차트", "x": 660, "y": 430, "w": 540, "h": 260,
                 "chartType": "bar", "labels": ["1월", "2월", "3월"], "values": [10, 20, 30],
                 "chartTitle": "분기 실적", "seriesName": "매출"},
                {"id": "el_rt_group", "type": "group", "name": "그룹", "x": 760, "y": 60, "w": 220, "h": 90,
                 "children": [
                     {"id": "el_rt_g1", "type": "rect", "x": 0, "y": 0, "w": 220, "h": 90, "fill": "#1B2130", "radius": 12},
                     {"id": "el_rt_g2", "type": "text", "x": 16, "y": 26, "w": 190, "h": 40,
                      "text": "그룹 텍스트", "fontSize": 22, "color": "#C9D2E3"}]}
            ]
        }]
    }


@test
def pptx_import_toolbar_open(page):
    """.pptx 열기 버튼으로 기존 발표자료를 불러오면 슬라이드·도형·텍스트·노트가 복원된다."""
    assert_eq(page.locator("[data-testid=btn-open-pptx]").count(), 1, "open .pptx button")
    assert_true(os.path.exists(SAMPLE_PPTX), "sample deck present")
    page.set_input_files("[data-testid=file-open-pptx]", SAMPLE_PPTX)
    page.wait_for_function("() => FigDeck.getDoc().slides[0].notes.length > 0", timeout=30000)
    page.wait_for_timeout(300)

    d = doc(page)
    assert_eq(len(d["slides"]), 3, "slide count")
    assert_eq((d["slideW"], d["slideH"]), (1280, 720), "16:9 size")
    assert_eq(d["aspect"], "16:9", "aspect")
    assert_eq(d["title"], "Product Deck", "title from core props")
    assert_eq(d["slides"][0]["background"], "#0E1117", "slide background")
    assert_true("커버 슬라이드" in d["slides"][0]["notes"], d["slides"][0]["notes"][:40])
    assert_true("가장 높습니다" in d["slides"][2]["notes"], "slide 3 notes")

    texts = " ".join(e.get("text") or "" for s in d["slides"] for e in s["elements"])
    assert_true("슬라이드를" in texts, "headline text")
    assert_true("네이티브 .pptx로 그대로 내보내는" in texts, "subtitle text")

    types = [e["type"] for s in d["slides"] for e in s["elements"]]
    assert_true(types.count("ellipse") >= 2, f"ellipses {types}")
    assert_true("line" in types, "axis line")
    assert_true(all(e["x"] >= 0 and e["y"] >= 0 for s in d["slides"] for e in s["elements"]), "coords positive")
    first_text = d["slides"][0]["elements"][1]
    assert_close(first_text["fontSize"], 17, 1.5, "font size px from pt")
    assert_eq(first_text["color"], "#8F7DFF", "run colour")

    assert_eq(page.locator("#stage .slide-canvas").count(), 1, "canvas rendered")
    assert_true(page.locator("#toast").is_visible(), "toast summary")
    assert_true("sample-deck.pptx" in page.locator("#toast").inner_text(), page.locator("#toast").inner_text())
    assert_eq(page.errors, [], "console errors")


@test
def pptx_import_round_trip(page):
    """XynxPPT가 내보낸 .pptx를 다시 Import해도 모든 요소가 살아 있다."""
    page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(rich_doc()))
    page.wait_for_timeout(300)
    data_url = page.evaluate("""async () => {
        const blob = await FigDeck.buildPptxBlob();
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return btoa(bin);
    }""")
    path = os.path.join(OUT, "roundtrip-source.pptx")
    with open(path, "wb") as f:
        f.write(base64.b64decode(data_url))
    assert_true(os.path.getsize(path) > 10000, "exported blob has content")

    stats = page.evaluate("(b) => FigDeck.importPptxBase64(b, 'roundtrip-source.pptx')", data_url)
    page.wait_for_timeout(300)
    assert_eq(stats["slides"], 1, "one slide back")

    d = doc(page)
    slide = d["slides"][0]
    assert_eq(slide["background"], "#101828", "background kept")
    assert_true("라운드트립 노트" in slide["notes"], slide["notes"])

    by_id = {}
    for el in slide["elements"]:
        by_id.setdefault(el["type"], []).append(el)
    texts = " ".join(el.get("text") or "" for el in slide["elements"])
    assert_true("라운드트립" in texts and "두 번째 줄" in texts, texts[:80])

    grads = [el for el in slide["elements"] if el.get("fillType") == "gradient"]
    assert_eq(len(grads), 1, "gradient element")
    assert_eq(grads[0]["gradient"]["from"], "#6E5BFF", "gradient from")
    assert_eq(grads[0]["gradient"]["to"], "#2FBF8F", "gradient to")
    assert_close(grads[0]["gradient"]["angle"], 45, 1, "gradient angle")
    assert_close(grads[0]["radius"], 18, 1.5, "round rect radius")

    ellipses = by_id.get("ellipse", [])
    assert_eq(len(ellipses), 1, "ellipse kept")
    assert_close(ellipses[0]["opacity"], 0.6, 0.02, "transparency")
    assert_close(ellipses[0]["rotation"], 12, 0.5, "rotation")

    stars = [el for el in slide["elements"] if el.get("shape") == "star"]
    assert_eq(len(stars), 1, "star shape")

    lines = by_id.get("line", [])
    assert_eq(len(lines), 1, "line kept")
    assert_true(lines[0]["arrow"], "arrow head")

    images = by_id.get("image", [])
    assert_eq(len(images), 1, "image kept")
    assert_true(images[0]["src"].startswith("data:image/png;base64,"), images[0]["src"][:32])
    assert_close(images[0]["w"], 180, 2, "image width")

    tables = by_id.get("table", [])
    assert_eq(len(tables), 1, "table kept")
    assert_eq((tables[0]["rows"], tables[0]["cols"]), (2, 3), "table size")
    assert_eq(tables[0]["cells"][0][0]["text"], "구분", "header cell")
    assert_eq(tables[0]["cells"][1][2]["text"], "2", "body cell")
    assert_true(tables[0]["headerRow"], "header row flagged")

    charts = by_id.get("chart", [])
    assert_eq(len(charts), 1, "chart kept")
    assert_eq(charts[0]["chartType"], "bar", "chart type")
    assert_eq(charts[0]["values"], [10, 20, 30], "chart values")
    assert_eq(charts[0]["chartTitle"], "분기 실적", "chart title")

    groups = by_id.get("group", [])
    assert_eq(len(groups), 1, "group kept")
    assert_eq(len(groups[0]["children"]), 2, "group children")
    assert_true(any(c.get("text") == "그룹 텍스트" for c in groups[0]["children"]), "group child text")
    assert_eq(page.errors, [], "console errors")


@test
def pptx_import_external_python_pptx(page):
    """python-pptx로 만든 외부 .pptx도 브라우저에서 바로 불러온다."""
    import make_external_pptx
    path = os.path.join(OUT, "external-deck.pptx")
    make_external_pptx.build(path)
    page.set_input_files("[data-testid=file-open-pptx]", path)
    page.wait_for_function("() => FigDeck.getDoc().aspect === '4:3'", timeout=30000)
    page.wait_for_timeout(300)

    d = doc(page)
    assert_eq(len(d["slides"]), 3, "slide count")
    assert_eq(d["aspect"], "4:3", "4:3 detected")
    assert_eq((d["slideW"], d["slideH"]), (960, 720), "4:3 canvas")
    assert_eq(d["slides"][0]["background"], "#F4F6FB", "slide background")
    assert_true("외부 파일 노트" in d["slides"][1]["notes"], d["slides"][1]["notes"][:40])

    els = [e for s in d["slides"] for e in s["elements"]]
    texts = " ".join(e.get("text") or "" for e in els)
    assert_true("External Deck" in texts, texts[:80])
    assert_true("그라데이션 카드" in texts, "shape text")

    tables = [e for e in els if e["type"] == "table"]
    assert_eq(len(tables), 1, "table restored")
    assert_eq((tables[0]["rows"], tables[0]["cols"]), (3, 4), "table 3x4")
    assert_eq(tables[0]["cells"][0][3]["text"], "3분기", "table header cell")
    assert_true(tables[0]["headerRow"], "header row")

    images = [e for e in els if e["type"] == "image"]
    assert_eq(len(images), 1, "picture restored")
    assert_true(images[0]["src"].startswith("data:image/png;base64,"), "picture bytes")

    groups = [e for e in els if e["type"] == "group"]
    assert_eq(len(groups), 1, "group restored")
    assert_eq(len(groups[0]["children"]), 2, "group children")

    grads = [e for e in els if e.get("fillType") == "gradient"]
    assert_true(grads, "gradient fill")
    rotated = [e for e in els if abs(e.get("rotation") or 0) > 1]
    assert_true(rotated, "rotated shape")
    bullets = [e for e in els if e.get("bullet")]
    assert_true(bullets and "\n" in bullets[0]["text"], "bullet lines")
    assert_eq(page.errors, [], "console errors")


@test
def pptx_import_drag_and_drop(page):
    """창에 .pptx를 떨어뜨려도 같은 가져오기가 동작한다."""
    import make_external_pptx
    path = os.path.join(OUT, "external-deck.pptx")
    make_external_pptx.build(path)
    b64 = base64.b64encode(open(path, "rb").read()).decode()

    page.evaluate("""async (b64) => {
        const bin = atob(b64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const file = new File([u8], 'dropped.pptx',
            {type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
        const dt = new DataTransfer();
        dt.items.add(file);
        window.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true, cancelable: true}));
        window.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
    }""", b64)
    page.wait_for_function("() => FigDeck.getDoc().aspect === '4:3'", timeout=30000)
    d = doc(page)
    assert_eq(len(d["slides"]), 3, "dropped deck slides")
    assert_true(any("External Deck" == (e.get("text") or "") for e in d["slides"][0]["elements"]), "dropped text")
    assert_true(page.locator("#drop-hint").is_hidden(), "drop hint hidden again")


@test
def pptx_import_is_undoable(page):
    """불러오기는 한 단계 되돌리기로 원래 덱을 복구한다."""
    before = doc(page)
    assert_eq(len(before["slides"]), 3, "demo deck first")
    import make_external_pptx
    path = os.path.join(OUT, "external-deck.pptx")
    make_external_pptx.build(path)
    page.set_input_files("[data-testid=file-open-pptx]", path)
    page.wait_for_function("() => FigDeck.getDoc().aspect === '4:3'", timeout=30000)
    page.keyboard.press("Control+z")
    page.wait_for_timeout(400)
    d = doc(page)
    assert_eq(d["aspect"], "16:9", "aspect restored")
    assert_eq(d["title"], before["title"], "title restored")
    assert_eq([s["id"] for s in d["slides"]], [s["id"] for s in before["slides"]], "same slides")


@test
def pptx_import_rejects_wrong_file(page):
    """.pptx/.json이 아닌 파일은 조용히 거절하고 덱을 건드리지 않는다."""
    path = os.path.join(OUT, "not-a-deck.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write("hello")
    before = doc(page)
    page.set_input_files("[data-testid=file-open-pptx]", path)
    page.wait_for_timeout(700)
    d = doc(page)
    assert_eq(len(d["slides"]), len(before["slides"]), "deck untouched")
    assert_true(page.locator("#toast.err").count() == 1, "error toast")
    assert_true("pptx" in page.locator("#toast").inner_text().lower(), page.locator("#toast").inner_text())

    broken = os.path.join(OUT, "broken.pptx")
    with open(broken, "wb") as f:
        f.write(b"this is not a zip archive")
    page.set_input_files("[data-testid=file-open-pptx]", broken)
    page.wait_for_timeout(800)
    d = doc(page)
    assert_eq(len(d["slides"]), len(before["slides"]), "deck untouched after broken file")
    assert_true("열 수 없습니다" in page.locator("#toast").inner_text(), page.locator("#toast").inner_text())


@test
def mcp_deck_opens_in_editor(page):
    """MCP(local/deck.py)가 만든 덱이 웹 에디터에서 그대로 열리고, 그 .pptx도 되돌아온다."""
    sys.path.insert(0, os.path.join(ROOT, "local"))
    import deck as decklib

    deck = decklib.create_doc("MCP Deck", "4:3")
    slide = deck["slides"][0]
    slide["elements"].append(decklib.new_element(
        "text", x=60, y=50, w=560, h=80, text="MCP에서 만든 텍스트", fontSize=36, fontWeight=700))
    slide["elements"].append(decklib.new_element(
        "rect", x=60, y=170, w=220, h=120, fill="#6E5BFF", radius=16))
    slide["elements"].append(decklib.new_element(
        "table", x=60, y=330, rows=2, cols=2,
        cells=[[{"text": "A"}, {"text": "B"}], [{"text": "1"}, {"text": "2"}]]))
    slide["notes"] = "MCP 노트입니다."

    json_path = os.path.join(OUT, "mcp-deck.figdeck.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(deck, f, ensure_ascii=False)
    page.set_input_files("#file-load-json", json_path)
    page.wait_for_function("() => FigDeck.getDoc().title === 'MCP Deck'", timeout=20000)
    d = doc(page)
    assert_eq(d["aspect"], "4:3", "MCP deck aspect")
    assert_eq(len(d["slides"][0]["elements"]), 3, "MCP deck elements")
    assert_true(any(e["type"] == "table" and e["rows"] == 2 for e in d["slides"][0]["elements"]), "table")
    assert_eq(d["slides"][0]["notes"], "MCP 노트입니다.", "notes")

    pptx_path = os.path.join(OUT, "mcp-deck.pptx")
    decklib.export_pptx(decklib.normalize_doc(deck), pptx_path)
    page.set_input_files("[data-testid=file-open-pptx]", pptx_path)
    page.wait_for_function("() => FigDeck.getDoc().slides[0].notes === 'MCP 노트입니다.'", timeout=30000)
    d2 = doc(page)
    assert_eq(d2["aspect"], "4:3", "exported 4:3")
    texts = [e.get("text") for e in d2["slides"][0]["elements"]]
    assert_true("MCP에서 만든 텍스트" in texts, str(texts))
    assert_true(any(e["type"] == "table" and e["cells"][1][1]["text"] == "2"
                    for e in d2["slides"][0]["elements"]), "table cell round trip")


# ─────────────────────────── 3차 확장 (우클릭·프레임·컴포넌트·슬라이드 다중 선택) ───────────────────────────

def right_click(page, x, y):
    page.mouse.click(x, y, button="right")
    page.wait_for_timeout(240)


def ctx_labels(page):
    return page.evaluate("FigDeck.contextMenu.labels()")


def ctx_click(page, item_id):
    page.click(f'#context-menu [data-testid="ctx-{item_id}"]')
    page.wait_for_timeout(280)


def FigDeck_slide(page, el_id):
    return page.evaluate("id => FigDeck.slideOf(id)", el_id)


def select_slide(page, index):
    page.click(f'[data-testid="slide-item-{index}"]')
    page.wait_for_timeout(220)


@test
def context_menu_canvas_options(page):
    """빈 캔버스 우클릭 → 붙여넣기·모두 선택·화면 맞춤·새 슬라이드 메뉴가 뜨고 동작한다."""
    d = doc(page)
    sid = d["slides"][0]["id"]
    c = canvas_box(page, sid)
    right_click(page, c["x"] + 30, c["y"] + c["height"] - 30)
    assert_true(page.evaluate("FigDeck.contextMenu.isOpen()"), "canvas menu open")
    labels = ctx_labels(page)
    for want in ["여기에 붙여넣기", "모두 선택", "화면에 맞춤", "새 슬라이드 추가", "슬라이드 이미지로 복사"]:
        assert_true(want in labels, f"{want} in {labels}")
    assert_true(page.locator("#context-menu .ctx-item .c-ico svg").count() >= 8, "custom svg icons on rows")
    assert_eq(page.locator('#context-menu [data-testid="ctx-select-all"] .kbd').inner_text(), "Ctrl+A", "shortcut badge")
    assert_eq(page.locator("#context-menu .ctx-item .kbd").first.evaluate("n => n.getBoundingClientRect().right"),
              page.locator("#context-menu .ctx-item").first.evaluate("n => n.getBoundingClientRect().right - 8"),
              "badges right aligned")
    assert_eq(len(page.evaluate("document.body.innerText.match(/[\\u{1F300}-\\u{1FAFF}]/gu) || []")), 0, "no OS emoji")

    before = len(slides(page))
    ctx_click(page, "add-slide")
    assert_eq(len(slides(page)), before + 1, "slide added from menu")
    assert_eq(page.evaluate("FigDeck.contextMenu.isOpen()"), False, "menu closed after action")
    assert_eq(page.errors, [], "console errors")


@test
def context_menu_clamps_and_flips_at_viewport_edge(page):
    """뷰포트 가장자리에서 메뉴가 안쪽으로 뒤집히고 잘리지 않는다."""
    page.evaluate("""() => {
        FD.contextMenu.open(window.innerWidth - 4, window.innerHeight - 4,
            [{ id: 'probe', label: '프로브', icon: 'copy' }]);
    }""")
    page.wait_for_timeout(120)
    b = page.evaluate("FigDeck.contextMenu.box()")
    assert_true(b["x"] >= 0 and b["y"] >= 0, f"inside top-left {b}")
    assert_true(b["x"] + b["w"] <= 1500 and b["y"] + b["h"] <= 950, f"clamped inside viewport {b}")
    assert_true(b["x"] < 1500 - 100, "flipped left of the pointer")
    page.evaluate("""() => {
        FD.contextMenu.open(window.innerWidth - 4, 120,
            [{ id: 'probe', label: '프로브', icon: 'copy' }]);
    }""")
    page.wait_for_timeout(120)
    b2 = page.evaluate("FigDeck.contextMenu.box()")
    assert_true(b2["x"] + b2["w"] <= 1500, f"right edge inside {b2}")
    assert_true(b2["x"] < 1500, "flipped to the left of the cursor")
    page.keyboard.press("Escape")
    assert_eq(page.evaluate("FigDeck.contextMenu.isOpen()"), False, "escape closes")


@test
def context_menu_element_items(page):
    """요소 우클릭 → 잘라내기·복사·스타일·정렬·프레임·컴포넌트·잠금 항목과 단축키 배지."""
    el = first_text_el(page)
    b = el_box(page, el["id"])
    right_click(page, b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
    assert_eq(state(page)["selection"], [el["id"]], "right-click selects the element")
    labels = ctx_labels(page)
    for want in ["잘라내기", "복사", "붙여넣기", "스타일 복사", "스타일 붙여넣기", "복제", "삭제",
                 "맨 앞으로", "한 단계 앞으로", "한 단계 뒤로", "맨 뒤로",
                 "프레임으로 감싸기", "컴포넌트로 등록", "잠금", "숨기기"]:
        assert_true(want in labels, f"{want} in {labels}")
    assert_eq(page.locator('#context-menu [data-testid="ctx-copy"] .kbd').inner_text(), "Ctrl+C", "copy badge")
    assert_eq(page.locator('#context-menu [data-testid="ctx-frame"] .kbd').inner_text(), "Ctrl+Alt+G", "frame badge")
    assert_eq(page.locator('#context-menu [data-testid="ctx-component"] .kbd').inner_text(), "Ctrl+Alt+K", "component badge")
    assert_eq(page.locator('#context-menu [data-testid="ctx-front"] .kbd').inner_text(), "]", "front badge")

    n = len(slides(page)[0]["elements"])
    ctx_click(page, "duplicate")
    assert_eq(len(slides(page)[0]["elements"]), n + 1, "duplicate from menu")
    assert_eq(page.evaluate("FigDeck.contextMenu.isOpen()"), False, "menu closed")


@test
def context_menu_layer_and_slide(page):
    """레이어 행 우클릭 잠금, 슬라이드 썸네일 우클릭 복제."""
    el = first_text_el(page)
    row = page.locator(f'.layer-row[data-el="{el["id"]}"]').first.bounding_box()
    right_click(page, row["x"] + 60, row["y"] + row["height"] / 2)
    labels = ctx_labels(page)
    assert_true("잠금" in labels and "숨기기" in labels, str(labels))
    ctx_click(page, "lock")
    assert_eq(find_el(page, el["id"])["locked"], True, "locked from layer menu")
    row = page.locator(f'.layer-row[data-el="{el["id"]}"]').first.bounding_box()
    right_click(page, row["x"] + 60, row["y"] + row["height"] / 2)
    assert_true("잠금 해제" in ctx_labels(page), "unlock label offered")
    ctx_click(page, "lock")
    assert_eq(find_el(page, el["id"])["locked"], False, "unlocked again")

    n = len(slides(page))
    item = page.locator('[data-testid="slide-item-2"]').bounding_box()
    right_click(page, item["x"] + 20, item["y"] + 20)
    labels = ctx_labels(page)
    for want in ["슬라이드 복제", "슬라이드 삭제", "위로 이동", "아래로 이동", "이미지로 복사 (PNG)"]:
        assert_true(want in labels, f"{want} in {labels}")
    ctx_click(page, "dup")
    assert_eq(len(slides(page)), n + 1, "slide duplicated from thumbnail menu")
    assert_eq(page.errors, [], "console errors")


@test
def context_menu_multi_align_submenu(page):
    """다중 선택 우클릭 → 정렬 서브메뉴 → 왼쪽 정렬."""
    select_slide(page, 3)
    els = slides(page)[2]["elements"]
    p = [e for e in els if e["type"] == "rect"][:2]
    page.evaluate("ids => FigDeck.select(ids)", [e["id"] for e in p])
    page.wait_for_timeout(150)
    b = el_box(page, p[0]["id"])
    right_click(page, b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
    labels = ctx_labels(page)
    assert_true("그룹화" in labels, "group offered for multi selection")
    assert_eq(page.locator('#context-menu [data-testid="ctx-align"]').count(), 1, "align submenu entry")
    page.hover('#context-menu [data-testid="ctx-align"]')
    page.wait_for_timeout(220)
    assert_true(page.locator('[data-testid="context-submenu"]').count() == 1, "submenu opened")
    page.click('[data-testid="context-submenu"] [data-testid="ctx-align-left"]')
    page.wait_for_timeout(300)
    a1, a2 = find_el(page, p[0]["id"]), find_el(page, p[1]["id"])
    assert_close(a1["x"], a2["x"], 0.5, "both aligned to the same left edge")
    assert_eq(page.errors, [], "console errors")


@test
def cut_select_all_style_and_arrange(page):
    """Ctrl+X/V 잘라내기·붙여넣기, Ctrl+A 모두 선택, 스타일 복붙, ] [ 순서 변경."""
    el = first_text_el(page)
    click_el(page, el["id"])
    n = len(slides(page)[0]["elements"])
    page.keyboard.press("Control+x")
    page.wait_for_timeout(250)
    assert_eq(len(slides(page)[0]["elements"]), n - 1, "cut removed it")
    page.keyboard.press("Control+v")
    page.wait_for_timeout(300)
    assert_eq(len(slides(page)[0]["elements"]), n, "paste restored it")

    page.keyboard.press("Control+a")
    page.wait_for_timeout(200)
    vis = [e["id"] for e in slides(page)[0]["elements"] if e.get("visible") is not False]
    assert_eq(sorted(state(page)["selection"]), sorted(vis), "select all elements")

    texts = [e for e in slides(page)[0]["elements"] if e["type"] == "text"]
    a, b = texts[0], texts[1]
    page.evaluate("id => FD.model.tx(() => { FD.model.locate(id).el.fill = '#FF0055'; })", a["id"])
    page.evaluate("id => FigDeck.select([id])", a["id"])
    page.keyboard.press("Control+Alt+c")
    page.wait_for_timeout(150)
    page.evaluate("id => FigDeck.select([id])", b["id"])
    page.keyboard.press("Control+Alt+v")
    page.wait_for_timeout(300)
    assert_eq(find_el(page, b["id"])["fill"].upper(), "#FF0055", "style pasted")

    page.evaluate("id => FigDeck.select([id])", a["id"])
    page.keyboard.press("]")
    page.wait_for_timeout(200)
    assert_eq(slides(page)[0]["elements"][-1]["id"], a["id"], "brought to front")
    page.keyboard.press("[")
    page.wait_for_timeout(200)
    assert_eq(slides(page)[0]["elements"][0]["id"], a["id"], "sent to back")
    assert_eq(page.errors, [], "console errors")


@test
def frame_wrap_tool_move_and_layer_tree(page):
    """Ctrl+Alt+G 프레임으로 감싸기, 프레임 이동 시 자식 동반, 레이어 계층, F 도구."""
    select_slide(page, 2)
    els = slides(page)[1]["elements"]
    two = [els[0]["id"], els[1]["id"]]
    page.evaluate("ids => FigDeck.select(ids)", two)
    page.keyboard.press("Control+Alt+g")
    page.wait_for_timeout(400)
    fid = state(page)["selection"][0]
    frame = find_el(page, fid)
    assert_eq(frame["type"], "frame", "frame created")
    assert_eq(len(frame["children"]), 2, "frame holds both elements")
    assert_eq(frame["w"], max(e["w"] for e in els[:2]), "frame wraps the selection width")
    assert_eq(page.locator(f'.el[data-el="{fid}"] .frame-clip > .el').count(), 2, "frame renders children")
    assert_true(page.locator(f'.el[data-el="{fid}"] .frame-label').count() == 1, "frame label shown")

    caret = f'.layer-row[data-el="{fid}"] .caret-btn'
    page.click(caret)
    page.wait_for_timeout(250)
    kids = page.locator(f'.layer-row[data-el="{fid}"] + .layer-row').count()
    assert_true(kids >= 1, "children rows under the frame")
    assert_true(page.locator('.layer-row.depth-1').count() >= 2, "nested layer indentation")

    f0 = find_el(page, fid)
    child_x = f0["children"][0]["x"]
    fb = el_box(page, fid)
    c = canvas_box(page, f0 and slides(page)[1]["id"])
    scale = c["width"] / 1280
    drag(page, fb["x"] + fb["width"] / 2, fb["y"] + 6, fb["x"] + fb["width"] / 2 + 120,
         fb["y"] + 6 + 60, steps=12)
    page.wait_for_timeout(250)
    f1 = find_el(page, fid)
    assert_close(f1["x"], f0["x"] + 120 / scale, 6, "frame moved")
    assert_eq(f1["children"][0]["x"], child_x, "child keeps local coords (moves with frame)")
    moved = el_box(page, fid)
    assert_close(moved["x"] - fb["x"], 120, 3, "rendered frame followed the pointer")

    page.keyboard.press("f")
    page.wait_for_timeout(100)
    assert_eq(state(page)["tool"], "frame", "frame tool selected by F")
    c = canvas_box(page, slides(page)[1]["id"])
    drag(page, c["x"] + 40, c["y"] + 40, c["x"] + 40 + 200 * scale, c["y"] + 40 + 140 * scale)
    page.wait_for_timeout(250)
    last = slides(page)[1]["elements"][-1]
    assert_eq(last["type"], "frame", "frame drawn with the tool")
    assert_close(last["w"], 200, 10, "drawn frame width")
    assert_eq(state(page)["tool"], "select", "tool back to select")
    assert_eq(page.errors, [], "console errors")


@test
def frame_and_instance_pptx_export(page):
    """프레임 배경 + 자식 객체, 인스턴스 내용이 .pptx에 네이티브 객체로 절대 좌표로 나간다."""
    import zipfile
    import xml.etree.ElementTree as ET

    select_slide(page, 2)
    els = slides(page)[1]["elements"]
    page.evaluate("ids => FigDeck.select(ids)", [els[0]["id"], els[1]["id"]])
    page.keyboard.press("Control+Alt+g")
    page.wait_for_timeout(350)
    fid = state(page)["selection"][0]
    frame = find_el(page, fid)
    page.keyboard.press("Control+Alt+k")
    page.wait_for_timeout(350)
    comps = page.evaluate("FigDeck.components.list()")
    assert_eq(len(comps), 1, "component registered")
    inst_id = page.evaluate("id => FigDeck.components.addInstance(id)", comps[0]["id"])
    page.wait_for_timeout(350)
    inst = find_el(page, inst_id)
    assert_eq(inst["type"], "instance", "instance placed")

    path = os.path.join(OUT, "frame-instance.pptx")
    with page.expect_download(timeout=60000) as dl:
        page.click("[data-testid=btn-export]")
    dl.value.save_as(path)

    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main",
          "p": "http://schemas.openxmlformats.org/presentationml/2006/main"}
    xml = zipfile.ZipFile(path).read("ppt/slides/slide2.xml")
    root = ET.fromstring(xml)
    boxes = {}
    for sp in root.iter("{%s}sp" % ns["p"]):
        name = sp.find(".//p:cNvPr", ns).get("name")
        off = sp.find(".//a:off", ns)
        ext = sp.find(".//a:ext", ns)
        boxes[name] = (int(off.get("x")) / 9525, int(off.get("y")) / 9525,
                       int(ext.get("cx")) / 9525, int(ext.get("cy")) / 9525)

    assert_true(f"fd-{fid}-frame" in boxes, f"frame background shape ({sorted(boxes)[:4]})")
    fb = boxes[f"fd-{fid}-frame"]
    assert_close(fb[0], frame["x"], 1.2, "frame x")
    assert_close(fb[1], frame["y"], 1.2, "frame y")
    child = frame["children"][0]
    cname = f"fd-{child['id']}"
    assert_true(cname in boxes, "frame child exported")
    assert_close(boxes[cname][0], frame["x"] + child["x"], 1.2, "child absolute x inside frame")

    assert_true(f"fd-{inst_id}-self" in boxes, "instance background shape")
    ick = inst["children"][0]
    assert_true(f"fd-{ick['id']}" in boxes, "instance child exported")
    assert_close(boxes[f"fd-{ick['id']}"][0], inst["x"] + ick["x"], 1.2, "instance child absolute x")
    assert_eq(page.errors, [], "console errors")


@test
def component_register_instance_sync_detach(page):
    """컴포넌트 등록 → 패널에서 인스턴스 배치 → 마스터 수정 시 실시간 동기화 → 분리."""
    master = first_text_el(page)
    click_el(page, master["id"])
    page.keyboard.press("Control+Alt+k")
    page.wait_for_timeout(400)
    comps = page.evaluate("FigDeck.components.list()")
    assert_eq(len(comps), 1, "one component")
    assert_eq(page.evaluate("id => FigDeck.element(id).isMaster", master["id"]), True, "master flag")
    assert_eq(page.locator(".component-row").count(), 1, "component panel row")
    assert_eq(page.text_content("#component-count"), "1", "component count pill")

    page.click('[data-testid="component-add-1"]')
    page.wait_for_timeout(400)
    inst_id = state(page)["selection"][0]
    inst = find_el(page, inst_id)
    assert_eq(inst["type"], "instance", "instance element")
    assert_eq(inst["children"][0]["text"], master["text"], "instance copies master content")
    assert_eq(page.locator('[data-testid="component-row-1"] .c-meta').inner_text(), "1개", "usage count")

    page.evaluate("id => FigDeck.select([id])", master["id"])
    page.wait_for_timeout(150)
    page.fill("#insp-text", "동기화 확인")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_timeout(450)
    synced = find_el(page, inst_id)
    assert_eq(synced["children"][0]["text"], "동기화 확인", "instance followed master edit")
    assert_true("동기화 확인" in page.inner_text(f'.el[data-el="{inst_id}"]'), "instance rendered the new text")

    # a second instance on another slide must follow the same master
    page.click('[data-testid="slide-item-2"]')
    page.wait_for_timeout(300)
    page.click('[data-testid="component-add-1"]')
    page.wait_for_timeout(400)
    inst_b = state(page)["selection"][0]
    assert_true(inst_b != inst_id, "second instance created")
    assert_eq(FigDeck_slide(page, inst_b), slides(page)[1]["id"], "second instance lives on slide 2")
    page.click('[data-testid="slide-item-1"]')
    page.wait_for_timeout(300)
    page.evaluate("id => FigDeck.select([id])", master["id"])
    page.wait_for_timeout(150)
    page.fill("#insp-text", "다른 슬라이드도")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_timeout(450)
    assert_eq(find_el(page, inst_id)["children"][0]["text"], "다른 슬라이드도", "slide 1 instance synced")
    assert_eq(find_el(page, inst_b)["children"][0]["text"], "다른 슬라이드도", "slide 2 instance synced")

    page.evaluate("id => FigDeck.select([id])", inst_id)
    page.wait_for_timeout(150)
    page.keyboard.press("Control+Alt+v")   # style paste must not touch the instance content
    page.wait_for_timeout(150)
    det = page.evaluate("() => FigDeck.components.detach()")
    page.wait_for_timeout(350)
    assert_true(det is not None, "detached element returned")
    assert_eq(page.evaluate("id => FigDeck.element(id).componentId || null", det), None, "no component link")
    page.evaluate("id => FigDeck.select([id])", master["id"])
    page.fill("#insp-text", "분리 후")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_timeout(400)
    assert_eq(find_el(page, det)["type"], "text", "detached single-element component is a plain object")
    assert_eq(find_el(page, det)["text"], "다른 슬라이드도", "detached copy stops syncing")

    # persistence: the component and its links survive a JSON round trip
    comp_id = page.evaluate("FigDeck.components.list()[0].id")
    inst2 = page.evaluate("id => FigDeck.components.addInstance(id)", comp_id)
    page.wait_for_timeout(300)
    data = page.evaluate("FigDeck.getDoc()")
    page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(data))
    page.wait_for_timeout(400)
    comps2 = page.evaluate("FigDeck.components.list()")
    assert_eq(len(comps2), 1, "component restored")
    assert_eq(find_el(page, inst2)["componentId"], comps2[0]["id"], "instance link restored")
    page.evaluate("id => FigDeck.select([id])", master["id"])
    page.fill("#insp-text", "복원 후")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_timeout(400)
    assert_eq(find_el(page, inst2)["children"][0]["text"], "복원 후", "sync works after reload")
    assert_eq(page.errors, [], "console errors")


@test
def slide_multi_select_range_and_toggle(page):
    """슬라이드 목록 Shift+클릭 범위 선택 · Ctrl+클릭 개별 토글 (그리드 뷰 포함)."""
    select_slide(page, 1)
    page.click('[data-testid="slide-item-3"]', modifiers=["Shift"])
    page.wait_for_timeout(300)
    sel = state(page)["slideSelection"]
    assert_eq(len(sel), 3, f"range of three slides {sel}")
    assert_eq(page.locator(".slide-item.selected").count(), 3, "three thumbnails highlighted")

    page.click('[data-testid="slide-item-2"]', modifiers=["Control"])
    page.wait_for_timeout(280)
    sel = state(page)["slideSelection"]
    assert_eq(len(sel), 2, "ctrl-click removed one slide")
    assert_true(slides(page)[1]["id"] not in sel, "middle slide deselected")
    page.click('[data-testid="slide-item-2"]', modifiers=["Control"])
    page.wait_for_timeout(280)
    assert_eq(len(state(page)["slideSelection"]), 3, "ctrl-click added it back")

    page.keyboard.press("g")
    page.wait_for_timeout(450)
    page.locator(".slide-cell .cell-label").nth(0).click()
    page.wait_for_timeout(350)
    assert_eq(len(state(page)["slideSelection"]), 1, "grid plain click selects one slide")
    page.locator(".slide-cell .cell-label").nth(2).click(modifiers=["Control"])
    page.wait_for_timeout(350)
    assert_eq(len(state(page)["slideSelection"]), 2, "grid ctrl-click adds a slide")
    assert_eq(page.locator(".slide-cell.selected").count(), 2, "grid cells highlighted")
    page.locator(".slide-cell .cell-label").nth(1).click(modifiers=["Shift"])
    page.wait_for_timeout(350)
    assert_eq(len(state(page)["slideSelection"]), 2, "grid shift-click selects the range")
    page.keyboard.press("g")
    page.wait_for_timeout(300)
    assert_eq(page.errors, [], "console errors")


@test
def slide_multi_copy_paste_across_windows(page):
    """선택한 슬라이드 여러 장을 시스템 클립보드(JSON)로 복사해 다른 창에서 붙여넣는다."""
    ctx = page.context
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    select_slide(page, 1)
    page.click('[data-testid="slide-item-2"]', modifiers=["Shift"])
    page.wait_for_timeout(300)
    copied = state(page)["slideSelection"]
    assert_eq(len(copied), 2, "two slides selected")
    before = doc(page)
    page.keyboard.press("Control+c")
    page.wait_for_timeout(400)
    clip = page.evaluate("navigator.clipboard.readText()")
    assert_true(clip.startswith("XYNXPPT-SLIDES:1"), "json marker on the system clipboard")
    payload = json.loads(clip.split("\n", 1)[1])
    assert_eq(len(payload["slides"]), 2, "payload carries both slides")
    assert_eq(page.evaluate("FigDeck.clipboard().buffer"), True, "localStorage buffer written")
    assert_eq(page.evaluate("localStorage.getItem('%s').length" % "xynxppt-slide-clipboard") > 100, True,
              "shared buffer present")

    other = ctx.new_page()
    other.goto(page.url)
    other.wait_for_selector("body[data-ready='1']")
    other.wait_for_timeout(300)
    assert_eq(other.evaluate("FigDeck.getDoc().slides.length"), 3, "second window starts with 3 slides")
    other.click('[data-testid="slide-item-1"]')
    other.wait_for_timeout(150)
    other.keyboard.press("Control+v")
    other.wait_for_timeout(900)
    d2 = other.evaluate("FigDeck.getDoc()")
    assert_eq(len(d2["slides"]), 5, "both slides pasted in the other window")
    names = [s["name"] for s in d2["slides"]]
    expected = [s["name"] for s in before["slides"]]
    assert_eq(names[1:3], expected[0:2], f"pasted right after slide 1 {names}")
    pasted_ids = [e["id"] for s in d2["slides"][1:3] for e in s["elements"]]
    original_ids = [e["id"] for s in before["slides"][0:2] for e in s["elements"]]
    assert_true(not set(pasted_ids) & set(original_ids), "pasted slides got fresh element ids")
    assert_eq(len(other.evaluate("FigDeck.getState()")["slideSelection"]), 2, "pasted slides selected")
    other.close()
    assert_eq(page.errors, [], "console errors")


@test
def slide_multi_duplicate_and_delete(page):
    """Ctrl+D 여러 장 복제, Delete 여러 장 삭제."""
    select_slide(page, 1)
    page.click('[data-testid="slide-item-3"]', modifiers=["Shift"])
    page.wait_for_timeout(300)
    n = len(slides(page))
    page.keyboard.press("Control+d")
    page.wait_for_timeout(600)
    assert_eq(len(slides(page)), n + 3, "three slides duplicated")
    assert_eq(len(state(page)["slideSelection"]), 3, "duplicates selected")
    assert_eq(sum(1 for s in slides(page) if s["name"].endswith("복사")), 3, "copy names")
    page.keyboard.press("Delete")
    page.wait_for_timeout(600)
    assert_eq(len(slides(page)), n, "three slides deleted")
    assert_eq(page.errors, [], "console errors")


@test
def slide_image_copy_to_clipboard(page):
    """Ctrl+Shift+C / 메뉴 → 고해상도 PNG(3200×1800)가 시스템 클립보드에 들어간다."""
    ctx = page.context
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    page2 = ctx.new_page()
    page2.goto(page.url)
    page2.wait_for_selector("body[data-ready='1']")
    page2.wait_for_timeout(300)

    def read_clipboard_image():
        return page2.evaluate("""async () => {
            if (!navigator.clipboard || !navigator.clipboard.read) return null;
            const items = await navigator.clipboard.read();
            for (const item of items) {
                if (item.types.indexOf('image/png') < 0) continue;
                const blob = await item.getType('image/png');
                const buf = new Uint8Array(await blob.arrayBuffer());
                const bmp = await createImageBitmap(blob);
                return { type: 'image/png', size: blob.size, width: bmp.width, height: bmp.height,
                         magic: String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) };
            }
            return null;
        }""")

    meta = page2.evaluate("() => FigDeck.copySlideImage()")
    page2.wait_for_timeout(400)
    assert_eq(meta["width"], 3200, "high-res width")
    assert_eq(meta["height"], 1800, "high-res height")
    assert_true(meta["bytes"] > 20000, f"png has content ({meta['bytes']} bytes)")
    clip = read_clipboard_image()
    if clip is not None:
        assert_eq(meta["via"], "clipboard", "written to the system clipboard")
        assert_eq(clip["type"], "image/png", "png clipboard item")
        assert_eq(clip["magic"], "\x89PNG", "real PNG bytes")
        assert_eq((clip["width"], clip["height"]), (3200, 1800), "clipboard image is high resolution")
    else:                                   # clipboard read unavailable → the PNG download fallback fired
        assert_true(meta["via"] in ("clipboard", "download"), meta["via"])

    page2.click('[data-testid="slide-item-2"]')
    page2.wait_for_timeout(200)
    page2.keyboard.press("Control+Shift+c")
    page2.wait_for_timeout(1200)
    last = page2.evaluate("FigDeck.lastSlideImage()")
    assert_true(last is not None, "Ctrl+Shift+C copied the current slide too")
    assert_eq(last["slideId"], slides(page2)[1]["id"], "second slide copied")
    assert_eq(last["width"], 3200, "still high resolution")
    page2.close()
    assert_eq(page.errors, [], "console errors")


@test
def pptx_merge_adds_slides_to_current_deck(page):
    """'현재 덱에 슬라이드 추가' 모드로 다른 .pptx의 장을 현재 덱 끝에 병합한다."""
    import make_external_pptx
    path = os.path.join(OUT, "external-deck.pptx")
    make_external_pptx.build(path)
    before = doc(page)
    assert_eq(len(before["slides"]), 3, "demo deck first")

    # reference: the same file opened in replace mode (4:3 → 960px)
    ref = page.context.new_page()
    ref.goto(page.url)
    ref.wait_for_selector("body[data-ready='1']")
    ref.wait_for_timeout(250)
    ref.set_input_files("[data-testid=file-open-pptx]", path)
    ref.wait_for_function("() => FigDeck.getDoc().aspect === '4:3'", timeout=30000)
    ref_doc = ref.evaluate("FigDeck.getDoc()")
    ref.close()
    assert_eq(ref_doc["slideW"], 960, "reference deck is 4:3")

    page.click("[data-testid=btn-open-menu]")
    page.wait_for_timeout(200)
    assert_true(page.locator("#open-menu").is_visible(), "open mode menu visible")
    assert_eq(page.locator("#open-menu [data-open-mode]").count(), 2, "replace + merge choices")

    page.set_input_files("[data-testid=file-merge-pptx]", path)
    page.wait_for_timeout(1800)
    d = doc(page)
    assert_eq(len(d["slides"]), 6, "3 slides merged into the deck")
    assert_eq(d["slideW"], 1280, "current deck size kept")
    assert_eq(d["aspect"], "16:9", "current deck aspect kept")
    assert_eq([s["name"] for s in d["slides"][0:3]], [s["name"] for s in before["slides"]], "originals intact")
    merged = d["slides"][3:6]
    assert_eq([s["name"] for s in merged], [s["name"] for s in ref_doc["slides"]], "merged at the end")
    ratio = 1280 / 960
    a, b = merged[0]["elements"], ref_doc["slides"][0]["elements"]
    assert_eq([e["type"] for e in a], [e["type"] for e in b], "same element types")
    for src, got in zip(b, a):
        assert_close(got["x"], src["x"] * ratio, 1.2, "merged x scaled")
        assert_close(got["w"], src["w"] * ratio, 1.2, "merged width scaled")
    assert_true(any("External" in (e.get("text") or "") for e in a), "merged text kept")
    assert_true(any(s.get("notes") for s in merged), "merged notes kept")
    assert_true("추가" in page.locator("#toast").inner_text(), page.locator("#toast").inner_text())
    assert_eq(page.errors, [], "console errors")


# ─────────────────── P1·P2 저장 안정화 회귀 테스트 ───────────────────

@test
def read_error_never_overwrites_document(page):
    """IndexedDB 읽기 오류는 '문서 없음'이 아니다 — 데모 덱으로 원본을 덮어쓰지 않는다."""
    page.evaluate("async () => { FD.model.doc.title = 'Original deck'; await FD.store.saveDoc(FD.model.doc); }")
    page.wait_for_timeout(200)
    ctx = page.context

    broken = ctx.new_page()          # 같은 컨텍스트 = 같은 IndexedDB
    broken.add_init_script("""{ const old = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
          if (key === 'doc') throw new Error('temporary read failure');
          return old.call(this, key);
        }; }""")
    broken.goto(page.url)
    broken.wait_for_selector("body[data-ready='1']")
    broken.wait_for_timeout(400)
    status = broken.evaluate("FigDeck.saveStatus()")
    assert_eq(status["loadState"], "error", "read failure is reported as an error")
    assert_true(status["state"] in ("read-error",), f"save locked: {status['state']}")
    assert_true(broken.locator("#read-error-modal").is_visible(), "recovery dialog shown")
    assert_eq(broken.get_attribute("#saved-badge", "data-state"), "read-error", "badge shows read error")
    # 편집해도 저장 슬롯을 건드리지 않는다
    broken.evaluate("async () => { FD.model.doc.title = 'should not be saved'; await FD.model.saveNow(); }")
    broken.wait_for_timeout(300)
    assert_eq(broken.evaluate("FigDeck.saveStatus()")["state"], "read-error", "still locked")
    broken.close()

    again = ctx.new_page()
    again.goto(page.url)
    again.wait_for_selector("body[data-ready='1']")
    again.wait_for_timeout(400)
    assert_eq(again.evaluate("FigDeck.getDoc().title"), "Original deck", "original document untouched")
    again.close()


@test
def multi_tab_conflict_keeps_both_edits(page):
    """두 탭이 같은 덱을 고쳐도 먼저 저장한 쪽이 사라지지 않고, 내 편집은 충돌 사본으로 남는다."""
    ctx = page.context
    second = ctx.new_page()
    second.goto(page.url)
    second.wait_for_selector("body[data-ready='1']")
    second.wait_for_timeout(300)

    page.evaluate("async () => { FD.model.doc.title = 'Tab A title'; await FD.model.saveNow(); }")
    page.wait_for_function("() => FigDeck.saveStatus().state === 'saved'", timeout=15000)
    assert_eq(doc(second)["title"], "Product Deck", "tab B still holds its earlier copy")

    second.evaluate("async () => { FD.model.current().notes = 'Tab B note'; FD.model.doc.title = 'Tab B title'; await FD.model.saveNow(); }")
    second.wait_for_function("() => FigDeck.saveStatus().state === 'conflict'", timeout=15000)
    status = second.evaluate("FigDeck.saveStatus()")
    assert_eq(status["state"], "conflict", "conflict detected instead of silently overwriting")
    assert_eq(second.get_attribute("#saved-badge", "data-state"), "conflict", "badge state")
    assert_true(second.locator("#save-actions").is_visible(), "recovery actions offered")

    snaps = second.evaluate("FigDeck.snapshots()")
    conflicts = [s for s in snaps if s["kind"] == "conflict"]
    assert_true(conflicts, f"conflict copy stored: {snaps}")
    body = second.evaluate("async id => { const e = await FD.store.getSnapshot(id); return e.doc; }", conflicts[0]["id"])
    assert_eq(body["slides"][0]["notes"], "Tab B note", "conflict copy keeps tab B note")
    assert_eq(body["title"], "Tab B title", "conflict copy keeps tab B title")

    # 먼저 저장한 탭 A의 편집은 저장 슬롯에 그대로 남아 있다
    fresh = ctx.new_page()
    fresh.goto(page.url)
    fresh.wait_for_selector("body[data-ready='1']")
    fresh.wait_for_timeout(300)
    assert_eq(fresh.evaluate("FigDeck.getDoc().title"), "Tab A title", "tab A edit survived")
    fresh.close()

    # 충돌 사본을 새 사본으로 복원하면 B의 편집을 되살릴 수 있고, 그 전 상태도 복구 기록에 남는다
    restored = second.evaluate("async id => { const d = await FigDeck.restoreSnapshot(id); return { title: d.title, notes: d.slides[0].notes }; }",
                               conflicts[0]["id"])
    assert_eq(restored["notes"], "Tab B note", "restored copy has tab B note")
    before = [s for s in second.evaluate("FigDeck.snapshots()") if s["label"] == "복구 전 상태"]
    assert_true(before, "state before restore snapshotted")
    second.close()


@test
def save_failure_never_reports_saved(page):
    """쓰기 실패 시에는 'saved' 이벤트도 배지도 나오지 않고, 원클릭 JSON 백업을 제공한다."""
    page.evaluate("""() => { window.__ev = [];
        FD.bus.on('saved', () => window.__ev.push('saved'));
        FD.bus.on('save-error', () => window.__ev.push('save-error'));
        FD.bus.on('save-status', (s) => window.__ev.push('state:' + s));
        FD.store.set = () => Promise.reject(new Error('storage full')); }""")
    result = page.evaluate("async () => { const r = await FD.model.autosave(); await new Promise(r => setTimeout(r, 250)); return { r: r, ev: window.__ev }; }")
    assert_eq(result["r"]["status"], "error", "store reports the failure")
    assert_true("saved" not in result["ev"], f"saved never emitted: {result['ev']}")
    assert_true("state:error" in result["ev"], f"error state emitted: {result['ev']}")
    assert_eq(page.get_attribute("#saved-badge", "data-state"), "error", "badge shows unsaved")
    assert_true("미저장" in page.locator("#saved-badge").inner_text(), page.locator("#saved-badge").inner_text())
    assert_true(page.locator("#save-actions").is_visible(), "recovery actions offered")
    with page.expect_download(timeout=20000) as dl:
        page.click("[data-testid=save-backup-json]")
    path = os.path.join(OUT, "save-error-backup.json")
    dl.value.save_as(path)
    backup = json.load(open(path, encoding="utf-8"))
    assert_true(backup.get("slides"), "one-click JSON backup carries the document")


@test
def recovery_snapshot_before_import(page):
    """PPTX 열기·JSON 불러오기 직전에 복구 지점이 생기고, 새 사본으로 되살릴 수 있다."""
    import make_external_pptx
    path = os.path.join(OUT, "recovery-source.pptx")
    make_external_pptx.build(path)
    before = doc(page)
    page.set_input_files("[data-testid=file-open-pptx]", path)
    page.wait_for_function("() => FigDeck.getDoc().aspect === '4:3'", timeout=30000)
    page.wait_for_timeout(400)
    snaps = page.evaluate("FigDeck.snapshots()")
    auto = [s for s in snaps if "PPTX 열기 전" in (s["label"] or "")]
    assert_true(auto, f"snapshot before pptx open: {[s['label'] for s in snaps]}")
    assert_eq(auto[0]["slideCount"], len(before["slides"]), "snapshot holds the previous deck")

    restored = page.evaluate("async id => { const d = await FigDeck.restoreSnapshot(id); return { title: d.title, slides: d.slides.length }; }",
                             auto[0]["id"])
    assert_eq(restored["slides"], len(before["slides"]), "restored previous deck")
    assert_true("복구본" in restored["title"], restored["title"])
    status = page.evaluate("FigDeck.saveStatus()")
    assert_true(status["docId"], "restored copy gets its own doc id")

    # JSON 불러오기도 직전 상태를 남긴다
    payload = json.dumps({"app": "figdeck", "title": "JSON deck", "slides": [
        {"name": "한 장", "background": "#FFFFFF", "elements": [
            {"type": "text", "x": 40, "y": 40, "w": 400, "h": 80, "text": "json"}]}]})
    page.evaluate("t => FigDeck.loadJsonText(t)", payload)
    page.wait_for_timeout(300)
    labels = [s["label"] for s in page.evaluate("FigDeck.snapshots()")]
    assert_true(any("JSON 불러오기 전" in (l or "") for l in labels), labels)


@test
def service_worker_keeps_foreign_caches(page):
    """서비스 워커 activate 는 자기 앱 캐시만 지운다 — 같은 출처의 다른 앱 캐시는 보존."""
    ctx = page.context
    page.goto(f"http://127.0.0.1:{PORT}/icons/icon.svg")
    page.evaluate("async () => { const c = await caches.open('unrelated-review-cache'); await c.put('/unrelated.txt', new Response('x')); }")
    page.goto(f"http://127.0.0.1:{PORT}/index.html")
    page.wait_for_selector("body[data-ready='1']")
    page.evaluate("async () => { await navigator.serviceWorker.ready; }")
    page.wait_for_timeout(800)
    keys = page.evaluate("async () => await caches.keys()")
    assert_true("unrelated-review-cache" in keys, f"foreign cache kept: {keys}")
    assert_true(any(k.startswith("xynxppt-") for k in keys), f"own cache present: {keys}")
    assert_true(not any(k == "xynxppt-v2.4.1" for k in keys), f"old shell cache removed: {keys}")


@test
def read_error_then_open_json_unlocks_saving(page):
    """읽기 오류 상태라도 사용자가 JSON을 열면 새 문서로 저장이 다시 된다."""
    page.evaluate("async () => { FD.model.doc.title = 'Before error'; await FD.store.saveDoc(FD.model.doc); }")
    ctx = page.context
    broken = ctx.new_page()
    broken.add_init_script("""{ const old = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
          if (key === 'doc') throw new Error('temporary read failure');
          return old.call(this, key);
        }; }""")
    broken.goto(page.url)
    broken.wait_for_selector("body[data-ready='1']")
    broken.wait_for_timeout(300)
    assert_eq(broken.evaluate("FigDeck.saveStatus()")["loadState"], "error", "locked by the read error")

    payload = json.dumps({"app": "figdeck", "title": "Opened while broken", "slides": [
        {"name": "한 장", "background": "#FFFFFF", "elements": [
            {"type": "text", "x": 40, "y": 40, "w": 400, "h": 80, "text": "json rescue"}]}]})
    broken.evaluate("t => FigDeck.loadJsonText(t)", payload)
    broken.wait_for_function("() => FigDeck.saveStatus().state === 'saved'", timeout=15000)
    assert_eq(broken.evaluate("FigDeck.getDoc().title"), "Opened while broken", "json deck adopted")
    broken.close()

    again = ctx.new_page()
    again.goto(page.url)
    again.wait_for_selector("body[data-ready='1']")
    again.wait_for_timeout(300)
    assert_eq(again.evaluate("FigDeck.getDoc().title"), "Opened while broken", "saved after the read error cleared")
    again.close()


# ─────────────────────── 2.6 확장 (보고서 · 찾기 · 오버라이드 · 자료함) ───────────────────────

REPORT_PPTX = os.path.join(OUT, "report-sample.pptx")
LIBRARY_DIR = os.path.join(OUT, "library")


def pptx_texts(path):
    from pptx import Presentation
    prs = Presentation(path)
    out = []
    for slide in prs.slides:
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False):
                out.append(shape.text_frame.text)
    return "\n".join(out)


@test
def import_report_lists_simplified_skipped_and_navigates(page):
    """.pptx를 열면 'N장 불러옴 · 확인할 슬라이드 M장' 배너가 뜨고, 보고서 항목을 누르면 그 슬라이드로 간다."""
    sys.path.insert(0, os.path.join(ROOT, "tests"))
    from make_report_pptx import build as build_report
    os.makedirs(OUT, exist_ok=True)
    build_report(REPORT_PPTX)

    page.set_input_files("[data-testid=file-open-pptx]", REPORT_PPTX)
    page.wait_for_function("() => FigDeck.getDoc().slides.length === 2", timeout=30000)
    page.wait_for_timeout(400)

    rep = page.evaluate("FigDeck.report.last()")
    assert_eq(rep["importedSlides"], 2, "imported slides")
    assert_true(rep["counts"]["simplified"] >= 1, "simplified count")
    assert_true(rep["counts"]["skipped"] >= 1, "skipped count")
    assert_true(rep["counts"]["approximated"] >= 1, "approximated count")
    assert_eq(rep["slidesWithIssues"], 2, "both slides reported")
    reasons = " ".join(item["reason"] for s in rep["slides"] for item in s["items"])
    assert_true("SmartArt" in reasons, "SmartArt skipped reason: " + reasons[:120])
    assert_true("사각형으로 단순화" in reasons, "shape simplification reason")

    # 배너
    assert_eq(page.locator("[data-testid=import-banner]").is_visible(), True, "banner visible")
    banner_text = page.inner_text("[data-testid=import-banner-text]")
    assert_true("2장 불러옴" in banner_text, banner_text)
    assert_true("확인할 슬라이드 2장" in banner_text, banner_text)

    page.click("[data-testid=import-banner-open]")
    assert_eq(page.locator("[data-testid=import-report-modal]").is_visible(), True, "report modal")
    kinds = page.evaluate("[...document.querySelectorAll('.report-item')].map(e => e.dataset.kind)")
    assert_true("skipped" in kinds and "simplified" in kinds, str(kinds))
    assert_eq(page.locator("[data-testid^=import-report-slide-]").count(), 2, "slide groups")

    # 두 번째 슬라이드 항목 → 슬라이드 2로 이동
    page.click("[data-testid=import-report-item-1-0]")
    page.wait_for_timeout(250)
    assert_eq(state(page)["currentSlideId"], doc(page)["slides"][1]["id"], "jumped to slide 2")
    assert_eq(page.locator("[data-testid=import-report-modal]").is_hidden(), True, "modal closed")

    # 닫은 뒤에는 열기 메뉴의 '불러오기 보고서'로 다시 열 수 있다
    page.evaluate("() => FigDeck.report.open()")
    assert_eq(page.locator("[data-testid=import-report-modal]").is_visible(), True, "reopened")
    page.evaluate("() => FigDeck.report.close()")
    assert_eq(page.errors, [], "console errors")


def find_deck():
    return {
        "app": "figdeck", "version": 2, "title": "Find Check", "aspect": "16:9",
        "slideW": 1280, "slideH": 720,
        "slides": [
            {"name": "매출 장", "background": "#FFFFFF", "notes": "노트에도 매출 언급", "elements": [
                {"id": "el_f_text", "type": "text", "name": "본문", "x": 40, "y": 40, "w": 600, "h": 80,
                 "text": "이번 분기 매출은 증가했습니다", "fontSize": 24},
                {"id": "el_f_table", "type": "table", "name": "표", "x": 40, "y": 160, "w": 420, "h": 200,
                 "rows": 2, "cols": 2, "cells": [[{"text": "항목"}, {"text": "값"}],
                                                    [{"text": "매출"}, {"text": "120"}]]},
                {"id": "el_f_chart", "type": "chart", "name": "차트", "x": 520, "y": 160, "w": 420, "h": 260,
                 "chartType": "bar", "labels": ["매출", "비용"], "values": [10, 20],
                 "chartTitle": "매출 추이", "seriesName": "매출"},
            ]},
            {"name": "둘째 장", "background": "#FFFFFF", "notes": "", "elements": [
                {"id": "el_f_other", "type": "text", "name": "다른 글", "x": 40, "y": 40, "w": 600, "h": 80,
                 "text": "두 번째 슬라이드", "fontSize": 24},
            ]},
        ]
    }


@test
def find_replace_deck_wide(page):
    """Ctrl+H로 전 슬라이드(텍스트·표·차트·노트)를 찾고, 선택/전체 바꾸기 + 복구 스냅샷 + 한 번의 Undo."""
    page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(find_deck(), ensure_ascii=False))
    page.wait_for_timeout(300)

    page.keyboard.press("Control+h")
    page.wait_for_timeout(200)
    assert_eq(page.locator("[data-testid=find-modal]").is_visible(), True, "find modal by Ctrl+H")

    page.fill("[data-testid=find-q]", "매출")
    page.wait_for_timeout(350)
    summary = page.inner_text("[data-testid=find-summary]")
    assert_true("6개 일치" in summary, summary)          # 텍스트1 + 표1 + 라벨1 + 차트제목1 + 시리즈1 + 노트1
    assert_true("슬라이드 1장" in summary, summary)
    assert_eq(page.locator("[data-testid^=find-result-]").count(), 6, "result rows")
    assert_eq(page.locator("[data-testid^=find-group-]").count(), 1, "slide groups")

    # 결과를 누르면 해당 슬라이드로 이동
    page.locator(".find-row-main").first.click()
    page.wait_for_timeout(200)
    assert_eq(state(page)["currentSlideId"], doc(page)["slides"][0]["id"], "jumped")

    # 결과 한 곳만 바꾸기
    page.fill("[data-testid=find-r]", "수익")
    page.locator(".find-row-replace").first.click()
    page.wait_for_timeout(400)
    d = doc(page)
    assert_eq(d["slides"][0]["elements"][0]["text"], "이번 분기 수익은 증가했습니다", "one replaced")
    summary = page.inner_text("[data-testid=find-summary]")
    assert_true("5개 일치" in summary, summary)

    # 체크 해제한 항목도 '전체 바꾸기'에는 포함되고, 복구 스냅샷이 남는다
    page.locator(".find-row input[type=checkbox]").first.uncheck()
    page.click("[data-testid=find-replace-all]")
    page.wait_for_timeout(900)
    d = doc(page)
    s1 = d["slides"][0]
    assert_eq(s1["elements"][1]["cells"][1][0]["text"], "수익", "table cell replaced")
    assert_eq(s1["elements"][2]["chartTitle"], "수익 추이", "chart title replaced")
    assert_eq(s1["elements"][2]["labels"][0], "수익", "chart label replaced")
    assert_eq(s1["elements"][2]["seriesName"], "수익", "series name replaced")
    assert_eq(s1["notes"], "노트에도 수익 언급", "notes replaced")
    summary = page.inner_text("[data-testid=find-summary]")
    assert_true("0개 일치" in summary or "일치하는 곳이 없" in summary, summary)

    snaps = page.evaluate("FigDeck.snapshots()")
    assert_true(any("찾기·바꾸기" in (s.get("label") or "") for s in snaps), str([s.get("label") for s in snaps])[:160])

    # 한 번의 Undo 로 '전체 바꾸기'가 통째로 되돌아온다 (선택 바꾸기는 그 앞 단계에 남음)
    page.evaluate("() => FigDeck.undo()")
    page.wait_for_timeout(300)
    d = doc(page)
    assert_eq(d["slides"][0]["elements"][0]["text"], "이번 분기 수익은 증가했습니다", "undo keeps the earlier single replace")
    assert_eq(d["slides"][0]["elements"][1]["cells"][1][0]["text"], "매출", "undo table")
    assert_eq(d["slides"][0]["elements"][2]["chartTitle"], "매출 추이", "undo chart title")
    assert_eq(d["slides"][0]["notes"], "노트에도 매출 언급", "undo notes")
    page.evaluate("() => FigDeck.undo()")
    page.wait_for_timeout(250)
    assert_eq(doc(page)["slides"][0]["elements"][0]["text"], "이번 분기 매출은 증가했습니다", "second undo")
    assert_eq(page.errors, [], "console errors")


@test
def component_instance_overrides_and_master_sync(page):
    """인스턴스에서 고친 글자·채우기는 마스터 수정에도 남고, '되돌리기'로 기본값으로 돌아간다."""
    deck = {
        "app": "figdeck", "version": 2, "title": "Override", "aspect": "16:9",
        "slideW": 1280, "slideH": 720,
        "slides": [{"name": "s", "background": "#FFFFFF", "elements": [
            {"id": "el_grp", "type": "group", "name": "카드", "x": 80, "y": 80, "w": 420, "h": 200, "children": [
                {"id": "el_m_title", "type": "text", "name": "제목", "x": 20, "y": 20, "w": 380, "h": 50,
                 "text": "원본 제목", "fontSize": 28, "color": "#101828"},
                {"id": "el_m_body", "type": "text", "name": "본문", "x": 20, "y": 90, "w": 380, "h": 80,
                 "text": "원본 본문", "fontSize": 18, "color": "#4A5468"},
            ]}]}]}
    page.evaluate("t => FigDeck.loadJsonText(t)", json.dumps(deck, ensure_ascii=False))
    page.wait_for_timeout(200)
    page.evaluate("() => FigDeck.select(['el_grp'])")
    comp = page.evaluate("() => FigDeck.components.create(['el_grp'])")
    assert_true(bool(comp), "component created")
    inst = page.evaluate("c => FigDeck.components.addInstance(c)", comp)
    assert_true(bool(inst), "instance added")
    page.evaluate("id => FigDeck.select([id])", inst)
    page.wait_for_timeout(200)

    kids = page.evaluate("id => FigDeck.element(id).children.map(c => ({childId: c.childId, name: c.name, text: c.text}))", inst)
    title_cid = [k for k in kids if k["name"] == "제목"][0]["childId"]
    body_cid = [k for k in kids if k["name"] == "본문"][0]["childId"]
    assert_true(bool(title_cid) and bool(body_cid), "stable childIds")

    # 인스펙터에서 인스턴스 자식의 글자 바꾸기 → overrides 에 기록
    page.fill(f"[data-testid=inst-text-{title_cid}]", "인스턴스 전용 제목")
    page.locator(f"[data-testid=inst-text-{title_cid}]").press("Tab")
    page.wait_for_timeout(300)
    el = page.evaluate("id => FigDeck.element(id)", inst)
    assert_eq([c for c in el["children"] if c["childId"] == title_cid][0]["text"], "인스턴스 전용 제목", "child text")
    assert_eq((el["overrides"][title_cid] or {}).get("text"), "인스턴스 전용 제목", "override recorded")

    # 인스턴스 자체의 채우기 변경 → @self 오버라이드
    page.fill("#insp-fill-hex", "#FF8800")
    page.locator("#insp-fill-hex").press("Enter")
    page.wait_for_timeout(300)
    el = page.evaluate("id => FigDeck.element(id)", inst)
    assert_eq((el["overrides"].get("@self") or {}).get("fill", "").upper(), "#FF8800", "self fill override")

    # 마스터 수정 → 오버라이드한 제목은 그대로, 나머지는 따라간다
    page.evaluate("""() => {
        FD.model.tx(() => {
            const m = FD.model.locate('el_grp').el;
            m.children[0].text = '마스터에서 바꾼 제목';
            m.children[1].text = '마스터에서 바꾼 본문';
            m.children[0].fontSize = 30;
        });
    }""")
    page.wait_for_timeout(400)
    el = page.evaluate("id => FigDeck.element(id)", inst)
    by_id = {c["childId"]: c for c in el["children"]}
    assert_eq(by_id[title_cid]["text"], "인스턴스 전용 제목", "override survives master edit")
    assert_eq(by_id[body_cid]["text"], "마스터에서 바꾼 본문", "unmodified child follows master")
    assert_eq(by_id[body_cid]["fontSize"], 18, "font kept")

    # 웹 내보내기에도 인스턴스 수정이 그대로 나간다
    with page.expect_download(timeout=60000) as dl:
        page.click("[data-testid=btn-export]")
    exported = os.path.join(OUT, "instance-overrides.pptx")
    dl.value.save_as(exported)
    texts = pptx_texts(exported)
    assert_true("인스턴스 전용 제목" in texts, "override in pptx: " + texts[:120])
    assert_true("마스터에서 바꾼 본문" in texts, "master text in pptx")

    # '되돌리기' → 마스터 기본값으로
    page.evaluate("id => FigDeck.select([id])", inst)
    page.wait_for_timeout(200)
    page.click(f"[data-testid=inst-chip-{title_cid}-text]")
    page.wait_for_timeout(400)
    el = page.evaluate("id => FigDeck.element(id)", inst)
    assert_eq([c for c in el["children"] if c["childId"] == title_cid][0]["text"], "마스터에서 바꾼 제목", "reset to master")
    assert_true(title_cid not in el["overrides"] or "text" not in el["overrides"][title_cid], "text override cleared")
    assert_eq(page.errors, [], "console errors")


@test
def slide_library_scan_search_versions_insert(page):
    """자료함: 폴더/파일 스캔 → 공백 무시 검색·필터·버전 묶음 → 사본 삽입 → 새 승인본 배지."""
    sys.path.insert(0, os.path.join(ROOT, "tests"))
    from make_library_decks import build as build_library
    paths = build_library(LIBRARY_DIR)

    page.set_input_files("[data-testid=library-files]", [paths["v1"], paths["v2"], paths["chart"]])
    page.wait_for_function("() => FigDeck.library.status().indexed >= 3", timeout=90000)
    page.wait_for_timeout(300)
    st = page.evaluate("FigDeck.library.status()")
    assert_eq(st["files"], 3, "three files indexed")
    assert_true(st["groups"] >= 2, "groups " + str(st))

    # 폴더 핸들(Chrome showDirectoryPicker 와 같은 모양)도 스캔된다
    import base64 as _b64
    with open(paths["chart"], "rb") as fh:
        chart_b64 = _b64.b64encode(fh.read()).decode()
    dir_result = page.evaluate("""async b64 => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        const file = new File([bytes], 'from-dir.pptx', { lastModified: Date.now() });
        const fileHandle = { kind: 'file', name: 'from-dir.pptx', getFile: async () => file };
        const dir = { kind: 'directory', name: 'decks', values: async function* () { yield fileHandle; } };
        return await FigDeck.library.scanDirectory(dir);
    }""", chart_b64)
    assert_true(dir_result["slides"] >= 1, "directory scan indexed: " + str(dir_result))

    # 검색 — 한글 공백 무시
    page.evaluate("() => FigDeck.library.open()")
    page.wait_for_timeout(400)
    page.fill("[data-testid=library-q]", "분기매출")
    page.wait_for_timeout(500)
    cards = page.locator("[data-testid^=lib-card-]").count()
    assert_true(cards >= 1, "space-insensitive search found cards: %d" % cards)
    groups = page.evaluate("FigDeck.library.groups()")
    sales_group = [g for g in groups if any(v["title"].startswith("분기 매출") for v in g["versions"])][0]
    assert_eq(len(sales_group["versions"]), 2, "two versions grouped")
    assert_eq(page.locator(f"[data-testid=lib-versions-{sales_group['groupKey']}]").count(), 1, "version list shown")

    # 태그·표 필터
    page.click("[data-testid=lib-tag-delivered]")
    page.wait_for_timeout(300)
    assert_eq(page.locator("[data-testid^=lib-card-]").count(), 0, "no delivered yet")
    page.click("[data-testid=lib-tag-all]")
    page.wait_for_timeout(200)

    entries = page.evaluate("FigDeck.library.all()")
    v1 = [e for e in entries if e["sourceFile"] == "sales_v1.pptx"][0]
    assert_true(v1["hasTable"], "table detected")
    assert_true(v1["thumbDataUrl"].startswith("data:image/jpeg"), "thumbnail stored")
    assert_true("매출" in v1["searchText"], "search text")

    # 사본 삽입 — 같은 그룹의 옛 버전(v1)을 버전 목록에서 넣어 본다
    before = len(slides(page))
    older = [v for v in sales_group["versions"] if v["sourceFile"] == "sales_v1.pptx"][0]
    newest = [v for v in sales_group["versions"] if v["sourceFile"] == "sales_v2.pptx"][0]
    page.click(f"[data-testid=lib-insert-version-{older['id']}]")
    page.wait_for_timeout(500)
    d = doc(page)
    assert_eq(len(d["slides"]), before + 1, "slide inserted")
    added = d["slides"][1]
    assert_eq(added["library"]["sourceFile"], "sales_v1.pptx", "source meta")
    assert_eq(added["library"]["slideIndex"], older["slideIndex"], "slide index meta")
    assert_eq(added["library"]["groupKey"], older["groupKey"], "group key meta")

    # 카드(그룹 대표 = 최신 버전)의 태그를 승인으로 → 원본 사본 보관
    page.select_option(f"[data-testid=lib-tag-select-{newest['id']}]", "approved")
    page.wait_for_timeout(700)
    tagged = page.evaluate("async id => { const all = await FigDeck.library.all(); const e = all.find(x => x.id === id); return { tag: e.tag, blob: !!e.sourceDeckBlob }; }", newest["id"])
    assert_eq(tagged["tag"], "approved", "tag saved")
    assert_eq(tagged["blob"], True, "approved copy kept")

    # 더 새 승인본이 생겼으니 배지 알림
    updates = page.evaluate("FigDeck.library.checkUpdates()")
    assert_true(len(updates) >= 1, "newer approved version detected: " + str(updates)[:120])
    assert_eq(page.locator("[data-testid=library-badge]").is_visible(), True, "badge visible")
    assert_eq(page.locator("[data-testid=library-updates]").is_visible(), True, "update notice")
    assert_eq(page.errors, [], "console errors")


# ─────────────────────────── runner ───────────────────────────

def main():
    global BROWSER
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default=None)
    args = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)
    httpd = serve()
    failures = 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        BROWSER = browser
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
