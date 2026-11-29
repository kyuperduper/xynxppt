"""Live check against GitHub Pages: boot, PWA, .pptx import, export, PDF — on the deployed site."""
import json
import os
import sys
import urllib.request

from playwright.sync_api import sync_playwright

URL = "https://kyuperduper.github.io/xynxppt/"
SAMPLE = "https://kyuperduper.github.io/xynxppt/sample-deck.pptx"
OUT = "/workspace/figdeck/tests/out"

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append("pageerror: " + str(e)))
    page.on("console", lambda m: errs.append("console.error: " + m.text) if m.type == "error" else None)
    page.goto(URL, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_selector("body[data-ready='1']", timeout=60000)
    page.wait_for_timeout(1200)

    version = page.evaluate("window.FigDeck ? FigDeck.version : null")
    print("app url      :", page.url)
    print("FigDeck      :", version)
    print("JSZip        :", page.evaluate("typeof window.JSZip"))
    print("slides       :", page.evaluate("FigDeck.getDoc().slides.length"))
    print("store        :", page.evaluate("FigDeck.storeInfo()"))
    print("toolbar tools:", page.evaluate("document.querySelectorAll('.tool[data-tool]').length"))
    print("manifest     :", page.evaluate("fetch('manifest.webmanifest').then(r=>r.ok)"))
    print("sw active    :", page.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)"))

    # quick functional pass on the live build
    page.click("[data-testid=btn-layout]")
    page.wait_for_timeout(300)
    print("layout items :", page.locator("#layout-menu .layout-item").count())
    page.click("[data-testid=layout-table-summary]")
    page.wait_for_timeout(500)
    print("table on new :", len(page.evaluate(
        "FigDeck.getDoc().slides.filter(s=>s.elements.some(e=>e.type==='table')).map(s=>s.name)")))

    # ── live .pptx import: download the deployed sample and open it through the toolbar
    local_sample = os.path.join(OUT, "live-import-source.pptx")
    os.makedirs(OUT, exist_ok=True)
    urllib.request.urlretrieve(SAMPLE, local_sample)
    print("import file  :", os.path.basename(local_sample), os.path.getsize(local_sample), "bytes")
    page.set_input_files("[data-testid=file-open-pptx]", local_sample)
    page.wait_for_function("() => FigDeck.getDoc().slides[0].notes.length > 0", timeout=60000)
    page.wait_for_timeout(600)
    live_doc = page.evaluate("""() => { const d = FigDeck.getDoc(); return {
        slides: d.slides.length, aspect: d.aspect, size: [d.slideW, d.slideH], title: d.title,
        notes: d.slides.map(s => (s.notes||'').slice(0, 18)),
        types: d.slides.flatMap(s => s.elements.map(e => e.type)),
        headline: (d.slides[0].elements.find(e => e.type === 'text' && e.text) || {}).text || ''
    }; }""")
    print("import slides:", live_doc["slides"], "aspect", live_doc["aspect"], live_doc["size"])
    print("import title :", live_doc["title"])
    print("import notes :", live_doc["notes"])
    print("import types :", sorted(set(live_doc["types"])))
    print("import text  :", live_doc["headline"][:40].replace("\n", " / "))
    print("import ok    :", live_doc["slides"] == 3 and live_doc["aspect"] == "16:9"
          and "커버 슬라이드" in live_doc["notes"][0])

    with page.expect_download(timeout=90000) as dl:
        page.click("[data-testid=btn-export]")
    pth = os.path.join(OUT, "live-export.pptx")
    dl.value.save_as(pth)
    print("pptx         :", dl.value.suggested_filename, os.path.getsize(pth), "bytes")

    with page.expect_download(timeout=90000) as dl2:
        page.click("[data-testid=btn-export-menu]")
        page.click("[data-testid=btn-export-pdf]")
    pth2 = os.path.join(OUT, "live-deck.pdf")
    dl2.value.save_as(pth2)
    data = open(pth2, "rb").read()
    print("pdf          :", os.path.getsize(pth2), "bytes, header", data[:5], "pages", data.count(b"/Type /Page "))

    page.screenshot(path=os.path.join(OUT, "live.png"))
    print("console errs :", errs)
    b.close()
