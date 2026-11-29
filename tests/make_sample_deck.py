"""Export the built-in demo deck to sample-deck.pptx (the file shipped in the repo root)."""
import functools
import http.server
import os
import socketserver
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
PORT = 8793


class Srv(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=WEB)
    httpd = Srv(("127.0.0.1", PORT), handler)
    httpd.log_message = lambda *a, **k: None
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True).new_page()
        page.goto(f"http://127.0.0.1:{PORT}/index.html")
        page.wait_for_selector("body[data-ready='1']")
        page.wait_for_timeout(400)
        with page.expect_download(timeout=60000) as dl:
            page.click("[data-testid=btn-export]")
        out = os.path.join(ROOT, "sample-deck.pptx")
        dl.value.save_as(out)
        print("sample-deck.pptx →", out, os.path.getsize(out), "bytes")
        browser.close()
    httpd.shutdown()


if __name__ == "__main__":
    main()
