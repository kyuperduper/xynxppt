/* figdeck — Electron 데스크톱 셸 연결
 *
 * window.xynxDesktop(preload) 이 있을 때만 동작합니다. 하는 일:
 *   · OS에서 더블클릭한 .pptx / .figdeck.json 을 앱 창에서 열기
 *   · 앱 메뉴(파일 > 열기 / PowerPoint로 열기 / 이 슬라이드 편집) 명령 연결
 *   · 내장 브리지 안내 문구로 'PowerPoint 앱으로 열기' 창을 데스크톱용으로 바꾸기
 *   · 시작할 때 자료함 브리지를 조용히 연결
 * 브라우저(웹 배포)에서는 이 파일이 아무 일도 하지 않습니다.
 */
(function () {
  'use strict';

  var desktop = window.xynxDesktop;
  if (!desktop) return;

  var pending = [];
  var booted = false;
  var opening = Promise.resolve();

  function whenReady(fn) {
    if (booted || window.FigDeck) { booted = true; return fn(); }
    document.addEventListener('figdeck:ready', function () { booted = true; fn(); }, { once: true });
  }

  function toast(message, bad) {
    if (window.FD && FD.toast) FD.toast(message, bad);
  }

  /* ── 파일 열기 ─────────────────────────────────────────────── */

  function openPayload(payload, mode) {
    if (!payload || !payload.name) return;
    whenReady(function () {
      if (payload.archiveId) {
        opening = opening.then(function () { return FD.store.nativeArchive(payload.archiveId, true); }).then(function (blob) {
          return FD.importer.openFile(new File([blob], payload.name), { archiveId: payload.archiveId, mode: mode });
        }).then(function () { FD.view.render(); FD.view.fit(); }).catch(function (e) { toast(e.message || '원본을 열지 못했습니다', true); });
        return;
      }
      var data;
      if (payload.text != null) data = payload.text;
      else if (payload.data != null) data = payload.data instanceof ArrayBuffer ? payload.data : new Uint8Array(payload.data);
      else return;
      window.FigDeck.openFileBuffer(data, payload.name).then(function (res) {
        if (!res) return;
        if (res.kind === 'json') toast(payload.name + ' · ' + ((res.doc && res.doc.slides.length) || 0) + '장');
      }).catch(function (e) {
        toast((e && e.message) || '파일을 열지 못했어요', true);
      });
    });
  }

  function drain() {
    if (!pending.length) return;
    whenReady(function () {
      var list = pending.slice();
      pending.length = 0;
      list.forEach(function(payload){openPayload(payload);});
    });
  }

  if (typeof desktop.onOpenFile === 'function') {
    desktop.onOpenFile(function (payload) { pending.push(payload); drain(); });
  }

  /* ── 메뉴 명령 ─────────────────────────────────────────────── */

  window.FD.desktopOpenFiles = function(mode){
    return desktop.pickOpenFiles().then(function(files){
      (files || []).forEach(function(payload){ openPayload(payload,mode); });
    }).catch(function(e){ toast(e.message || '파일 창을 열지 못했어요',true); });
  };

  function editCurrentSlide() {
    var st = window.FigDeck.getState();
    var at = window.FigDeck.slideIndex(st.currentSlideId);
    return window.FigDeck.localBridge.startSlideEdit(at).then(function (res) {
      toast(res.launch && res.launch.launched ? 'PowerPoint에 편집 파일을 열었어요 — 저장하면 변경을 검토합니다'
        : '편집 파일 준비 완료 · PowerPoint 실행은 확인되지 않았습니다', !(res.launch && res.launch.launched));
    }).catch(function (e) {
      if (!FD.localBridge.isConnected()) FD.localBridge.openHelp();
      toast((e && e.message) || 'PowerPoint 편집을 시작하지 못했어요', true);
    });
  }

  if (typeof desktop.onCommand === 'function') {
    desktop.onCommand(function (command) {
      whenReady(function () {
        if (command === 'open') {
          FD.desktopOpenFiles('replace');
          return;
        }
        if (command === 'open-pptx') {
          FD.localBridge.openFromMenu().catch(function () { /* 안내 모달이 목적 */ });
          return;
        }
        if (command === 'edit-slide') {
          editCurrentSlide();
        }
      });
    });
  }

  /* ── 자료함 ───────────────────────────────────────────────── */

  function connectLibrary(quiet) {
    if (!window.FigDeck.library || !window.FigDeck.library.bridgeConnect) return;
    window.FigDeck.library.bridgeConnect({ quiet: !!quiet }).catch(function () { /* 상태 문구로 안내 */ });
  }

  if (typeof desktop.onLibraryChanged === 'function') {
    desktop.onLibraryChanged(function () { connectLibrary(false); });
  }

  /* ── 안내 문구 ─────────────────────────────────────────────── */

  function decorateHelpModal() {
    var note = document.getElementById('local-desktop-note');
    if (note) note.hidden = false;
    var hide = document.querySelectorAll('[data-desktop-hide]');
    for (var i = 0; i < hide.length; i++) hide[i].hidden = true;

    var base = document.getElementById('local-desktop-base');
    if (base) base.textContent = desktop.bridgeBase || '127.0.0.1';
    if (typeof desktop.info === 'function') {
      desktop.info().then(function (info) {
        var dir = document.getElementById('local-desktop-dir');
        if (dir && info && info.openDir) dir.textContent = info.openDir;
        var lib = document.getElementById('local-desktop-lib');
        if (lib && info && info.libraryDir) lib.textContent = info.libraryDir;
      }).catch(function () { /* 문구는 기본값으로 충분 */ });
    }
    var head = document.querySelector('#local-modal .modal-head i');
    if (head) head.textContent = '앱에 내장된 브리지가 이 컴퓨터의 PowerPoint로 바로 넘깁니다';
  }

  /* ── 시작 ─────────────────────────────────────────────────── */

  whenReady(function () {
    decorateHelpModal();
    /* 앱이 떠 있는 동안 내장 브리지는 항상 살아 있으므로 미리 연결해 둔다 */
    setTimeout(function () { connectLibrary(true); }, 700);
    drain();
  });
})();
