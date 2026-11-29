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

        browser.close()
    httpd.shutdown()


if __name__ == "__main__":
    main()
