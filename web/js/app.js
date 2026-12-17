/* figdeck — app wiring: toolbar, shortcuts, present mode, boot */
(function (FD) {
  'use strict';

  var present = { open: false, index: 0, showNotes: false };

  function isTyping(e) {
    var t = e.target;
    if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  /* 한 장 .pptx 왕복 테스트/자동화용 — Blob ⇄ base64 */
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '').replace(/^data:[^,]*,/, '')); };
      r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      r.readAsDataURL(blob);
    });
  }

  function base64ToArrayBuffer(b64) {
    var bin = atob(String(b64 || '').replace(/^data:[^,]*,/, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /* ───────────── slides panel ───────────── */
  function bindLeftPanel() {
    document.getElementById('btn-add-slide').addEventListener('click', function () {
      FD.model.addSlide(FD.state.currentSlideId);
      FD.view.render();
      setTimeout(function () { FD.view.fit(); }, 0);
    });
    document.getElementById('btn-dup-slide').addEventListener('click', function () {
      FD.model.duplicateSlide(FD.state.currentSlideId);
      FD.view.render();
    });
    document.getElementById('btn-del-slide').addEventListener('click', function () {
      FD.model.deleteSlide(FD.state.currentSlideId);
      FD.view.render();
    });
    document.getElementById('btn-slide-up').addEventListener('click', function () {
      if (FD.model.moveSlide(FD.state.currentSlideId, -1)) FD.view.render();
    });
    document.getElementById('btn-slide-down').addEventListener('click', function () {
      if (FD.model.moveSlide(FD.state.currentSlideId, 1)) FD.view.render();
    });
    var pptxBtn = document.getElementById('btn-slide-pptx');
    if (pptxBtn) pptxBtn.addEventListener('click', function () { slideActions.editInPowerPoint(FD.state.currentSlideId); });
  }

  /* ───────────── 한 장 PowerPoint 왕복 (내보내기 · 교체 · 브리지 편집) ─────────────
   * 슬라이드 우클릭 메뉴·슬라이드 바 버튼·썸네일에 파일을 떨어뜨리기가 모두 여기로 모입니다.
   *  · exportOne     — 그 장만 .pptx 로 (원본 패스스루가 살아 있으면 원본 OOXML 그대로)
   *  · pickReplace   — .pptx 파일을 골라 그 장을 교체
   *  · editInPowerPoint — 로컬 브리지로 그 장만 PowerPoint에서 열고, 저장하면 자동 반영
   */
  var pendingReplace = { slideId: null };

  var slideActions = {
    index: function (slideId) { return FD.model.indexOfSlide(slideId); },

    exportOne: function (slideId) {
      var at = this.index(slideId);
      if (at < 0) { FD.toast('슬라이드를 찾을 수 없습니다', true); return Promise.resolve(null); }
      FD.model.setCurrentSlide(slideId);
      return FD.exporter.exportSingleSlidePptx(at).catch(function (e) {
        FD.toast('내보내기 실패: ' + ((e && e.message) || e), true);
        return null;
      });
    },

    pickReplace: function (slideId) {
      var at = this.index(slideId);
      if (at < 0) { FD.toast('슬라이드를 찾을 수 없습니다', true); return; }
      var input = document.getElementById('file-replace-slide');
      if (!input) { FD.toast('이 브라우저에서는 파일 선택을 쓸 수 없습니다', true); return; }
      pendingReplace.slideId = slideId;
      input.value = '';
      input.click();
      FD.toast('교체할 .pptx를 고르세요 — 그 파일의 첫 장이 이 슬라이드로 들어갑니다');
    },

    replaceWithFile: function (slideId, file) {
      var at = this.index(slideId);
      if (at < 0) { FD.toast('교체할 슬라이드를 찾을 수 없습니다', true); return Promise.resolve(null); }
      if (!file) return Promise.resolve(null);
      FD.toast('슬라이드 ' + (at + 1) + ' 교체 중…');
      return FD.importer.replaceSlideFromFile(at, file).then(function (r) {
        FD.view.render();
        FD.view.fit();
        var note = r.passthrough ? ' · 원본 그대로 보존' : ' · 원본 보존 없음(웹에서 다시 그림)';
        FD.toast('슬라이드 ' + (r.index + 1) + '을 교체했어요 · 개체 ' + r.elements + note, !r.passthrough);
        return r;
      }).catch(function (e) {
        FD.toast('교체 실패: ' + ((e && e.message) || e), true);
        return null;
      });
    },

    editInPowerPoint: function (slideId) {
      var at = this.index(slideId);
      if (at < 0) { FD.toast('슬라이드를 찾을 수 없습니다', true); return Promise.resolve(null); }
      FD.model.setCurrentSlide(slideId);
      return FD.localBridge.probe().then(function () {
        return FD.localBridge.startSlideEdit(at);
      }).then(function (r) {
        var launched = r && r.launch && r.launch.launched;
        FD.toast(launched ? 'PowerPoint에 편집 파일을 열었어요 — 저장하면 변경을 검토합니다'
          : '편집 파일 준비 완료 · PowerPoint 실행은 확인되지 않았습니다', !launched);
        return r;
      }).catch(function (e) {
        if (!FD.localBridge.isConnected()) {
          FD.localBridge.openHelp();
          FD.toast('로컬 브리지가 필요해요 — 실행 명령을 확인하세요', true);
        } else {
          FD.toast(String((e && e.message) || e), true);
        }
        return null;
      });
    }
  };
  FD.slideActions = slideActions;

  /* ───────────── layout preset popover ───────────── */
  function bindLayoutMenu() {
    var btn = document.getElementById('btn-layout');
    var menu = document.getElementById('layout-menu');
    if (!btn || !menu) return;
    menu.innerHTML = '';
    FD.layoutPresets.forEach(function (p) {
      var b = document.createElement('button');
      b.className = 'layout-item';
      b.dataset.preset = p.id;
      b.dataset.testid = 'layout-' + p.id;
      b.innerHTML = '<span class="li-prev">' + layoutPreview(p.id) + '</span>' +
        '<span class="li-txt"><b>' + FD.esc(p.label) + '</b><i>' + FD.esc(p.desc) + '</i></span>';
      b.addEventListener('click', function () {
        FD.model.addSlide(FD.state.currentSlideId, p.id);
        FD.view.render();
        FD.view.fit();
        menu.hidden = true;
        FD.toast('“' + p.label + '” 슬라이드를 추가했어요');
      });
      menu.appendChild(b);
    });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
    });
    document.addEventListener('click', function (e) {
      if (!menu.hidden && !e.target.closest('#layout-menu') && !e.target.closest('#btn-layout')) menu.hidden = true;
    });
    var close = document.getElementById('layout-close');
    if (close) close.addEventListener('click', function () { menu.hidden = true; });
  }

  /* 내보내기 메뉴 — 지금 덱에서 몇 장이 원본 그대로 나가는지 보여 준다 */
  function refreshPassthroughNote() {
    var note = document.querySelector('[data-testid=export-passthrough-note]');
    var fresh = document.querySelector('[data-testid=btn-export-fresh]');
    if (!note || !FD.passthrough || !FD.model.doc) return;
    var c = FD.passthrough.counts();
    if (c.preserved > 0) {
      note.hidden = false;
      note.innerHTML = '<b>원본 보존 ' + c.preserved + '장</b> · 새로 생성 ' + c.rebuilt + '장' +
        '<br>건드리지 않은 장은 원본 OOXML 그대로 나갑니다.';
      if (fresh) { fresh.hidden = false; fresh.classList.add('pt-fresh'); }
    } else {
      note.hidden = true;
      if (fresh) fresh.hidden = true;
    }
  }

  function layoutPreview(kind) {
    var rows = {
      blank: '<i style="inset:0"></i>',
      title: '<i style="left:14%;top:26%;width:66%;height:12%"></i><i style="left:14%;top:46%;width:44%;height:6%;opacity:.5"></i>',
      'title-body': '<i style="left:8%;top:10%;width:52%;height:9%"></i><i style="left:8%;top:30%;width:76%;height:4%;opacity:.45"></i><i style="left:8%;top:40%;width:76%;height:4%;opacity:.45"></i><i style="left:8%;top:50%;width:60%;height:4%;opacity:.45"></i>',
      'two-col': '<i style="left:8%;top:12%;width:44%;height:8%"></i><i style="left:8%;top:28%;width:38%;height:56%;opacity:.5"></i><i style="left:54%;top:28%;width:38%;height:56%;opacity:.5"></i>',
      'table-summary': '<i style="left:8%;top:12%;width:40%;height:8%"></i><i style="left:8%;top:28%;width:56%;height:54%;opacity:.5"></i><i style="left:70%;top:28%;width:24%;height:54%;opacity:.35"></i>',
      chart: '<i style="left:8%;top:12%;width:38%;height:8%"></i><i style="left:8%;top:30%;width:54%;height:52%;opacity:.5"></i><i style="left:68%;top:30%;width:24%;height:40%;opacity:.35"></i>'
    };
    return '<span class="prev-box">' + (rows[kind] || rows.blank) + '</span>';
  }

  /* ───────────── top bar ───────────── */
  function bindTopBar() {
    document.querySelectorAll('.seg-btn[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { FD.view.setMode(b.dataset.view); });
    });
    document.querySelectorAll('.seg-btn[data-aspect]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (FD.model.doc.aspect === b.dataset.aspect) return;
        FD.model.setAspect(b.dataset.aspect);
        FD.view.fit();
      });
    });
    document.getElementById('btn-save-json').addEventListener('click', function () {
      FD.exporter.exportJson();
    });
    document.getElementById('file-load-json').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      FD.exporter.loadJsonFile(f).then(function () {
        FD.toast('JSON을 불러왔어요');
        FD.view.fit();
      }).catch(function (err) {
        FD.toast(err.message || '불러오기 실패', true);
      });
      e.target.value = '';
    });
    var openPptx = document.getElementById('file-open-pptx');
    if (openPptx) {
      openPptx.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        importFile(f);
        e.target.value = '';
      });
    }
    document.getElementById('btn-present').addEventListener('click', function () { openPresent(); });
    document.getElementById('btn-export').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      Promise.resolve().then(function () {
        return FD.exporter.exportPptx();
      }).catch(function (err) {
        console.error(err);
        FD.toast('내보내기 실패: ' + (err && err.message ? err.message : err), true);
      }).then(function () { btn.disabled = false; });
    });

    /* export menu (PNG / PDF / JSON) */
    var menuBtn = document.getElementById('btn-export-menu');
    var menu = document.getElementById('export-menu');
    if (menuBtn && menu) {
      menuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        menu.hidden = !menu.hidden;
        if (!menu.hidden) refreshPassthroughNote();
      });
      document.addEventListener('click', function (e) {
        if (!menu.hidden && !e.target.closest('#export-menu') && !e.target.closest('#btn-export-menu')) menu.hidden = true;
      });
      menu.querySelectorAll('[data-export]').forEach(function (b) {
        b.addEventListener('click', function () {
          menu.hidden = true;
          var kind = b.dataset.export;
          if (kind === 'json') { FD.exporter.exportJson(); return; }
          b.disabled = true;
          var job;
          if (kind === 'open-local') job = FD.localBridge.openFromMenu();
          else if (kind === 'fresh') job = FD.exporter.exportPptx({ noPassthrough: true });
          else if (kind === 'pdf') job = FD.exporter.exportPdf();
          else job = FD.exporter.exportPng(kind === 'png-all' ? 'all' : 'current');
          Promise.resolve(job).catch(function (e) {
            if (kind !== 'open-local') {           /* 로컬 브리지 미연결은 안내 모달로 처리 */
              console.error(e);
              FD.toast('내보내기 실패: ' + (e && e.message ? e.message : e), true);
            }
          }).then(function () { b.disabled = false; });
        });
      });
    }

    document.getElementById('doc-title').addEventListener('change', function () {
      var value = this.value;
      FD.model.tx(function () { FD.model.doc.title = value || 'Untitled deck'; });
    });
    document.getElementById('image-input').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      FD.readFileAsDataUrl(f).then(function (src) { insertImage(src); });
      e.target.value = '';
    });
    var svgInput = document.getElementById('svg-input');
    if (svgInput) {
      svgInput.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        FD.readFileAsDataUrl(f).then(function (src) { insertImage(src); FD.toast('SVG를 추가했어요'); });
        e.target.value = '';
      });
    }
    var notesBtn = document.getElementById('btn-notes');
    if (notesBtn) notesBtn.addEventListener('click', function () { FD.view.toggleNotes(); });
    var notesClose = document.getElementById('notes-close');
    if (notesClose) notesClose.addEventListener('click', function () { FD.view.toggleNotes(false); });
    var notesInput = document.getElementById('notes-input');
    if (notesInput) {
      notesInput.addEventListener('input', function () {
        var s = FD.model.current();
        if (s) s.notes = notesInput.value;
      });
      notesInput.addEventListener('change', function () {
        FD.model.setNotes(FD.state.currentSlideId, notesInput.value);
      });
      notesInput.addEventListener('keydown', function (e) { e.stopPropagation(); });
    }
    var trans = document.getElementById('slide-transition');
    if (trans) {
      trans.addEventListener('change', function () {
        FD.model.setTransition(FD.state.currentSlideId, trans.value);
      });
    }
  }

  /* ───────────── .pptx / .json open (toolbar + drag & drop) ───────────── */
  function importFile(file, mode) {
    return FD.importer.openFile(file, { mode: mode || 'replace' }).then(function (res) {
      FD.view.render();
      FD.view.fit();
      return res;
    }).catch(function (err) {
      console.error(err);
      FD.toast((err && err.message) || '불러오기 실패', true);
      return null;
    });
  }

  function bindOpenMenu() {
    var btn = document.getElementById('btn-open-menu');
    var menu = document.getElementById('open-menu');
    if (btn && menu) {
      function setOpen(open) {
        menu.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        setOpen(menu.hidden);
      });
      document.addEventListener('click', function (e) {
        if (!menu.hidden && !e.target.closest('#open-menu') && !e.target.closest('#btn-open-menu')) setOpen(false);
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && !menu.hidden) setOpen(false);
      });
      menu.querySelectorAll('[data-open-mode]').forEach(function (b) {
        b.addEventListener('click', function () {
          setOpen(false);
          var mode = b.dataset.openMode;
          openFileDialog(mode);
        });
      });
      var jsonBtn = menu.querySelector('[data-open-json]');
      if (jsonBtn) {
        jsonBtn.addEventListener('click', function () {
          setOpen(false);
          var input = document.getElementById('file-load-json');
          if (input) input.click();
        });
      }
      var recoveryBtn = menu.querySelector('[data-open-recovery]');
      if (recoveryBtn) {
        recoveryBtn.addEventListener('click', function () {
          setOpen(false);
          openRecovery();
        });
      }
      var reportBtn = menu.querySelector('[data-open-report]');
      if (reportBtn) {
        reportBtn.addEventListener('click', function () {
          setOpen(false);
          if (FD.report) FD.report.open();
        });
      }
    }
    var mergeInput = document.getElementById('file-merge-pptx');
    if (mergeInput) {
      mergeInput.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        importFile(f, 'merge');
        e.target.value = '';
      });
    }
    /* 이 슬라이드 교체 (.pptx) — 대기 중인 슬라이드로 그 파일의 첫 장을 가져온다 */
    var replaceInput = document.getElementById('file-replace-slide');
    if (replaceInput) {
      replaceInput.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        var slideId = pendingReplace.slideId;
        e.target.value = '';
        pendingReplace.slideId = null;
        if (!f || !slideId) return;
        if (!/\.pptx$/i.test(f.name || '')) { FD.toast('.pptx 파일을 선택하세요', true); return; }
        slideActions.replaceWithFile(slideId, f);
      });
    }
  }

  /* Ctrl+O / 새로 열기 — .pptx 파일 선택창 (병합은 merge 입력) */
  function openFileDialog(mode) {
    if (FD.desktopOpenFiles && FD.store.hasNativeWorkspace) {
      FD.desktopOpenFiles(mode);
      return true;
    }
    var input = document.getElementById(mode === 'merge' ? 'file-merge-pptx' : 'file-open-pptx');
    if (input) input.click();
    return !!input;
  }

  function bindDrop() {
    var hint = document.getElementById('drop-hint');
    var depth = 0;
    function show(on) {
      if (!hint) return;
      hint.hidden = !on;
    }
    function hasFiles(e) {
      var dt = e.dataTransfer;
      if (!dt) return false;
      if (dt.types && Array.prototype.indexOf.call(dt.types, 'Files') >= 0) return true;
      return !!(dt.files && dt.files.length);
    }
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      show(true);
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) show(false);
    });
    window.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt || !dt.files || !dt.files.length) return;
      e.preventDefault();
      depth = 0;
      show(false);
      var file = dt.files[0];
      var name = String(file.name || '').toLowerCase();
      /* 슬라이드 썸네일 위에 .pptx를 떨어뜨리면 그 장만 교체한다 */
      if (/\.pptx$/.test(name)) {
        var tile = e.target && e.target.closest ? e.target.closest('.slide-item, .slide-cell') : null;
        var targetId = tile && tile.dataset ? (tile.dataset.slide || null) : null;
        if (targetId) {
          slideActions.replaceWithFile(targetId, file);
          return;
        }
      }
      if (!/\.(pptx|json)$/.test(name)) {
        FD.toast('.pptx 또는 .json 파일을 놓아 주세요', true);
        return;
      }
      importFile(file);
    });
  }

  function insertImage(src) {
    return FD.imageSize(src).then(function (info) {
      var W = FD.model.doc.slideW, H = FD.model.doc.slideH;
      var maxW = W * 0.5, maxH = H * 0.6;
      var iw = info.w || 640, ih = info.h || 360;
      var ratio = Math.min(maxW / iw, maxH / ih, 1);
      var w = Math.round(iw * ratio), h = Math.round(ih * ratio);
      var el = FD.newElement('image', {
        x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w: w, h: h, src: src,
        name: /^data:image\/svg/.test(src) ? 'SVG' : '이미지'
      });
      FD.model.tx(function () { FD.model.addElement(el); });
      FD.model.select([el.id]);
      FD.view.render();
      FD.interact.setTool('select');
      return el;
    });
  }

  /* ───────────── zoom bar ───────────── */
  function bindZoom() {
    document.getElementById('zoom-in').addEventListener('click', function () { FD.view.zoomBy(1.2); });
    document.getElementById('zoom-out').addEventListener('click', function () { FD.view.zoomBy(1 / 1.2); });
    document.getElementById('zoom-val').addEventListener('click', function () { FD.view.setZoom(1); });
    document.getElementById('zoom-fit').addEventListener('click', function () { FD.view.fit(); });
  }

  /* ───────────── present mode ───────────── */
  function openPresent() {
    var overlay = document.getElementById('present');
    overlay.hidden = false;
    present.open = true;
    present.index = Math.max(0, FD.model.indexOfSlide(FD.state.currentSlideId));
    renderPresent();
    if (overlay.requestFullscreen) {
      overlay.requestFullscreen().catch(function () { /* headless / denied — overlay still works */ });
    }
  }

  function closePresent() {
    var overlay = document.getElementById('present');
    overlay.hidden = true;
    present.open = false;
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
  }

  function renderPresent() {
    var stage = document.getElementById('present-stage');
    var doc = FD.model.doc;
    var slide = doc.slides[present.index];
    if (!slide) return;
    stage.innerHTML = '';
    var vw = window.innerWidth - 40, vh = window.innerHeight - 40;
    var scale = Math.min(vw / doc.slideW, vh / doc.slideH);
    var frame = document.createElement('div');
    frame.className = 'present-frame present-' + (slide.transition || 'none');
    frame.dataset.transition = slide.transition || 'none';
    frame.style.cssText = 'position:relative;width:' + (doc.slideW * scale) + 'px;height:' +
      (doc.slideH * scale) + 'px;overflow:hidden;border-radius:4px;background:' + slide.background;
    var canvas = FD.view.buildCanvas(slide, scale, true);
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    frame.appendChild(canvas);
    stage.appendChild(frame);
    document.getElementById('present-counter').textContent = (present.index + 1) + ' / ' + doc.slides.length;
    renderPresentNotes(slide);
  }

  function renderPresentNotes(slide) {
    var box = document.getElementById('present-notes');
    if (!box) return;
    box.hidden = !present.showNotes;
    var body = document.getElementById('present-notes-body');
    if (body) body.textContent = (slide && slide.notes) || '이 슬라이드에는 발표자 노트가 없습니다.';
    var tgl = document.getElementById('present-notes-toggle');
    if (tgl) tgl.classList.toggle('active', present.showNotes);
  }

  function presentStep(dir) {
    var n = FD.model.doc.slides.length;
    present.index = Math.max(0, Math.min(n - 1, present.index + dir));
    renderPresent();
  }

  function bindPresent() {
    document.getElementById('present-prev').addEventListener('click', function () { presentStep(-1); });
    document.getElementById('present-next').addEventListener('click', function () { presentStep(1); });
    document.getElementById('present-exit').addEventListener('click', closePresent);
    document.getElementById('present').addEventListener('click', function (e) {
      if (e.target.id === 'present' || e.target.id === 'present-stage') presentStep(1);
    });
    var tgl = document.getElementById('present-notes-toggle');
    if (tgl) tgl.addEventListener('click', function (e) {
      e.stopPropagation();
      present.showNotes = !present.showNotes;
      renderPresentNotes(FD.model.doc.slides[present.index]);
    });
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && present.open) closePresent();
    });
  }

  /* ───────────── clipboard (elements · slides — see js/actions.js) ───────────── */
  function pasteFromClipboard(at) {
    return FD.actions.paste(at);
  }

  /* image / svg pasted from the OS clipboard */
  function bindPaste() {
    document.addEventListener('paste', function (e) {
      if (isTyping(e)) return;
      var dt = e.clipboardData;
      if (!dt || !dt.items) return;
      var handled = false;
      for (var i = 0; i < dt.items.length; i++) {
        var it = dt.items[i];
        if (it.kind === 'file' && /^image\//.test(it.type)) {
          var f = it.getAsFile();
          if (!f) continue;
          handled = true;
          (function (file) {
            FD.readFileAsDataUrl(file).then(function (src) {
              insertImage(src).then(function () {
                FD.toast('클립보드 이미지를 붙여넣었어요');
              });
            });
          })(f);
        }
      }
      if (handled) e.preventDefault();
    });
  }

  function nudge(dx, dy) {
    var els = FD.model.selectedEls();
    if (!els.length) return;
    FD.model.tx(function () {
      els.forEach(function (el) {
        el.x = FD.round(el.x + dx, 1);
        el.y = FD.round(el.y + dy, 1);
      });
    });
    FD.view.render();
  }

  /* ───────────── keyboard ───────────── */
  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (FD.contextMenu && FD.contextMenu.isOpen()) { FD.contextMenu.close(); return; }
      var seModal = document.getElementById('slide-edit-modal');
      if (seModal && !seModal.hidden) { FD.localBridge.closeEditModal(); return; }
      var om = document.getElementById('open-menu');
      if (om && !om.hidden) {
        om.hidden = true;
        var omBtn = document.getElementById('btn-open-menu');
        if (omBtn) omBtn.setAttribute('aria-expanded', 'false');
        return;
      }
      if (present.open) { closePresent(); return; }
      var dm = document.getElementById('drive-modal');
      if (dm && !dm.hidden) { FD.gdrive.close(); return; }
      if (FD.interact.isEditing()) { FD.interact.finishEditing(); return; }
      if (FD.state.selection.length) { FD.model.clearSelection(); return; }
      if (FD.state.tool !== 'select') FD.interact.setTool('select');
      return;
    }
    if (present.open) {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); presentStep(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); presentStep(-1); }
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        present.showNotes = !present.showNotes;
        renderPresentNotes(FD.model.doc.slides[present.index]);
      }
      return;
    }
    if (isTyping(e)) return;

    var meta = e.ctrlKey || e.metaKey;
    var key = e.key;
    var lower = key.toLowerCase();

    /* Ctrl/Cmd + Alt — style copy/paste, frame, component */
    if (meta && e.altKey) {
      if (lower === 'c') { e.preventDefault(); FD.actions.styleCopy(); return; }
      if (lower === 'v') { e.preventDefault(); FD.actions.stylePaste(); return; }
      if (lower === 'g') { e.preventDefault(); FD.actions.frame(); return; }
      if (lower === 'k') { e.preventDefault(); FD.actions.component(); return; }
    }

    /* Ctrl/Cmd + Shift — lock, hide, slide-image copy */
    if (meta && e.shiftKey) {
      if (lower === 'l') { e.preventDefault(); FD.actions.toggleLock(); return; }
      if (lower === 'h') { e.preventDefault(); FD.actions.toggleHidden(); return; }
      if (lower === 'c') { e.preventDefault(); FD.actions.copySlideImage(); return; }
    }

    /* Ctrl/Cmd + H — 덱 전체 찾기·바꾸기 */
    if (meta && lower === 'h' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (FD.findReplace) FD.findReplace.open();
      return;
    }

    if (meta && (lower === 'g')) {
      e.preventDefault();
      if (e.shiftKey) FD.model.ungroupSelection();
      else FD.model.groupSelection();
      FD.view.render();
      return;
    }
    if (meta && (lower === 'z')) {
      e.preventDefault();
      if (e.shiftKey) FD.model.redo(); else FD.model.undo();
      FD.view.render();
      return;
    }
    if (meta && (lower === 'y')) {
      e.preventDefault(); FD.model.redo(); FD.view.render(); return;
    }
    if (meta && (lower === 'd')) {
      e.preventDefault();
      FD.actions.duplicate();
      return;
    }
    if (meta && (lower === 'x')) {
      e.preventDefault();
      if (!FD.actions.cut() && FD.model.selectedSlideIds().length) FD.actions.copySlides();
      return;
    }
    if (meta && (lower === 'c')) { e.preventDefault(); FD.actions.copy(); return; }
    if (meta && (lower === 'v')) {
      e.preventDefault();
      if (FD.actions.hasElementClipboard() || FD.actions.lastCopyKind() === 'slides') {
        pasteFromClipboard();
        return;
      }
      if (FD.actions.bufferFresh()) { FD.actions.pasteSlides(); return; }
      /* nothing ours in memory — let a native image paste through and check the OS clipboard for slide JSON */
      FD.actions.readText().then(function (txt) {
        var payload = FD.actions.parseSlidePayload(txt);
        if (payload) FD.actions.pasteSlides(payload);
      });
      return;
    }
    if (meta && (lower === 's')) {
      e.preventDefault();
      FD.model.saveNow();
      FD.exporter.exportJson();
      FD.toast('JSON 파일로 저장했어요');
      return;
    }
    if (meta && (lower === 'o')) {
      e.preventDefault();
      openFileDialog('replace');
      return;
    }
    if (meta && (lower === 'a')) {
      e.preventDefault();
      FD.actions.selectAll();
      return;
    }
    if (meta && (key === '=' || key === '+')) { e.preventDefault(); FD.view.zoomBy(1.2); return; }
    if (meta && key === '-') { e.preventDefault(); FD.view.zoomBy(1 / 1.2); return; }
    if (meta && key === '0') { e.preventDefault(); FD.view.fit(); return; }
    if (meta && key === ']') { e.preventDefault(); FD.actions.arrange('forward'); return; }
    if (meta && key === '[') { e.preventDefault(); FD.actions.arrange('backward'); return; }

    if (!meta && key === ']') { e.preventDefault(); FD.actions.arrange('front'); return; }
    if (!meta && key === '[') { e.preventDefault(); FD.actions.arrange('back'); return; }

    if (key === 'Delete' || key === 'Backspace') {
      var sel = FD.model.selectedEls().map(function (el) { return el.id; });
      if (sel.length) { e.preventDefault(); FD.model.removeElements(sel); FD.view.render(); }
      else if (FD.model.selectedSlideIds().length > 1) { e.preventDefault(); FD.actions.deleteSlides(); }
      return;
    }
    if (key.indexOf('Arrow') === 0) {
      var step = e.shiftKey ? 10 : 1;
      if (key === 'ArrowLeft') { e.preventDefault(); nudge(-step, 0); }
      if (key === 'ArrowRight') { e.preventDefault(); nudge(step, 0); }
      if (key === 'ArrowUp') { e.preventDefault(); nudge(0, -step); }
      if (key === 'ArrowDown') { e.preventDefault(); nudge(0, step); }
      return;
    }
    if (key === 'Enter') {
      var el = FD.model.selectedEl();
      if (el && FD.hasText(el) && el.type !== 'group') {
        e.preventDefault();
        var node = document.querySelector('.el[data-el="' + el.id + '"]');
        if (node) FD.interact.startEditing(el, node);
      }
      return;
    }

    var k = lower;
    if (k === 'v') FD.interact.setTool('select');
    else if (k === 'r') FD.interact.setTool('rect');
    else if (k === 'o') FD.interact.setTool('ellipse');
    else if (k === 'l') FD.interact.setTool('line');
    else if (k === 't') FD.interact.setTool('text');
    else if (k === 'f') FD.interact.setTool('frame');
    else if (k === 'b') FD.interact.setTool('table');
    else if (k === 'c') FD.interact.setTool('chart');
    else if (k === 'n') FD.view.toggleNotes();
    else if (k === 'g') FD.view.setMode(FD.state.mode === 'focus' ? 'grid' : 'focus');
    else if (k === 'p') openPresent();
  }

  function onKeyUp(e) {
    if (e.code === 'Space') {
      FD.state.spaceDown = false;
      document.body.style.cursor = '';
    }
  }

  /* ───────────── save status · recovery · read error ───────────── */
  function whenLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    var sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return hm;
    var diff = (now - d) / 86400000;
    if (diff < 1.5) return '어제 ' + hm;   /* 어제 / 자정 무렵 */
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + hm;
  }

  function emitStatus() {
    FD.view.setSaveStatus(FD.model.saveState, FD.model.saveDetail);
  }

  function bindSaveActions() {
    FD.bus.on('save-error', function () {
      FD.toast('자동 저장에 실패했어요 — 복구 기록에서 JSON으로 백업할 수 있어요', true);
    });
    FD.bus.on('save-conflict', function () {
      FD.toast('다른 탭이 먼저 저장했어요 — 내 편집은 복구 기록에 보관했습니다', true);
    });

    var backup = document.getElementById('save-backup-json');
    if (backup) backup.addEventListener('click', function () { FD.exporter.exportJson(); });
    var rec = document.getElementById('save-recovery');
    if (rec) rec.addEventListener('click', openRecovery);
    var reload = document.getElementById('save-reload');
    if (reload) reload.addEventListener('click', function () { window.location.reload(); });
    var detach = document.getElementById('save-detach');
    if (detach) detach.addEventListener('click', function () {
      FD.model.detachToNewDoc().then(function (res) {
        if (res && res.status === 'saved') FD.toast('내 편집을 새 덱으로 저장했어요');
        else FD.toast('새 덱으로 저장하지 못했어요 — JSON으로 백업하세요', true);
      });
    });
    emitStatus();
  }

  function openRecovery() {
    var modal = document.getElementById('recovery-modal');
    if (!modal) return;
    modal.hidden = false;
    renderRecovery();
  }

  function closeRecovery() {
    var modal = document.getElementById('recovery-modal');
    if (modal) modal.hidden = true;
  }

  function renderRecovery() {
    var list = document.getElementById('recovery-list');
    if (!list) return;
    list.innerHTML = '<div class="drive-empty">불러오는 중…</div>';
    FD.model.listSnapshots().then(function (items) {
      list.innerHTML = '';
      if (!items || !items.length) {
        list.innerHTML = '<div class="drive-empty" data-testid="recovery-empty">아직 복구 기록이 없어요. PPTX 병합·열기, JSON 불러오기 직전에 자동으로 만들어집니다.</div>';
        return;
      }
      items.forEach(function (item) {
        var row = document.createElement('div');
        row.className = 'recovery-row' + (item.kind === 'conflict' ? ' is-conflict' : '');
        row.dataset.testid = 'recovery-row-' + item.id;
        row.dataset.snapshot = item.id;

        var info = document.createElement('div');
        info.className = 'recovery-info';
        info.innerHTML = '<b>' + FD.esc(item.label || '복구 지점') + '</b>' +
          '<i>' + FD.esc(whenLabel(item.at)) + ' · ' + item.slideCount + '장 · ' + FD.esc(item.title || 'Untitled deck') + '</i>';

        var actions = document.createElement('div');
        actions.className = 'recovery-actions';

        var open = document.createElement('button');
        open.className = 'txt-btn';
        open.dataset.testid = 'recovery-restore';
        open.textContent = '새 사본으로 복원';
        open.addEventListener('click', function () {
          open.disabled = true;
          FD.model.restoreSnapshot(item.id).then(function (doc) {
            closeRecovery();
            FD.view.render();
            FD.view.fit();
            FD.toast('복구 사본을 열었어요 · ' + doc.slides.length + '장');
          }).catch(function (e) {
            open.disabled = false;
            FD.toast((e && e.message) || '복구하지 못했어요', true);
          });
        });

        var json = document.createElement('button');
        json.className = 'txt-btn';
        json.dataset.testid = 'recovery-json';
        json.textContent = 'JSON';
        json.addEventListener('click', function () {
          FD.model.getSnapshot(item.id).then(function (entry) {
            if (!entry || !entry.doc) return;
            var blob = new Blob([JSON.stringify(entry.doc, null, 2)], { type: 'application/json' });
            FD.downloadBlob(blob, FD.exporter.safeName(entry.doc.title) + '-recovery.figdeck.json');
            FD.toast('복구 사본을 JSON으로 저장했어요');
          });
        });

        var del = document.createElement('button');
        del.className = 'txt-btn danger';
        del.dataset.testid = 'recovery-delete';
        del.textContent = '삭제';
        del.addEventListener('click', function () {
          FD.model.deleteSnapshot(item.id).then(renderRecovery);
        });

        actions.appendChild(open);
        actions.appendChild(json);
        actions.appendChild(del);
        row.appendChild(info);
        row.appendChild(actions);
        list.appendChild(row);
      });
    });
  }

  function bindRecovery() {
    var close = document.getElementById('recovery-close');
    if (close) close.addEventListener('click', closeRecovery);
    var modal = document.getElementById('recovery-modal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeRecovery(); });
    var fromSave = document.getElementById('save-recovery');
    if (fromSave) fromSave.addEventListener('click', openRecovery);
  }

  function showReadError() {
    var modal = document.getElementById('read-error-modal');
    if (!modal) return;
    var detail = document.getElementById('read-error-detail');
    if (detail) {
      detail.hidden = false;
      detail.textContent = '오류: ' + (FD.model.loadError || '알 수 없는 읽기 오류');
    }
    modal.hidden = false;
  }

  function bindReadError() {
    var modal = document.getElementById('read-error-modal');
    var close = document.getElementById('read-error-close');
    function hide() { if (modal) modal.hidden = true; }
    if (close) close.addEventListener('click', hide);
    var retry = document.getElementById('read-retry');
    if (retry) retry.addEventListener('click', function () {
      retry.disabled = true;
      FD.model.reloadFromStore().then(function (res) {
        retry.disabled = false;
        if (res && res.status === 'ok') {
          hide();
          FD.view.render();
          FD.view.fit();
          FD.toast('저장된 문서를 다시 읽었어요');
        } else {
          showReadError();
          FD.toast('아직 읽을 수 없어요 — 원본은 그대로입니다', true);
        }
      });
    });
    var json = document.getElementById('read-open-json');
    if (json) json.addEventListener('click', function () {
      var input = document.getElementById('file-load-json');
      if (input) input.click();
    });
    var rec = document.getElementById('read-recovery');
    if (rec) rec.addEventListener('click', openRecovery);
    var fresh = document.getElementById('read-new-deck');
    if (fresh) fresh.addEventListener('click', function () {
      FD.model.startNewDeck().then(function (res) {
        hide();
        FD.view.render();
        FD.view.fit();
        FD.toast(res && res.status === 'saved' ? '새 덱을 시작했어요' : '저장하지 못했어요 — JSON으로 백업하세요', !(res && res.status === 'saved'));
      });
    });
  }

  /* ───────────── PWA file_handlers (OS에서 .pptx/.json 연결로 실행) ───────────── */
  var launch = { supported: false, last: null, deliver: null };

  function handleLaunchFiles(files) {
    files = files || [];
    launch.last = {
      count: files.length,
      names: Array.prototype.map.call(files, function (f) { return (f && f.name) || ''; })
    };
    if (!files.length) return;
    /* OS 연결로 넘어온 첫 파일만 연다 — 두 번째부터는 같은 창에서 파일 선택 */
    var file = files[0];
    importFile(file).then(function (res) {
      if (res) FD.toast((file.name || '연결된 파일') + ' · ' + FD.importer.statsLine(res.stats || {}));
    });
  }

  function bindLaunchQueue() {
    var lq = window.launchQueue;
    launch.deliver = handleLaunchFiles;
    if (!lq || typeof lq.setConsumer !== 'function') return;
    launch.supported = true;
    lq.setConsumer(function (params) {
      handleLaunchFiles((params && params.files) || []);
    });
  }

  /* ───────────── boot ───────────── */
  function boot() {
    FD.store.open().then(function () {
      return FD.model.init();
    }).then(function () {
      FD.inspector.init();
      FD.interact.init();
      FD.gdrive.init();
      FD.localBridge.init();
      FD.components.init();
      if (FD.report) FD.report.init();
      if (FD.findReplace) FD.findReplace.init();
      if (FD.library) FD.library.init();
      bindLeftPanel();
      bindLayoutMenu();
      bindTopBar();
      bindOpenMenu();
      bindZoom();
      bindPresent();
      bindPaste();
      bindDrop();
      bindLaunchQueue();
      bindSaveActions();
      bindRecovery();
      bindReadError();

      FD.view.zoom = FD.view.fitZoom();
      FD.view.render();
      FD.view.fit();
      if (FD.model.loadState === 'error') showReadError();

      document.addEventListener('keydown', function (e) {
        if (e.code === 'Space' && !isTyping(e)) {
          FD.state.spaceDown = true;
          document.body.style.cursor = 'grab';
          if (e.target === document.body) e.preventDefault();
        }
      });
      document.addEventListener('keyup', onKeyUp);
      document.addEventListener('keydown', onKeyDown);

      var resize = FD.debounce(function () {
        if (FD.state.mode === 'grid') FD.view.render();
        else FD.view.applyTransform();
      }, 140);
      window.addEventListener('resize', resize);

      /* expose a small API for automation / tests */
      window.FigDeck = {
        version: '2.8.0',
        getDoc: function () { return FD.clone(FD.model.doc); },
        getState: function () {
          return {
            mode: FD.state.mode, currentSlideId: FD.state.currentSlideId,
            selection: FD.state.selection.slice(), slideSelection: (FD.state.slideSelection || []).slice(),
            tool: FD.state.tool, zoom: FD.view.zoom,
            cellSel: FD.state.cellSel ? { r: FD.state.cellSel.r, c: FD.state.cellSel.c } : null
          };
        },
        slideIndex: function (id) { return FD.model.indexOfSlide(id); },
        element: function (id) { var l = FD.model.locate(id); return l ? FD.clone(l.el) : null; },
        slideOf: function (id) { var l = FD.model.locate(id); return l ? l.slide.id : null; },
        select: function (ids, slideId) { FD.model.select(ids, slideId); },
        setMode: function (m) { FD.view.setMode(m); },
        setZoom: function (z) { FD.view.setZoom(z); },
        fit: function () { FD.view.fit(); },
        undo: function () { var r = FD.model.undo(); FD.view.render(); return r; },
        redo: function () { var r = FD.model.redo(); FD.view.render(); return r; },
        exportPptx: function () { return FD.exporter.exportPptx(); },
        exportPptxFresh: function () { return FD.exporter.exportPptx({ noPassthrough: true }); },
        buildPptxPackage: function (opts) {
          return FD.exporter.buildPackage(opts).then(function (res) {
            return { blob: res.blob, summary: res.summary, summaryLine: FD.exporter.summaryLine(res.summary) };
          });
        },
        passthrough: {
          counts: function () { return FD.passthrough.counts(); },
          list: function () {
            return FD.model.doc.slides.map(function (s, i) {
              return { index: i, name: s.name, archiveId: s.passthrough ? s.passthrough.archiveId : null,
                slidePath: s.passthrough ? s.passthrough.slidePath : null,
                unmodified: FD.passthrough.isUnmodified(s) };
            });
          },
          archives: function () { return FD.store.ptList(); },
          clearArchives: function () { return FD.store.ptClear(); }
        },
        exportJson: function () { return FD.exporter.exportJson(); },
        exportPng: function (which) { return FD.exporter.exportPng(which); },
        exportPdf: function () { return FD.exporter.exportPdf(); },
        buildPptxBlob: function () { return FD.exporter.buildBlob(); },
        importPptxBase64: function (b64, name) {
          return FD.importer.importBase64AndApply(b64, name).then(function (res) {
            FD.view.render();
            FD.view.fit();
            return { slides: res.doc.slides.length, stats: res.stats, title: res.doc.title, aspect: res.doc.aspect };
          });
        },
        importPptxArrayBuffer: function (buf, name) {
          return FD.importer.importArrayBuffer(buf, name).then(function (res) {
            FD.importer.applyDoc(res.doc);
            FD.view.render();
            FD.view.fit();
            return { slides: res.doc.slides.length, stats: res.stats };
          });
        },
        /* 데스크톱 셸이 넘긴 바이트/텍스트를 .pptx·.json 으로 열기 (파일 선택창과 같은 경로) */
        openFileBuffer: function (data, name) {
          var file = (typeof File !== 'undefined') ? new File([data], name || 'document.pptx') : null;
          if (!file) return Promise.reject(new Error('파일을 만들 수 없습니다'));
          return importFile(file);
        },
        statsLine: FD.importer.statsLine,
        loadJsonText: function (t) { return FD.exporter.loadJsonText(t); },
        addSlide: function (preset) { return FD.model.addSlide(FD.state.currentSlideId, preset).id; },
        addElement: function (type, patch) {
          var el = FD.newElement(type, patch || {});
          FD.model.tx(function () { FD.model.addElement(el); });
          FD.model.select([el.id]);
          FD.view.render();
          return FD.clone(el);
        },
        group: function () { var g = FD.model.groupSelection(); return g ? g.id : null; },
        ungroup: function () { return FD.model.ungroupSelection().map(function (k) { return k.id; }); },
        frame: function (ids) { var f = FD.actions.frame(ids); return f ? f.id : null; },
        components: {
          list: function () { return FD.components.list().map(function (c) { return Object.assign({}, c, { instances: FD.components.instancesOf(c.id).length }); }); },
          create: function (ids) { var c = FD.components.create(ids); return c ? c.id : null; },
          addInstance: function (compId) { var i = FD.components.addInstance(compId); return i ? i.id : null; },
          detach: function () { var m = FD.actions.detach(); return m ? m.id : null; },
          goToMaster: function (compId) { var m = FD.components.goToMaster(compId); return m ? m.id : null; },
          remove: function (compId) { return FD.components.remove(compId); }
        },
        slides: {
          selected: function () { return (FD.state.slideSelection || []).slice(); },
          select: function (ids, primary) { return FD.model.setSlideSelection(ids, primary); },
          copy: function (ids) { return FD.actions.copySlides(ids); },
          paste: function (payload) { return FD.actions.pasteSlides(payload); },
          duplicate: function (ids) { return FD.actions.duplicateSlides(ids); },
          remove: function (ids) { return FD.actions.deleteSlides(ids); },
          move: function (ids, dir) { return FD.actions.moveSlides(ids, dir); },
          snapshot: function (ids) { return FD.model.snapshotSlides(ids); }
        },
        styles: {
          copy: function () { return FD.actions.styleCopy(); },
          paste: function () { return FD.actions.stylePaste(); }
        },
        copySlideImage: function (id) { return FD.actions.copySlideImage(id); },
        lastSlideImage: function () { return FD.actions.lastSlideImage; },
        pasteSlides: function (payload) { return FD.actions.pasteSlides(payload); },
        copySlides: function (ids) { return FD.actions.copySlides(ids); },
        clipboard: function () {
          return {
            elements: FD.actions.hasElementClipboard(), kind: FD.actions.lastCopyKind(),
            buffer: !!FD.actions.parseSlidePayload(FD.actions.readSlideBuffer())
          };
        },
        contextMenu: {
          isOpen: function () { return FD.contextMenu.isOpen(); },
          labels: function () { return FD.contextMenu.labels(); },
          box: function () { var b = FD.contextMenu.box(); return b ? { x: b.left, y: b.top, w: b.width, h: b.height } : null; },
          close: function () { FD.contextMenu.close(); },
          click: function (id) {
            var el = document.querySelector('#context-menu [data-testid="ctx-' + id + '"]');
            if (!el) return false;
            el.click();
            return true;
          },
          openSub: function (id) {
            var el = document.querySelector('#context-menu [data-testid="ctx-' + id + '"]');
            if (!el) return false;
            el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            return true;
          }
        },
        importPptxBase64Merge: function (b64, name) {
          return FD.importer.importBase64(b64, name).then(function (res) {
            var applied = FD.importer.applyDoc(res.doc, 'merge');
            FD.view.render();
            FD.view.fit();
            return { added: applied.added, slides: FD.model.doc.slides.length };
          });
        },
        toggleNotes: function (v) { FD.view.toggleNotes(v); },
        setTransition: function (kind) { FD.model.setTransition(FD.state.currentSlideId, kind); },
        insertImage: insertImage,
        saveStatus: function () {
          return { state: FD.model.saveState, detail: FD.model.saveDetail ? FD.clone(FD.model.saveDetail) : null,
                   loadState: FD.model.loadState, loadError: FD.model.loadError,
                   rev: FD.model.doc ? FD.model.doc.rev : null, docId: FD.model.doc ? FD.model.doc.docId : null };
        },
        reloadFromStore: function () { return FD.model.reloadFromStore(); },
        snapshots: function () { return FD.model.listSnapshots(); },
        snapshotNow: function (label) { return FD.model.snapshot({ label: label || '수동 복구 지점', kind: 'manual' }); },
        restoreSnapshot: function (id) { return FD.model.restoreSnapshot(id); },
        openRecovery: openRecovery,
        detachToNewDoc: function () { return FD.model.detachToNewDoc(); },
        storeInfo: function () {
          return Object.assign(FD.store.info(), { bytes: JSON.stringify(FD.model.doc).length });
        },
        gdrive: {
          status: function () {
            return {
              clientId: FD.gdrive.effectiveClientId(), connected: FD.gdrive.isConnected(),
              defaultClientId: FD.gdrive.DEFAULT_CLIENT_ID || '',
              folderId: FD.gdrive.folderId, busy: FD.gdrive.busy, error: FD.gdrive.lastError
            };
          },
          setClientId: function (id) { return FD.gdrive.saveClientId(id); },
          setAccessToken: function (t, exp) { return FD.gdrive.setAccessToken(t, exp); },
          open: function () { FD.gdrive.open(); },
          close: function () { FD.gdrive.close(); },
          connect: function () { return FD.gdrive.connect(); },
          backup: function (opts) { return FD.gdrive.backup(opts); },
          list: function () { return FD.gdrive.list(); },
          restore: function (id) { return FD.gdrive.restore(id); },
          exportToSlides: function () { return FD.gdrive.exportToSlides(); },
          listSlides: function () { return FD.gdrive.listSlides(); },
          importSlide: function (id, opts) { return FD.gdrive.importSlide(id, opts); },
          refreshSlides: function () { return FD.gdrive.refreshSlides(); },
          lastExport: function () { return FD.gdrive.lastExport ? FD.clone(FD.gdrive.lastExport) : null; },
          scope: function () { return FD.gdrive.tokenScope || ''; },
          allSlidesScope: function () { return FD.gdrive.hasAllSlidesScope(); }
        },
        localBridge: {
          base: function () { return FD.localBridge.base; },
          setBase: function (b) { return FD.localBridge.setBase(b); },
          setToken: function (t) { return FD.localBridge.setToken(t); },
          probe: function () { return FD.localBridge.probe(); },
          status: function () {
            return { base: FD.localBridge.base, connected: FD.localBridge.isConnected(),
                     info: FD.localBridge.status ? FD.clone(FD.localBridge.status) : null,
                     busy: FD.localBridge.busy, error: FD.localBridge.lastError };
          },
          open: function () { return FD.localBridge.openPptx(); },
          openFromMenu: function () { return FD.localBridge.openFromMenu(); },
          openHelp: function () { FD.localBridge.openHelp(); },
          closeHelp: function () { FD.localBridge.closeHelp(); },
          lastResult: function () { return FD.localBridge.lastResult ? FD.clone(FD.localBridge.lastResult) : null; },
          /* 한 장 왕복 편집 세션 */
          startSlideEdit: function (index) { return FD.localBridge.startSlideEdit(index); },
          pullEdit: function () { return FD.localBridge.pullEdit({ manual: true }); },
          cancelEdit: function () { return FD.localBridge.cancelEdit(); },
          editState: function () {
            var e = FD.localBridge.edit;
            return e ? {
              sessionId: e.sessionId, slideId: e.slideId, index: e.index, name: e.name,
              path: e.path, status: e.status, stopped: !!e.stopped, pulling: !!e.pulling,
              launch: e.launch ? FD.clone(e.launch) : null, dryRun: !!e.dryRun,
              error: e.error || '', imported: e.imported ? FD.clone(e.imported) : null
            } : null;
          }
        },
        /* 슬라이드 한 장만 .pptx로 / 그 장을 .pptx로 교체 */
        slideIO: {
          single: function (index) {
            return FD.exporter.singleSlideBlob(index).then(function (out) {
              return blobToBase64(out.blob).then(function (b64) {
                return { b64: b64, name: out.name, index: out.index, slideId: out.slideId,
                         preserved: out.preserved, summary: out.summary };
              });
            });
          },
          exportOne: function (index) {
            return FD.exporter.exportSingleSlidePptx(index).then(function (out) {
              return { name: out.name, index: out.index, preserved: out.preserved };
            });
          },
          replaceFromBase64: function (index, b64, name) {
            return FD.importer.replaceSlideFromPptx(index, base64ToArrayBuffer(b64), name || 'slide.pptx')
              .then(function (r) { FD.view.render(); return r; });
          },
          replaceFromUrl: function (index, url, name) {
            return fetch(url, { cache: 'no-store' }).then(function (res) {
              if (!res.ok) throw new Error('파일을 받지 못했습니다 (' + res.status + ')');
              return res.arrayBuffer();
            }).then(function (buf) {
              return FD.importer.replaceSlideFromPptx(index, buf, name || url.split('/').pop());
            }).then(function (r) { FD.view.render(); return r; });
          },
          edit: function (index) { return FD.localBridge.startSlideEdit(index); },
          modal: function () {
            var m = document.getElementById('slide-edit-modal');
            var badge = document.querySelector('[data-testid=slide-edit-badge]');
            var float = document.getElementById('slide-edit-float');
            return {
              visible: !!(m && !m.hidden), floating: !!(float && !float.hidden),
              badge: badge ? badge.textContent : '', state: badge ? (badge.dataset.state || '') : '',
              file: (document.querySelector('[data-testid=slide-edit-file]') || {}).textContent || ''
            };
          }
        },
        launch: {
          supported: function () { return launch.supported; },
          last: function () { return launch.last ? FD.clone(launch.last) : null; },
          deliver: function (files) { if (launch.deliver) launch.deliver(files); }
        },
        present: { open: openPresent, close: closePresent, isOpen: function () { return present.open; } },
        report: {
          last: function () { return FD.report && FD.report.last ? FD.clone(FD.report.last) : null; },
          open: function () { if (FD.report) FD.report.open(); },
          close: function () { if (FD.report) FD.report.close(); },
          visible: function () {
            var bar = document.getElementById('import-report-banner');
            var modal = document.getElementById('import-report-modal');
            return { banner: !!(bar && !bar.hidden), modal: !!(modal && !modal.hidden) };
          },
          goTo: function (slideIndex, itemIndex) {
            var rep = FD.report && FD.report.last;
            if (!rep || !rep.slides[slideIndex]) return false;
            var entry = rep.slides[slideIndex];
            FD.report.goTo(entry, entry.items[itemIndex || 0]);
            return true;
          }
        },
        find: {
          open: function () { if (FD.findReplace) FD.findReplace.open(); },
          close: function () { if (FD.findReplace) FD.findReplace.close(); },
          search: function (q, opts) { return FD.findReplace.search(q, opts); },
          results: function () { return FD.findReplace.results(); },
          summary: function () { return FD.findReplace.summary(); },
          replaceOne: function () { FD.findReplace.replaceOne(); },
          replaceAll: function () { return FD.findReplace.replaceAll(); },
          replaceText: function (q, r) {
            FD.findReplace.search(q, { replace: r });
            FD.findReplace.replaceAll();
          }
        },
        library: {
          open: function () { if (FD.library) FD.library.open(); },
          close: function () { if (FD.library) FD.library.close(); },
          scanFiles: function (files) { return FD.library ? FD.library.scanFiles(files) : Promise.resolve(null); },
          scanDirectory: function (handle) { return FD.library ? FD.library.scanDirectory(handle) : Promise.resolve(null); },
          search: function (q, filters) { return FD.library ? FD.library.search(q, filters) : Promise.resolve([]); },
          all: function () { return FD.library ? FD.library.all() : Promise.resolve([]); },
          insert: function (id, opts) { return FD.library ? FD.library.insert(id, opts) : Promise.resolve(null); },
          setTag: function (id, tag) { return FD.library ? FD.library.setTag(id, tag) : Promise.resolve(null); },
          clear: function () { return FD.library ? FD.library.clear() : Promise.resolve(false); },
          bridgeConnect: function (opts) { return FD.library ? FD.library.bridgeConnect(opts) : Promise.resolve(null); },
          updates: function () { return FD.library ? FD.library.checkUpdates() : Promise.resolve([]); },
          checkUpdates: function () { return FD.library ? FD.library.checkUpdates() : Promise.resolve([]); },
          groups: function () { return FD.library ? FD.library.groups() : Promise.resolve([]); },
          status: function () { return FD.library ? FD.library.status() : null; }
        }
      };
      document.body.dataset.ready = '1';
      /* 데스크톱 셸(js/desktop.js)이 파일 열기·자료함 연결을 걸 수 있도록 알린다 */
      document.dispatchEvent(new CustomEvent('figdeck:ready'));
      if (FD.store.migrated) FD.toast('localStorage 문서를 IndexedDB로 옮겼어요');
    }).catch(function (e) {
      console.error(e);
      FD.toast('시작 실패: ' + (e && e.message ? e.message : e), true);
      document.body.dataset.ready = '1';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.FD);
