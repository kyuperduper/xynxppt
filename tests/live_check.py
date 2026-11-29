"""Live check against GitHub Pages: boot, PWA, export, PDF — against the deployed site."""
import json
import os
import sys

from playwright.sync_api import sync_playwright

URL = "https://kyuperduper.github.io/xynxppt/"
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
