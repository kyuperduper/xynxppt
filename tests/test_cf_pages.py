"""
Cloudflare Pages 루트 서빙 회귀 테스트 — web/ 을 도메인 루트('/')로 서빙하는 배포 점검.

Cloudflare Pages(정적 자산)의 기본 동작을 그대로 흉내 냅니다.
  · `/index.html`·`*.html` 요청 → 확장자 없는 경로로 308 리다이렉트 (쿼리 보존)
  · 없는 경로 → 루트 index.html SPA 폴백(200)
  · 응답 헤더: Cache-Control: public, max-age=0, must-revalidate / X-Content-Type-Options: nosniff /
              Access-Control-Allow-Origin: * / Referrer-Policy / ETag
  · .webmanifest → application/manifest+json

이 환경에서 예전 코드는 `/index.html` 이동이 net::ERR_FAILED로 죽었습니다
(설치 때 캐시한 리다이렉트 응답을 서비스 워커가 탐색 요청에 돌려주면서).
그래서 여기서는 설치형 앱·바로가기·파일 연결이 실제로 여는 URL을 모두 확인합니다.

Run:  python3 tests/test_cf_pages.py [--headed]
"""
import argparse
import functools
import hashlib
import http.server
import json
import mimetypes
import os
import socketserver
import sys
import threading
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

# Python 3.10 이하는 urllib 기본 리다이렉트 핸들러에 308 이 없다 — Cloudflare Pages 의
# /index.html → / 이동을 검사할 수 있도록 301 처리기를 그대로 연결한다.
if not hasattr(urllib.request.HTTPRedirectHandler, "http_error_308"):
    urllib.request.HTTPRedirectHandler.http_error_308 = urllib.request.HTTPRedirectHandler.http_error_301

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
OUT = os.path.join(ROOT, "tests", "out")
PORT = 8792
BASE = f"http://127.0.0.1:{PORT}"

FAILS = []


def check(cond, label, detail=""):
    print(("  PASS  " if cond else "  FAIL  ") + label + (f"  [{detail}]" if detail else ""))
    if not cond:
        FAILS.append(label + (f" [{detail}]" if detail else ""))


def status(url):
    try:
        with urllib.request.urlopen(url, timeout=10) as r:
            return r.status, r.headers.get("Content-Type", ""), r.geturl()
    except Exception as e:  # noqa: BLE001
        return getattr(e, "code", "ERR"), str(e), url


class CloudflareLikeHandler(http.server.SimpleHTTPRequestHandler):
    """Cloudflare Pages 정적 자산 서버 흉내."""

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def log_message(self, *a):
        return

    def end_headers(self):
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        super().end_headers()

    def guess_type(self, path):
        if str(path).endswith(".webmanifest"):
            return "application/manifest+json"
        return mimetypes.guess_type(str(path))[0] or "application/octet-stream"

    def send_head(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        loc = None
        if path.endswith("/index.html"):
            loc = path[: -len("index.html")]
        elif path.endswith(".html"):
            loc = path[:-5]
        if loc is not None:                      # HTML → 확장자 없는 경로
            if parsed.query:
                loc += "?" + parsed.query
            self.send_response(308)
            self.send_header("Location", loc)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        fs = os.path.join(WEB, path.lstrip("/"))
        if os.path.isdir(fs):
            fs = os.path.join(fs, "index.html")
        if not os.path.exists(fs):
            fs = os.path.join(WEB, "index.html")  # SPA 폴백
        with open(fs, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(fs))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("ETag", '"' + hashlib.md5(body).hexdigest() + '"')
        self.end_headers()
        self.wfile.write(body)
        return None


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = 128      # 앱 셸·폰트·벤더 번들을 동시에 요청해도 큐가 막히지 않게


def ready(page):
    page.wait_for_selector("body[data-ready='1']", timeout=20000)
    page.wait_for_timeout(300)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args()

    os.makedirs(OUT, exist_ok=True)
    httpd = Server(("127.0.0.1", PORT), CloudflareLikeHandler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    st, ct, final = status(BASE + "/index.html")
    check(final == BASE + "/", "/index.html → / 로 리다이렉트(서버 흉내)", final)
    st, ct, _ = status(BASE + "/")
    check(st == 200 and ct.startswith("text/html"), "/ 가 index.html을 서빙", f"{st} {ct}")
    st, ct, _ = status(BASE + "/manifest.webmanifest")
    check(st == 200 and "manifest+json" in (ct or ""), "manifest Content-Type", f"{st} {ct}")

    cons, perrs, resps = [], [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not args.headed)
        ctx = browser.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
        page = ctx.new_page()
        page.on("console", lambda m: cons.append(m.type + ": " + m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: perrs.append(str(e)))
        page.on("response", lambda r: resps.append((r.url, r.status)))

        print("\n루트 서빙 부팅")
        page.goto(BASE + "/", wait_until="load")
        ready(page)
        check(page.evaluate("!!(window.FigDeck && FigDeck.version)"), "FigDeck 부팅",
              page.evaluate("FigDeck.version"))
        check(page.evaluate("location.pathname") == "/", "루트 경로", page.evaluate("location.pathname"))
        check(page.evaluate("typeof window.PptxGenJS === 'function'"), "PptxGenJS 로드")

        print("\n설치형 앱 · 바로가기 · 파일 연결이 여는 URL (서비스 워커 제어 상태)")
        page.wait_for_timeout(1200)
        check(page.evaluate("!!navigator.serviceWorker.controller"), "서비스 워커가 페이지를 제어")
        man = page.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
        targets = [("start_url", man["start_url"])]
        for sc in man.get("shortcuts") or []:
            targets.append(("shortcut", sc["url"]))
        for fh in man.get("file_handlers") or []:
            targets.append(("file_handlers.action", fh["action"]))
        for label, url in targets:
            absolute = urllib.parse.urljoin(BASE + "/manifest.webmanifest", url)
            for attempt in (1, 2):   # 두 번째가 캐시 오염 여부를 잡는다
                p2 = ctx.new_page()
                try:
                    p2.goto(absolute, wait_until="load", timeout=15000)
                    # 부팅은 IndexedDB 읽기 뒤에 끝난다 — load 이벤트 직후에는 아직 FigDeck 이 없을 수 있다
                    p2.wait_for_function("() => !!(window.FigDeck && FigDeck.version)", timeout=15000)
                    ok = p2.evaluate("!!(window.FigDeck && FigDeck.version)")
                    check(ok, f"{label} {url} 열림 ({attempt}회차)", p2.url)
                except Exception as e:  # noqa: BLE001
                    check(False, f"{label} {url} 열림 ({attempt}회차)", str(e).splitlines()[0])
                p2.close()

        print("\n서비스 워커 캐시 위생")
        cached = page.evaluate("""async () => { const out = [];
            for (const n of await caches.keys()) { const c = await caches.open(n);
                for (const req of await c.keys()) { const res = await c.match(req);
                    out.push({ url: req.url, redirected: !!(res && res.redirected) }); } }
            return out; }""")
        check(not [c for c in cached if c["redirected"]],
              "캐시에 리다이렉트 응답 없음", str([c["url"] for c in cached if c["redirected"]][:3]))
        check(not [c for c in cached if c["url"].endswith("/index.html")],
              "캐시 키에 /index.html 없음", str([c["url"] for c in cached][:3]))
        check(any(c["url"].rstrip("/") == BASE for c in cached), "앱 셸('./') 캐시됨")

        print("\nPWA 설치성 · 내보내기")
        cdp = ctx.new_cdp_session(page)
        cdp.send("Page.enable")
        mf = cdp.send("Page.getAppManifest")
        check(not mf.get("errors"), "매니페스트 오류 0", str([e.get("message") for e in mf.get("errors", [])][:2]))
        inst = cdp.send("Page.getInstallabilityErrors").get("installabilityErrors", [])
        check(not inst, "installabilityErrors 0",
              str([e.get("errorId") for e in inst][:3]))

        with page.expect_download(timeout=90000) as dl:
            page.click("[data-testid=btn-export]")
        path = os.path.join(OUT, "cf-pages-export.pptx")
        dl.value.save_as(path)
        check(os.path.getsize(path) > 15000 and open(path, "rb").read(2) == b"PK",
              ".pptx 내보내기", f"{os.path.getsize(path)}B")

        bad = [(u, s) for u, s in resps if isinstance(s, int) and s >= 400]
        check(not cons, "콘솔 오류 0", "; ".join(cons[:3]))
        check(not perrs, "페이지 오류 0", "; ".join(perrs[:3]))
        check(not bad, "4xx/5xx 응답 0", "; ".join(f"{s} {u}" for u, s in bad[:3]))

        ctx.close()
        browser.close()

    httpd.shutdown()
    print()
    if FAILS:
        print(f"{len(FAILS)}개 실패")
        for f in FAILS:
            print(" -", f)
        return 1
    print("cloudflare-pages 루트 서빙: 전부 통과")
    return 0


if __name__ == "__main__":
    sys.exit(main())
