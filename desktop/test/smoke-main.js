/* 헤드리스 스모크 — 실제 Electron 창에서 내장 브리지·웹 앱·파일 열기가 붙는지 확인합니다.
 *
 *   xvfb-run -a npx electron test/smoke-main.js      (Linux, 화면이 없을 때)
 *   npx electron test/smoke-main.js                  (macOS·Windows CI)
 *
 * 성공하면 마지막 줄에 `SMOKE-OK {json}` 을 찍고 종료 코드 0 으로 끝납니다.
 */
'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { createBridge } = require('../bridge-core');
const { makePptx } = require('./fixtures');

app.commandLine.appendSwitch('disable-gpu');
app.disableHardwareAcceleration();

const RESULT_PREFIX = 'SMOKE-OK ';
const FAIL_PREFIX = 'SMOKE-FAIL ';

function fail(err) {
  console.log(FAIL_PREFIX + JSON.stringify({ error: String(err && err.stack || err) }));
  app.exit(1);
}

async function run() {
  await app.whenReady();
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'xynx-smoke-'));
  const libraryDir = path.join(tmp, 'library');
  await fsp.mkdir(libraryDir, { recursive: true });
  await fsp.writeFile(path.join(libraryDir, '보고서.pptx'), await makePptx([
    { title: '스모크 표', table: [['항목', '값']], body: '본문' }
  ]));

  const bridge = await createBridge({
    webRoot: path.join(__dirname, '..', '..', 'web'),
    workRoot: tmp,
    openDir: path.join(tmp, 'opened'),
    editDir: path.join(tmp, 'edit'),
    libraryDir,
    launch: async () => ({ launched: false, reason: 'smoke' })
  });

  ipcMain.on('xynx:config', (event) => {
    event.returnValue = {
      bridgeBase: bridge.origin,
      bridgeToken: bridge.token,
      version: bridge.version,
      platform: process.platform,
      libraryDir,
      userDataDir: tmp
    };
  });

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 820,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  const errors = [];
  win.webContents.on('console-message', (event, level, message, line, source) => {
    errors.push(`[${level}] ${String(message).slice(0, 400)} (${source}:${line})`);
  });
  win.webContents.on('render-process-gone', (event, details) => {
    errors.push('render-process-gone ' + JSON.stringify(details));
  });
  win.webContents.on('did-fail-load', (event, code, desc, url) => {
    errors.push('did-fail-load ' + code + ' ' + desc + ' ' + url);
  });

  await win.loadURL(bridge.origin + '/index.html');
  const url = win.webContents.getURL();

  const deckB64 = (await makePptx([{ title: '불러온 덱', body: '파일 열기 확인' }])).toString('base64');

  const result = await win.webContents.executeJavaScript(`(async () => {
    const out = { errors: [] };
    out.bootError = window.__xynxBootError || '';
    const t0 = Date.now();
    while (!window.FigDeck && Date.now() - t0 < 8000) await new Promise(r => setTimeout(r, 100));
    out.figDeck = !!window.FigDeck;
    out.ready = document.body.dataset.ready === '1';
    out.title = document.title;
    out.url = location.href;
    out.htmlHead = document.documentElement ? document.documentElement.outerHTML.slice(0, 300) : 'no document';
    if (!window.FigDeck) return out;
    out.desktop = !!(window.xynxDesktop && window.xynxDesktop.isDesktop);
    out.bridgeBase = window.xynxDesktop && window.xynxDesktop.bridgeBase;
    out.hasToken = !!(window.xynxDesktop && window.xynxDesktop.bridgeToken);
    try {
      out.health = await FD.localBridge.probe();
      out.connected = FD.localBridge.isConnected();
    } catch (e) { out.probeError = String(e && e.message || e); }
    out.localBase = FD.localBridge.base;
    out.modalUsesDesktop = !document.getElementById('local-desktop-note').hidden;

    try {
      await FD.library.bridgeConnect({ quiet: true });
      out.libraryOn = FD.library.status().bridge.on;
      out.libraryItems = FD.library.status().bridge.items;
      /* 데스크톱 raw 경로: 검색 결과 id 로 실제 삽입까지 */
      const lb = FD.localBridge;
      const found = await fetch(lb.base + '/library/search?q=', { headers: lb.headers() }).then(r => r.json());
      const first = (found.items || [])[0];
      if (first) {
        const before = window.FigDeck.getDoc().slides.length;
        await FD.library.insert(first.id);
        out.insert = { title: first.title, before: before, after: window.FigDeck.getDoc().slides.length };
      }
    } catch (e) { out.libraryError = String(e && e.message || e); }

    try {
      const r = await FD.localBridge.openPptx();
      out.openPptx = { path: r.path, filename: r.filename, bytes: r.bytes, launch: r.launch };
    } catch (e) { out.openPptxError = String(e && e.message || e); }

    try {
      const bin = atob('${deckB64}');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const res = await window.FigDeck.openFileBuffer(bytes.buffer, 'smoke.pptx');
      out.opened = !!res;
      out.openedSlides = window.FigDeck.getDoc().slides.length;
    } catch (e) { out.openError = String(e && e.message || e); }

    /* 한 장 왕복 — PowerPoint 가 연 세션 파일 경로를 Node 쪽에 알려 준다 */
    try {
      await FD.localBridge.startSlideEdit(0);
      out.editStarted = !!FD.localBridge.edit;
      out.editPath = FD.localBridge.edit && FD.localBridge.edit.path;
      out.editSessionId = FD.localBridge.edit && FD.localBridge.edit.sessionId;
    } catch (e) { out.editError = String(e && e.message || e); }
    return out;
  })()`);

  /* ── 한 장 왕복: PowerPoint 저장을 흉내내 세션 파일을 바꾸고 웹이 가져오는지 확인 ── */
  let roundTrip = { attempted: false };
  if (result.editStarted && result.editPath) {
    roundTrip.attempted = true;
    /* 실제 덱(저장소 sample-deck.pptx)을 'PowerPoint에서 저장한 파일'로 쓴다 */
    const saved = await fsp.readFile(path.join(__dirname, '..', '..', 'sample-deck.pptx'));
    await fsp.writeFile(result.editPath, saved);
    const deadline = Date.now() + 12000;
    let state = null;
    while (Date.now() < deadline) {
      state = await win.webContents.executeJavaScript(`(() => {
        const e = FD.localBridge.edit;
        const texts = [];
        (FD.model.doc.slides[0].elements || []).forEach(function walk(el) {
          if (el.text) texts.push(el.text);
          (el.children || []).forEach(walk);
        });
        return { status: e && e.status, stopped: !!(e && e.stopped), error: (e && e.error) || '',
                 elements: (FD.model.doc.slides[0].elements || []).length,
                 texts: texts, slideText: FD.model.doc.slides[0].name || '' };
      })()`);
      if (state && state.status === 'done') break;
      await new Promise((r) => setTimeout(r, 400));
    }
    roundTrip.state = state;
    roundTrip.fileRemoved = !fs.existsSync(path.dirname(result.editPath));
    roundTrip.ok = !!(state && state.status === 'done' && state.stopped &&
      state.elements > 0 && state.texts.join(' ').includes('피그마') && roundTrip.fileRemoved);
  }
  result.roundTrip = roundTrip;

  /* ── OS에서 더블클릭/드래그로 넘긴 파일이 창에 들어오는지 (preload → desktop.js → importer) ── */
  const osDeck = await fsp.readFile(path.join(__dirname, '..', '..', 'sample-deck.pptx'));
  win.webContents.send('xynx:open-file', {
    name: 'os-open.pptx',
    data: osDeck.buffer.slice(osDeck.byteOffset, osDeck.byteOffset + osDeck.byteLength)
  });
  let osState = null;
  const osDeadline = Date.now() + 12000;
  while (Date.now() < osDeadline) {
    osState = await win.webContents.executeJavaScript(`(() => {
      const texts = [];
      (FD.model.doc.slides[0].elements || []).forEach(function walk(el) {
        if (el.text) texts.push(el.text);
        (el.children || []).forEach(walk);
      });
      return { slides: FD.model.doc.slides.length, texts: texts };
    })()`);
    if (osState && osState.slides === 3 && osState.texts.join(' ').includes('피그마')) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  osState = osState || {};
  result.osOpen = {
    slides: osState.slides,
    texts: osState.texts,
    ok: !!(osState.slides === 3 && (osState.texts || []).join(' ').includes('피그마'))
  };

  result.openPptxSaved = !!(result.openPptx && fs.existsSync(result.openPptx.path) &&
    fs.statSync(result.openPptx.path).size > 0 &&
    fs.readFileSync(result.openPptx.path).subarray(0, 2).toString() === 'PK');

  const ok = result.figDeck && result.ready && result.desktop && result.connected &&
    result.health && result.health.desktop === true &&
    result.libraryOn && result.libraryItems >= 1 &&
    result.insert && result.insert.after === result.insert.before + 1 &&
    result.opened && result.openedSlides === 1 && result.modalUsesDesktop &&
    result.openPptxSaved && result.osOpen && result.osOpen.ok &&
    roundTrip.ok !== false;
  result.ok = ok;
  result.consoleErrors = errors;
  result.loadedUrl = url;
  result.libraryDir = libraryDir;
  result.bridge = bridge.origin;

  await bridge.close();
  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  console.log((ok ? RESULT_PREFIX : FAIL_PREFIX) + JSON.stringify(result));
  app.exit(ok ? 0 : 1);
}

run().catch(fail);
