/* XynxPPT 데스크톱 — Electron 메인 프로세스
 *
 * 1) 내장 브리지(bridge-core.js)를 먼저 띄우고
 * 2) 그 출처(http://127.0.0.1:<port>)로 web/ 을 불러옵니다 — 그래서 웹은 같은 출처의 브리지를
 *    별도 토큰 입력·Python 실행 없이 씁니다 (preload 가 bridgeBase·bridgeToken 을 넘깁니다).
 * 3) .pptx / .figdeck.json 더블클릭·드래그로 연 파일을 창에 전달합니다.
 */
'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { createBridge, VERSION } = require('./bridge-core');
const { prepareService, bindOneSlideIPC } = require('./native-one-slide');
const { loadSettings, saveSettings } = require('./settings');

const APP_ID = 'app.xynxppt.desktop';
const OPENABLE = /\.(pptx|json)$/i;

let mainWindow = null;
let bridge = null;
let settings = { libraryDir: '', lastOpenDir: '' };
let pendingFiles = [];
let quitting = false;

const userData = () => app.getPath('userData');
const defaultLibraryDir = () => path.join(userData(), 'library');

function webRoot() {
  const bundled = path.join(__dirname, 'web');
  if (fs.existsSync(path.join(bundled, 'index.html'))) return bundled;
  return path.join(__dirname, '..', 'web');
}

function log(...args) {
  if (process.env.XYNX_DESKTOP_DEBUG) console.log('[xynxppt]', ...args);
}

/* ───────────────────────────── 열 파일 ───────────────────────────── */

function fileFromArgv(argv) {
  const out = [];
  for (const arg of argv || []) {
    if (!arg || arg.startsWith('-')) continue;
    if (!OPENABLE.test(arg)) continue;
    try {
      if (fs.statSync(arg).isFile()) out.push(path.resolve(arg));
    } catch (e) { /* 실행 인자에 파일이 아닌 값이 섞일 수 있다 */ }
  }
  return out;
}

async function readOpenFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  try {
    if (ext === '.pptx') {
      const source = await bridge.workspace.registerFile(filePath,{editorBudget:true});
      return { name: source.name, archiveId: source.id };
    }
    if (ext === '.json') {
      const text = await fsp.readFile(filePath, 'utf8');
      return { name: path.basename(filePath), path: filePath, text };
    }
  } catch (e) {
    dialog.showErrorBox('파일을 열 수 없습니다', String(e && e.message || e));
  }
  return null;
}

async function deliverPendingFiles() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const list = pendingFiles.slice();
  pendingFiles = [];
  for (const file of list) {
    const payload = await readOpenFile(file);
    if (payload) mainWindow.webContents.send('xynx:open-file', payload);
  }
}

function queueFiles(paths) {
  if (!paths || !paths.length) return;
  pendingFiles.push(...paths);
  if (mainWindow && !mainWindow.webContents.isLoading()) deliverPendingFiles();
}

/* ───────────────────────────── 메뉴 ───────────────────────────── */

function sendCommand(command) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('xynx:command', command);
}

async function chooseLibraryFolder() {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '슬라이드 자료함 폴더 선택',
    defaultPath: settings.libraryDir || defaultLibraryDir(),
    properties: ['openDirectory', 'createDirectory']
  });
  if (res.canceled || !res.filePaths.length) return null;
  settings = await saveSettings(userData(), { libraryDir: res.filePaths[0] });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('xynx:library-changed', { dir: settings.libraryDir });
  }
  return settings.libraryDir;
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [];

  if (isMac) {
    template.push({
      label: app.name,
      submenu: [
        { role: 'about', label: 'XynxPPT 정보' },
        { type: 'separator' },
        { role: 'hide', label: 'XynxPPT 가리기' },
        { role: 'hideOthers', label: '다른 앱 가리기' },
        { role: 'unhide', label: '모두 보기' },
        { type: 'separator' },
        { role: 'quit', label: 'XynxPPT 종료' }
      ]
    });
  }

  template.push({
    label: '파일',
    submenu: [
      { label: '열기…', accelerator: 'CmdOrCtrl+O', click: () => sendCommand('open') },
      { label: '큰 PPTX · 한 장만 편집…', click: () => sendCommand('one-slide') },
      { type: 'separator' },
      { label: 'PowerPoint로 열기', click: () => sendCommand('open-pptx') },
      { label: '이 슬라이드를 PowerPoint에서 편집', click: () => sendCommand('edit-slide') },
      { type: 'separator' },
      { label: '자료함 폴더 선택…', click: () => chooseLibraryFolder().catch((e) => log(e)) },
      { label: '자료함 폴더 열기', click: () => openFolder(settings.libraryDir || defaultLibraryDir()) },
      { type: 'separator' },
      isMac ? { role: 'close', label: '창 닫기' } : { role: 'quit', label: '종료' }
    ]
  });

  /* macOS 는 메뉴 역할이 있어야 ⌘C·⌘V 가 텍스트 필드에서 동작합니다.
     실행 취소·다시 실행은 웹 앱이 직접 처리하므로 메뉴에 넣지 않습니다(가로채면 앱 기록이 깨집니다). */
  if (isMac) {
    template.push({
      label: '편집',
      submenu: [
        { role: 'cut', label: '오려두기' },
        { role: 'copy', label: '복사' },
        { role: 'paste', label: '붙여넣기' },
        { role: 'selectAll', label: '전체 선택' }
      ]
    });
  }

  template.push({
    label: '보기',
    submenu: [
      { role: 'reload', label: '새로 고침' },
      { role: 'toggleDevTools', label: '개발자 도구' },
      { type: 'separator' },
      { role: 'resetZoom', label: '실제 크기' },
      { role: 'zoomIn', label: '확대' },
      { role: 'zoomOut', label: '축소' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: '전체 화면' }
    ]
  });

  template.push({
    label: '창',
    submenu: [
      { role: 'minimize', label: '최소화' },
      isMac ? { role: 'zoom', label: '확대/복원' } : { role: 'close', label: '닫기' }
    ]
  });

  template.push({
    label: '도움말',
    submenu: [
      { label: '앱 데이터 폴더 열기', click: () => openFolder(userData()) },
      { label: '저장한 .pptx 폴더 열기', click: () => openFolder(bridge ? bridge.openDir : userData()) },
      { type: 'separator' },
      {
        label: '정보',
        click: () => dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: 'XynxPPT',
          message: 'XynxPPT ' + VERSION + ' (데스크톱)',
          detail: '웹 에디터 web/ 을 그대로 담고, PowerPoint 왕복 편집·바로 열기·자료함 스캔을 앱 안에서 처리합니다.\n' +
            (bridge ? '내장 브리지: ' + bridge.origin + '\n' : '') +
            '자료함: ' + (settings.libraryDir || defaultLibraryDir())
        })
      }
    ]
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function openFolder(dir) {
  if (!dir) return;
  try { await fsp.mkdir(dir, { recursive: true }); } catch (e) { /* 없으면 새로 만들 뿐 */ }
  const err = await shell.openPath(dir);
  if (err) dialog.showErrorBox('폴더를 열 수 없습니다', err);
}

/* ───────────────────────────── 창 ───────────────────────────── */

async function createWindow() {
  const bounds = settings.windowBounds || {};
  mainWindow = new BrowserWindow({
    width: Math.max(1024, bounds.width || 1440),
    height: Math.max(700, bounds.height || 900),
    x: bounds.x, y: bounds.y,
    minWidth: 960, minHeight: 620,
    show: false,
    backgroundColor: '#0b0d12',
    title: 'XynxPPT',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    deliverPendingFiles();
  });

  let exitConfirmed = false, checkingExit = false;
  mainWindow.on('close', (event) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (exitConfirmed) { saveSettings(userData(), { windowBounds: mainWindow.getBounds() }).catch(() => {}); return; }
    event.preventDefault();
    if (checkingExit) return;
    checkingExit = true;
    const win = mainWindow;
    const save = win.webContents.executeJavaScript(`(async()=>{
      const m=window.FD&&window.FD.model;
      if(!m||['saved','read-error','idle'].includes(m.saveState))return true;
      return (await m.saveNow())?.status==='saved';
    })()`).catch(() => false);
    let timeout;
    Promise.race([save, new Promise(resolve => { timeout = setTimeout(() => resolve(false), 20000); })]).then(async (ok) => {
      if (win.isDestroyed()) return;
      if (!ok) {
        const choice = await dialog.showMessageBox(win, { type:'warning', buttons:['돌아가기','저장하지 않고 닫기'], defaultId:0, cancelId:0,
          message:'마지막 변경을 저장했는지 확인하지 못했습니다.', detail:'돌아가서 프로젝트를 저장하거나 복구 사본을 확인할 수 있습니다.' });
        if (choice.response !== 1) { quitting = false; return; }
      }
      exitConfirmed = true; win.close(); if (quitting) app.quit();
    }).catch(() => { quitting = false; }).finally(() => { clearTimeout(timeout); checkingExit = false; });
  });

  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!bridge || new URL(url).origin !== bridge.origin) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(bridge.origin + '/index.html');
  if (process.env.XYNX_DESKTOP_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
}

/* ───────────────────────────── 부팅 ───────────────────────────── */

async function boot() {
  settings = await loadSettings(userData());
  const libraryDir = settings.libraryDir || defaultLibraryDir();
  try { await fsp.mkdir(libraryDir, { recursive: true }); } catch (e) { log('library mkdir', e); }
  if (!settings.libraryDir) settings = await saveSettings(userData(), { libraryDir });

  bridge = await createBridge({
    webRoot: webRoot(),
    workRoot: userData(),
    openDir: path.join(userData(), 'opened'),
    editDir: path.join(userData(), 'edit-sessions'),
    libraryDir: () => settings.libraryDir || defaultLibraryDir(),
    noLaunch: !app.isPackaged && process.env.XYNX_DESKTOP_NO_LAUNCH==='1',
    launch: async (file) => {
      const err = await shell.openPath(file);
      return err ? { launched: false, reason: err } : { launched: true, method: 'openPath' };
    },
    version: VERSION,
    platform: process.platform
  });
  log('bridge', bridge.origin);

  function trustedEditor(event) {
    try { return event.sender === mainWindow?.webContents && event.senderFrame?.routingId===event.sender.mainFrame?.routingId && event.senderFrame?.processId===event.sender.mainFrame?.processId && new URL(event.senderFrame.url).origin === bridge.origin; }
    catch (_) { return false; }
  }
  const handler = (name,fn) => ipcMain.handle(name,(event,...args)=>{
    if(!trustedEditor(event))throw new Error('내장 편집기에서만 요청할 수 있습니다');
    return fn(...args);
  });

  const oneSlide=await prepareService(userData());
  bindOneSlideIPC({handler,service:oneSlide,dialog,window:()=>mainWindow,
    launch:(file)=>!app.isPackaged && process.env.XYNX_DESKTOP_NO_LAUNCH==='1'?'실행하지 않는 모드입니다.':shell.openPath(file)});

  ipcMain.on('xynx:config', (event) => {
    if(!trustedEditor(event)){event.returnValue=null;return;}
    event.returnValue = {
      workspaceVersion: 1, oneSlideVersion: 1, bridgeBase: bridge.origin,
      bridgeToken: bridge.token,
      version: VERSION,
      platform: process.platform,
      libraryDir: settings.libraryDir || defaultLibraryDir(),
      userDataDir: userData()
    };
  });

  handler('xynx:info', () => ({
    version: VERSION, platform: process.platform, bridgeBase: bridge.origin,
    openDir: bridge.openDir, editDir: bridge.editDir,
    libraryDir: settings.libraryDir || defaultLibraryDir(), userDataDir: userData()
  }));

  handler('xynx:pick-open-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '열기',
      defaultPath: settings.lastOpenDir || app.getPath('documents'),
      filters: [
        { name: 'XynxPPT / PowerPoint', extensions: ['pptx', 'json'] },
        { name: 'PowerPoint', extensions: ['pptx'] },
        { name: 'XynxPPT JSON', extensions: ['json'] }
      ],
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled || !res.filePaths.length) return [];
    settings = await saveSettings(userData(), { lastOpenDir: path.dirname(res.filePaths[0]) });
    const out = [];
    for (const file of res.filePaths) {
      const payload = await readOpenFile(file);
      if (payload) out.push(payload);
    }
    return out;
  });

  handler('xynx:pick-library-folder', () => chooseLibraryFolder());
  handler('xynx:open-native-drop', (filename) => {
    if(typeof filename !== 'string' || !path.isAbsolute(filename) || !/\.pptx$/i.test(filename)) return null;
    return readOpenFile(filename);
  });
  handler('xynx:open-app-folder', () => openFolder(userData()));
  handler('xynx:open-library-folder', () => openFolder(settings.libraryDir || defaultLibraryDir()));

  /* 클립보드는 웹 에디터의 슬라이드 복사·붙여넣기에 필요 — 나머지 권한은 막는다 */
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write']);
    callback(allowed.has(permission));
  });

  buildMenu();
  await createWindow();

  /* 패키징된 앱 자체 점검 — `XynxPPT --selftest` (CI·문제 진단용) */
  if (process.argv.includes('--selftest') || process.env.XYNX_DESKTOP_SELFTEST) {
    const result = await mainWindow.webContents.executeJavaScript(`(async () => {
      const t0 = Date.now();
      while (!window.FigDeck && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
      const out = { figDeck: !!window.FigDeck, desktop: !!window.xynxDesktop };
      if (!window.FigDeck) return out;
      try {
        out.health = await FD.localBridge.probe();
        out.connected = FD.localBridge.isConnected();
      } catch (e) { out.error = String(e && e.message || e); }
      return out;
    })()`);
    result.ok = !!(result.figDeck && result.desktop && result.connected && result.health && result.health.desktop);
    console.log('SELFTEST ' + JSON.stringify(result));
    const closed = bridge;
    bridge = null;
    await closed.close().catch(() => {});
    app.exit(result.ok ? 0 : 1);
    return;
  }

  if (process.argv.length > 1) queueFiles(fileFromArgv(process.argv.slice(1)));
}

app.setAppUserModelId(APP_ID);

/* 화면 없는 환경(CI·원격 셸)에서 --headless 로 띄울 때는 GPU 없이 그린다 */
if (process.argv.includes('--headless') || process.env.XYNX_DESKTOP_HEADLESS) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', (event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    queueFiles(fileFromArgv(argv.slice(1)));
  });

  /* macOS: Finder 에서 .pptx 더블클릭 → open-file (창이 없을 때도 온다) */
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (OPENABLE.test(filePath)) queueFiles([filePath]);
  });

  app.whenReady().then(boot).catch((err) => {
    dialog.showErrorBox('XynxPPT를 시작할 수 없습니다', String(err && err.stack || err));
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow().catch((e) => log(e));
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => { quitting = true; });

  app.on('will-quit', (event) => {
    if (!bridge) return;
    event.preventDefault();
    const b = bridge;
    bridge = null;
    b.close().catch(() => {}).then(() => app.exit(0));
  });

  process.on('uncaughtException', (err) => {
    log('uncaught', err);
    if (!quitting) dialog.showErrorBox('오류', String(err && err.message || err));
  });
}
