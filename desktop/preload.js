/* XynxPPT 데스크톱 — preload (contextIsolation: true, sandbox: true)
 *
 * 페이지에는 딱 필요한 것만 넘깁니다.
 *   window.xynxDesktop = {
 *     isDesktop, platform, version, bridgeBase, bridgeToken, libraryDir,
 *     onOpenFile(fn), onCommand(fn), onLibraryChanged(fn),
 *     pickOpenFiles(), pickLibraryFolder(), info(), openAppFolder(), openLibraryFolder()
 *   }
 * 웹의 js/desktop.js 가 이 객체를 보고 파일 열기·메뉴 명령을 연결하고,
 * js/local.js 가 bridgeBase·bridgeToken 으로 내장 브리지를 자동 사용합니다.
 */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let config = {
  bridgeBase: '', bridgeToken: '', version: '', platform: process.platform,
  libraryDir: '', userDataDir: ''
};
try {
  const fromMain = ipcRenderer.sendSync('xynx:config');
  if (fromMain && typeof fromMain === 'object') config = Object.assign(config, fromMain);
} catch (e) { /* 개발 중 메인이 아직 준비되지 않은 경우 — 페이지는 데스크톱 없이도 동작 */ }

const fileHandlers = [];
const commandHandlers = [];
const libraryHandlers = [];

ipcRenderer.on('xynx:open-file', (event, payload) => {
  for (const fn of fileHandlers) {
    try { fn(payload); } catch (e) { console.error('open-file handler', e); }
  }
});
ipcRenderer.on('xynx:command', (event, command) => {
  for (const fn of commandHandlers) {
    try { fn(command); } catch (e) { console.error('command handler', e); }
  }
});
ipcRenderer.on('xynx:library-changed', (event, info) => {
  for (const fn of libraryHandlers) {
    try { fn(info); } catch (e) { console.error('library handler', e); }
  }
});

function add(list, fn) {
  if (typeof fn === 'function') list.push(fn);
}

// Native-path association is granted only for a real user drop. The page never
// receives a generic API that opens an arbitrary filesystem path.
window.addEventListener('drop', (event) => {
  if (!config.workspaceVersion || !event.isTrusted || !webUtils || event.target?.closest?.('.slide-item, .slide-cell')) return;
  const file = event.dataTransfer?.files?.[0];
  if (!file || !/\.pptx$/i.test(file.name)) return;
  const filename = webUtils.getPathForFile(file);
  if (!filename) return;
  event.preventDefault(); event.stopImmediatePropagation();
  const hint = document.getElementById('drop-hint'); if (hint) hint.hidden = true;
  ipcRenderer.invoke('xynx:open-native-drop', filename).then((payload) => {
    if (payload) for (const fn of fileHandlers) fn(payload);
  }).catch(() => {});
}, true);

contextBridge.exposeInMainWorld('xynxDesktop', {
  isDesktop: true,
  workspaceVersion: config.workspaceVersion || 0,
  oneSlide: config.oneSlideVersion ? Object.freeze({
    status:()=>ipcRenderer.invoke('xynx:one-slide-status'),
    pick:()=>ipcRenderer.invoke('xynx:one-slide-pick'),
    prepare:(page)=>ipcRenderer.invoke('xynx:one-slide-prepare',page),
    launch:()=>ipcRenderer.invoke('xynx:one-slide-launch'),
    check:()=>ipcRenderer.invoke('xynx:one-slide-check'),
    export:()=>ipcRenderer.invoke('xynx:one-slide-export')
  }) : null,
  platform: config.platform,
  version: config.version,
  bridgeBase: config.bridgeBase,
  bridgeToken: config.bridgeToken,
  libraryDir: config.libraryDir,
  userDataDir: config.userDataDir,

  onOpenFile: (fn) => add(fileHandlers, fn),
  onCommand: (fn) => add(commandHandlers, fn),
  onLibraryChanged: (fn) => add(libraryHandlers, fn),

  pickOpenFiles: () => ipcRenderer.invoke('xynx:pick-open-files'),
  pickLibraryFolder: () => ipcRenderer.invoke('xynx:pick-library-folder'),
  info: () => ipcRenderer.invoke('xynx:info'),
  openAppFolder: () => ipcRenderer.invoke('xynx:open-app-folder'),
  openLibraryFolder: () => ipcRenderer.invoke('xynx:open-library-folder')
});
