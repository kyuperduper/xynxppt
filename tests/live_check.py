"""Live check against GitHub Pages: boot, PWA, .pptx import, export, PDF — on the deployed site."""
import base64
import json
import os
import sys
import urllib.request
from urllib.parse import urlparse, parse_qs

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
    print("passthrough  :", page.evaluate("FigDeck.passthrough ? FigDeck.passthrough.counts() : null"))

    with page.expect_download(timeout=90000) as dl:
        page.click("[data-testid=btn-export]")
    pth = os.path.join(OUT, "live-export.pptx")
    dl.value.save_as(pth)
    print("pptx         :", dl.value.suggested_filename, os.path.getsize(pth), "bytes")

    # 2.7 원본 패스스루 — 방금 불러온 원본 슬라이드가 바이트 그대로 나갔는가
    import zipfile
    za, zs = zipfile.ZipFile(pth), zipfile.ZipFile(local_sample)
    src_slides = sorted(n for n in zs.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    dst_slides = sorted(n for n in za.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    same = len(src_slides) == len(dst_slides) == 3 and all(za.read(b) == zs.read(a) for a, b in zip(src_slides, dst_slides))
    print("passthrough  :", "%d/%d slides byte-identical" % (sum(1 for a, b in zip(src_slides, dst_slides) if za.read(b) == zs.read(a)), len(src_slides)))
    print("passthrough ok:", same)

    with page.expect_download(timeout=90000) as dl2:
        page.click("[data-testid=btn-export-menu]")
        page.click("[data-testid=btn-export-pdf]")
    pth2 = os.path.join(OUT, "live-deck.pdf")
    dl2.value.save_as(pth2)
    data = open(pth2, "rb").read()
    print("pdf          :", os.path.getsize(pth2), "bytes, header", data[:5], "pages", data.count(b"/Type /Page "))

    page.screenshot(path=os.path.join(OUT, "live.png"))
    print("console errs :", errs)

    # ─────────────────────── 3차 확장: 우클릭 · 프레임 · 컴포넌트 · 슬라이드 다중 ───────────────────────
    fails = []

    def check(name, cond, detail=""):
        print(("  [OK ] " if cond else "  [FAIL] ") + name + ((" — " + str(detail)) if detail else ""))
        if not cond:
            fails.append(name)

    ctx = b.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    page = ctx.new_page()
    page.on("pageerror", lambda e: errs.append("pageerror(3차): " + str(e)))
    page.goto(URL + "?v=3rd", wait_until="domcontentloaded", timeout=60000)
    page.wait_for_selector("body[data-ready='1']", timeout=60000)
    page.wait_for_timeout(900)

    version = page.evaluate("window.FigDeck ? FigDeck.version : null")
    check("라이브 버전 2.8.0", version == "2.8.0", version)
    check("passthrough 모듈 로드", page.evaluate("typeof FD.passthrough === 'object'"))
    check("contextmenu.js 로드", page.evaluate("typeof FD.contextMenu === 'object'"))
    check("components/actions 로드", page.evaluate("typeof FD.components === 'object' && typeof FD.actions === 'object'"))
    check("프레임 도구 버튼", page.locator("[data-testid=tool-frame]").count() == 1)
    check("컴포넌트 패널", page.locator("[data-testid=component-list]").count() == 1)

    # 우클릭 메뉴
    el = page.evaluate("() => { const s = FigDeck.getDoc().slides[0]; return s.elements.find(e => e.type === 'text' && e.text).id; }")
    box = page.locator(f'.el[data-el="{el}"]:visible').first.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, button="right")
    page.wait_for_timeout(300)
    labels = page.evaluate("FigDeck.contextMenu.labels()")
    check("요소 우클릭 메뉴", all(k in labels for k in ["스타일 복사", "프레임으로 감싸기", "컴포넌트로 등록", "잠금"]), labels[:4])
    page.screenshot(path=os.path.join(OUT, "live-context-menu.png"))
    page.keyboard.press("Escape")

    # 프레임
    ids = page.evaluate("() => FigDeck.getDoc().slides[1].elements.slice(0,2).map(e => e.id)")
    page.evaluate("ids => { FigDeck.slides.select([FigDeck.getDoc().slides[1].id]); FigDeck.select(ids); }", ids)
    page.keyboard.press("Control+Alt+g")
    page.wait_for_timeout(500)
    frame_id = page.evaluate("() => FigDeck.getState().selection[0]")
    frame = page.evaluate("id => FigDeck.element(id)", frame_id)
    check("프레임 생성", frame and frame["type"] == "frame" and len(frame["children"]) == 2, frame and frame.get("name"))

    # 컴포넌트 + 인스턴스 + 동기화
    page.keyboard.press("Control+Alt+k")
    page.wait_for_timeout(500)
    comps = page.evaluate("FigDeck.components.list()")
    check("컴포넌트 등록", len(comps) == 1, comps)
    check("패널 행", page.locator(".component-row").count() == 1)
    inst = page.evaluate("id => FigDeck.components.addInstance(id)", comps[0]["id"]) if comps else None
    page.wait_for_timeout(400)
    page.evaluate("""() => {
        const m = FD.model.doc.components[0];
        const master = FD.model.locate(m.masterId).el;
        master.children[0].fill = '#FF0066';
        FD.model.tx(() => {});
        FD.view.render();
    }""")
    page.wait_for_timeout(400)
    synced = page.evaluate("id => FigDeck.element(id).children[0].fill", inst) if inst else None
    check("인스턴스 실시간 동기화", synced == "#FF0066", synced)
    page.screenshot(path=os.path.join(OUT, "live-components.png"))

    # 슬라이드 다중 선택 + 창 간 복붙
    page.click('[data-testid="slide-item-1"]')
    page.wait_for_timeout(250)
    page.click('[data-testid="slide-item-2"]', modifiers=["Shift"])
    page.wait_for_timeout(300)
    sel = page.evaluate("FigDeck.getState().slideSelection")
    check("슬라이드 다중 선택", len(sel) == 2, len(sel))
    page.keyboard.press("Control+c")
    page.wait_for_timeout(500)
    clip = page.evaluate("navigator.clipboard.readText()")
    check("슬라이드 클립보드 마커", clip.startswith("XYNXPPT-SLIDES:1"), clip[:20])
    other = ctx.new_page()
    other.goto(URL + "?v=3rd", wait_until="domcontentloaded", timeout=60000)
    other.wait_for_selector("body[data-ready='1']", timeout=60000)
    other.wait_for_timeout(600)
    before_n = other.evaluate("FigDeck.getDoc().slides.length")
    other.click('[data-testid="slide-item-1"]')
    other.keyboard.press("Control+v")
    other.wait_for_timeout(1200)
    after_n = other.evaluate("FigDeck.getDoc().slides.length")
    check("다른 창에서 여러 장 붙여넣기", after_n == before_n + 2, f"{before_n} → {after_n}")
    other.close()

    # 이미지로 복사
    meta = page.evaluate("() => FigDeck.copySlideImage()")
    page.wait_for_timeout(300)
    check("PNG 클립보드 복사 3200×1800", meta["width"] == 3200 and meta["height"] == 1800, meta)

    # .pptx 병합
    merge_path = os.path.join(OUT, "live-merge-source.pptx")
    urllib.request.urlretrieve(SAMPLE, merge_path)
    n0 = page.evaluate("FigDeck.getDoc().slides.length")
    page.set_input_files("[data-testid=file-merge-pptx]", merge_path)
    page.wait_for_timeout(2500)
    n1 = page.evaluate("FigDeck.getDoc().slides.length")
    check("pptx 병합 Import", n1 > n0, f"{n0} → {n1}")

    # ── 4차: Google Slides 양방향 · PWA file_handlers · 로컬 브리지 안내 ──
    manifest = page.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
    fh = (manifest.get("file_handlers") or [{}])[0]
    check("manifest file_handlers (.pptx/.figdeck.json)",
          ".pptx" in json.dumps(fh) and "figdeck.json" in json.dumps(fh), str(fh)[:120])
    check("FigDeck 2.8.0", page.evaluate("FigDeck.version") == "2.8.0", page.evaluate("FigDeck.version"))
    check("찾기·자료함·보고서 모듈 로드",
          page.evaluate("typeof FD.findReplace === 'object' && typeof FD.library === 'object' && typeof FD.report === 'object'"))
    page.keyboard.press("Control+h")
    try:
        page.wait_for_selector("[data-testid=find-modal]", state="visible", timeout=5000)
        find_ok = True
    except Exception:  # noqa: BLE001
        find_ok = False
    check("찾기 Ctrl+H", find_ok)
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check("자료함 버튼", page.locator("[data-testid=btn-library]").count() == 1)

    live_pptx = base64.b64decode(page.evaluate("""async () => {
        const blob = await FigDeck.buildPptxBlob();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }"""))
    rows = [{"id": "live1", "name": "라이브 검증", "modifiedTime": "2026-11-30T00:00:00.000Z",
             "webViewLink": "https://docs.google.com/presentation/d/live1/edit"}]
    gis = """
window.google = { accounts: { oauth2: { initTokenClient: function (cfg) {
  return { requestAccessToken: function () { setTimeout(function () {
    cfg.callback({ access_token: 'ya29.live', expires_in: 3600, scope: cfg.scope }); }, 5); } };
} } } };
"""
    up = {"meta": {}, "count": 0}

    def groute(route):
        url = route.request.url
        method = route.request.method
        if "accounts.google.com" in url:
            return route.fulfill(status=200, content_type="application/javascript", body=gis)
        u = urlparse(url)
        q = parse_qs(u.query)
        if u.path == "/drive/v3/files" and method == "GET":
            if "presentation" in q.get("q", [""])[0]:
                return route.fulfill(status=200, content_type="application/json",
                                     body=json.dumps({"files": rows}))
            return route.fulfill(status=200, content_type="application/json", body='{"files": []}')
        if u.path == "/drive/v3/files" and method == "POST":
            return route.fulfill(status=200, content_type="application/json", body='{"id": "lfolder"}')
        if u.path.startswith("/upload/drive/v3/files"):
            post = (route.request.post_data_buffer or b"").decode("utf-8", "replace")
            up["count"] += 1
            marker = "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            if marker in post:
                try:
                    up["meta"] = json.loads(post.split(marker, 1)[1].split("\r\n--", 1)[0])
                except Exception:
                    up["meta"] = {}
            return route.fulfill(status=200, content_type="application/json",
                                body=json.dumps({"id": "live1", "name": "라이브 검증",
                                                 "webViewLink": rows[0]["webViewLink"]}))
        if u.path.startswith("/drive/v3/files/") and u.path.endswith("/export"):
            return route.fulfill(status=200,
                                content_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
                                body=live_pptx)
        return route.fulfill(status=404, body="{}")

    page.route("https://accounts.google.com/**", groute)
    page.route("https://www.googleapis.com/**", groute)
    page.click("[data-testid=btn-drive]")
    page.wait_for_timeout(300)
    if not page.locator("#drive-client-id").is_visible():
        page.click("#drive-advanced > summary")
        page.wait_for_timeout(200)
    page.fill("#drive-client-id", "1234-live.apps.googleusercontent.com")
    page.click("[data-testid=drive-save-client]")
    page.wait_for_timeout(300)
    page.click("[data-testid=drive-connect]")
    page.wait_for_function("() => FigDeck.gdrive.status().connected", timeout=20000)
    page.click("[data-testid=drive-slides-export]")
    page.wait_for_function("() => FigDeck.gdrive.lastExport() !== null", timeout=60000)
    exp = page.evaluate("FigDeck.gdrive.lastExport()")
    check("Google Slides 변환 업로드 mimeType",
          up["meta"].get("mimeType") == "application/vnd.google-apps.presentation", str(up["meta"])[:120])
    check("Google Slides 열기 링크", exp.get("webViewLink") == rows[0]["webViewLink"], exp)
    page.wait_for_function("() => document.querySelectorAll('#drive-slides-list .drive-row').length > 0", timeout=20000)
    n_slides = page.evaluate("FigDeck.getDoc().slides.length")
    page.click("[data-testid=drive-slide-merge]")
    page.wait_for_function(f"() => FigDeck.getDoc().slides.length > {n_slides}", timeout=60000)
    check("Google Slides 병합", page.evaluate("FigDeck.getDoc().slides.length") > n_slides,
          f"{n_slides} → {page.evaluate('FigDeck.getDoc().slides.length')}")
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)

    # 로컬 브리지: 기본 포트에 서버가 없으면 실행 명령 안내 모달
    page.click("[data-testid=btn-export-menu]")
    page.wait_for_timeout(250)
    page.click("[data-testid=btn-export-open-local]")
    page.wait_for_timeout(2500)
    help_open = page.evaluate("!document.getElementById('local-modal').hidden")
    cmd = page.locator("[data-testid=local-modal] #local-cmd").inner_text()
    check("로컬 브리지 미연결 안내", help_open and "python3 local/server.py" in cmd, cmd)
    page.click("#local-close")


    # ── 2.8: 한 장만 PowerPoint 왕복 — 1장 추출 · 교체 · 우클릭 메뉴 · 슬라이드 바 버튼 ──
    ctx8 = b.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    p8 = ctx8.new_page()
    err8 = []
    p8.on("pageerror", lambda e: err8.append("pageerror(2.8): " + str(e)))
    p8.goto(URL + "?v=28", wait_until="domcontentloaded", timeout=60000)
    p8.wait_for_selector("body[data-ready='1']", timeout=60000)
    p8.wait_for_timeout(600)
    check("라이브 2.8 버전", p8.evaluate("FigDeck.version") == "2.8.0", p8.evaluate("FigDeck.version"))
    check("slideIO API 로드", p8.evaluate("typeof FigDeck.slideIO === 'object' && typeof FD.slideActions === 'object'"))
    check("편집 상태 모달 마크업", p8.locator("[data-testid=slide-edit-modal]").count() == 1
          and p8.locator("[data-testid=slide-edit-badge]").count() == 1)

    p8.set_input_files("[data-testid=file-open-pptx]", local_sample)
    p8.wait_for_function("() => FigDeck.getDoc().slides.length === 3 && !!FigDeck.getDoc().slides[0].passthrough",
                         timeout=60000)
    p8.wait_for_timeout(400)
    one = p8.evaluate("FigDeck.slideIO.single(0)")
    one_path = os.path.join(OUT, "live-slide-1.pptx")
    with open(one_path, "wb") as fh:
        fh.write(base64.b64decode(one["b64"]))
    z1 = zipfile.ZipFile(one_path)
    zs = zipfile.ZipFile(local_sample)
    z1_slides = [n for n in z1.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml")]
    zs_slides = sorted(n for n in zs.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    check("1장 추출 파일명", one["name"].endswith("-slide-1.pptx"), one["name"])
    check("1장 추출 preserved", one["preserved"] is True, one["summary"])
    check("1장 추출 = 원본 slide1 바이트", len(z1_slides) == 1 and z1.read(z1_slides[0]) == zs.read(zs_slides[0]),
          z1_slides)

    # 우클릭 메뉴 + 슬라이드 바 버튼
    item = p8.locator('[data-testid="slide-item-1"]').bounding_box()
    p8.mouse.click(item["x"] + 25, item["y"] + 25, button="right")
    p8.wait_for_timeout(350)
    labels8 = p8.evaluate("FigDeck.contextMenu.labels()")
    check("슬라이드 우클릭 — PowerPoint 왕복 3항목",
          all(k in labels8 for k in ["PowerPoint에서 이 슬라이드 편집", "이 슬라이드만 .pptx 내보내기",
                                     "이 슬라이드 교체 (.pptx)"]), labels8[:8])
    p8.screenshot(path=os.path.join(OUT, "live-28-menu.png"))
    p8.keyboard.press("Escape")
    p8.click("[data-testid=btn-slide-pptx-edit]")
    p8.wait_for_timeout(2600)
    check("슬라이드 바 PowerPoint 버튼 → 브리지 안내", p8.evaluate("!document.getElementById('local-modal').hidden"))
    p8.click("#local-close")
    p8.wait_for_timeout(200)

    # 같은 1장으로 교체 — 새 아카이브가 묶이고 전체 덱 내보내기에서 원본 그대로 유지되는지
    res8 = p8.evaluate("async (b64) => await FigDeck.slideIO.replaceFromBase64(0, b64, 'live-slide-1.pptx')", one["b64"])
    p8.wait_for_timeout(500)
    check("1장 교체 → 미수정 판정", res8.get("passthrough") is True and
          p8.evaluate("FigDeck.passthrough.list()[0].unmodified") is True, res8.get("passthrough"))
    pkg8 = p8.evaluate("""async () => {
        const res = await FigDeck.buildPptxPackage();
        const buf = new Uint8Array(await res.blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return { b64: btoa(s), summary: res.summary };
    }""")
    pkg_path = os.path.join(OUT, "live-28-deck.pptx")
    with open(pkg_path, "wb") as fh:
        fh.write(base64.b64decode(pkg8["b64"]))
    zp = zipfile.ZipFile(pkg_path)
    zp_slides = sorted(n for n in zp.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    check("교체 뒤 전체 덱 — 3장 모두 원본 바이트",
          len(zp_slides) == 3 and all(zp.read(b) == zs.read(a) for a, b in zip(zs_slides, zp_slides)),
          [pkg8["summary"].get("preserved")])
    print("2.8 console errors:", err8[-3:] if err8 else [])
    ctx8.close()
    print("live console errors:", errs[-3:] if errs else [])
    print("\n라이브 3차 검증:", "모두 통과" if not fails else f"{len(fails)}개 실패 → {fails}")
    ctx.close()
    b.close()
    if fails:
        sys.exit(1)
