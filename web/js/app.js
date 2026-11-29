/* figdeck — app wiring: toolbar, shortcuts, present mode, boot */
(function (FD) {
  'use strict';

  var present = { open: false, index: 0 };
  var clipboard = null;

  function isTyping(e) {
    var t = e.target;
    if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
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
    document.getElementById('doc-title').addEventListener('change', function () {
      FD.model.doc.title = this.value || 'Untitled deck';
      FD.model.save();
    });
    document.getElementById('image-input').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        insertImage(String(reader.result));
      };
      reader.readAsDataURL(f);
      e.target.value = '';
    });
  }

  function insertImage(src) {
    var img = new Image();
    img.onload = function () {
      var W = FD.model.doc.slideW, H = FD.model.doc.slideH;
      var maxW = W * 0.5, maxH = H * 0.6;
      var ratio = Math.min(maxW / img.width, maxH / img.height, 1);
      var w = Math.round(img.width * ratio), h = Math.round(img.height * ratio);
      var el = FD.newElement('image', {
        x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w: w, h: h, src: src
      });
      FD.model.tx(function () { FD.model.addElement(el); });
      FD.model.select([el.id]);
      FD.view.render();
      FD.interact.setTool('select');
    };
    img.src = src;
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
    frame.style.cssText = 'position:relative;width:' + (doc.slideW * scale) + 'px;height:' +
      (doc.slideH * scale) + 'px;overflow:hidden;border-radius:4px;background:' + slide.background;
    var canvas = FD.view.buildCanvas(slide, scale, true);
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    frame.appendChild(canvas);
    stage.appendChild(frame);
    document.getElementById('present-counter').textContent = (present.index + 1) + ' / ' + doc.slides.length;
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
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && present.open) closePresent();
    });
  }

  /* ───────────── clipboard ───────────── */
  function copySelection() {
    var els = FD.model.selectedEls();
    if (!els.length) return;
    clipboard = FD.clone(els);
    FD.toast(els.length + '개 요소 복사');
  }

  function pasteClipboard() {
    if (!clipboard || !clipboard.length) return;
    var slide = FD.model.current();
    if (!slide) return;
    var made = [];
    FD.model.tx(function () {
      clipboard.forEach(function (src) {
        var c = FD.clone(src);
        c.id = FD.uid('el_');
        c.x = FD.round(c.x + 24, 1);
        c.y = FD.round(c.y + 24, 1);
        slide.elements.push(c);
        made.push(c);
      });
    });
    FD.model.select(made.map(function (e) { return e.id; }));
    FD.view.render();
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
      if (present.open) { closePresent(); return; }
      if (FD.interact.isEditing()) { FD.interact.finishEditing(); return; }
      if (FD.state.selection.length) { FD.model.clearSelection(); return; }
      if (FD.state.tool !== 'select') FD.interact.setTool('select');
      return;
    }
    if (present.open) {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); presentStep(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); presentStep(-1); }
      return;
    }
    if (isTyping(e)) return;

    var meta = e.ctrlKey || e.metaKey;
    var key = e.key;

    if (meta && (key === 'z' || key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) FD.model.redo(); else FD.model.undo();
      FD.view.render();
      return;
    }
    if (meta && (key === 'y' || key === 'Y')) {
      e.preventDefault(); FD.model.redo(); FD.view.render(); return;
    }
    if (meta && (key === 'd' || key === 'D')) {
      e.preventDefault();
      var ids = FD.model.selectedEls().map(function (el) { return el.id; });
      if (ids.length) FD.model.duplicateElements(ids);
      else FD.model.duplicateSlide(FD.state.currentSlideId);
      FD.view.render();
      return;
    }
    if (meta && (key === 'c' || key === 'C')) { e.preventDefault(); copySelection(); return; }
    if (meta && (key === 'v' || key === 'V')) { e.preventDefault(); pasteClipboard(); return; }
    if (meta && (key === 'a' || key === 'A')) {
      e.preventDefault();
      var s = FD.model.current();
      if (s) FD.model.select(s.elements.filter(function (el) { return el.visible !== false; }).map(function (el) { return el.id; }));
      return;
    }
    if (meta && (key === '=' || key === '+')) { e.preventDefault(); FD.view.zoomBy(1.2); return; }
    if (meta && key === '-') { e.preventDefault(); FD.view.zoomBy(1 / 1.2); return; }
    if (meta && key === '0') { e.preventDefault(); FD.view.fit(); return; }

    if (key === 'Delete' || key === 'Backspace') {
      var sel = FD.model.selectedEls().map(function (el) { return el.id; });
      if (sel.length) { e.preventDefault(); FD.model.removeElements(sel); FD.view.render(); }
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
      if (el && el.type === 'text') {
        e.preventDefault();
        var node = document.querySelector('.el[data-el="' + el.id + '"]');
        if (node) FD.interact.startEditing(el, node);
      }
      return;
    }

    var k = key.toLowerCase();
    if (k === 'v') FD.interact.setTool('select');
    else if (k === 'r') FD.interact.setTool('rect');
    else if (k === 'o') FD.interact.setTool('ellipse');
    else if (k === 'l') FD.interact.setTool('line');
    else if (k === 't') FD.interact.setTool('text');
    else if (k === 'g') FD.view.setMode(FD.state.mode === 'focus' ? 'grid' : 'focus');
    else if (k === 'p') openPresent();
  }

  function onKeyUp(e) {
    if (e.code === 'Space') {
      FD.state.spaceDown = false;
      document.body.style.cursor = '';
    }
  }

  /* ───────────── boot ───────────── */
  function boot() {
    FD.model.init();
    FD.inspector.init();
    FD.interact.init();
    bindLeftPanel();
    bindTopBar();
    bindZoom();
    bindPresent();

    FD.view.zoom = FD.view.fitZoom();
    FD.view.render();
    FD.view.fit();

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
      version: '1.0.0',
      getDoc: function () { return FD.clone(FD.model.doc); },
      getState: function () {
        return {
          mode: FD.state.mode, currentSlideId: FD.state.currentSlideId,
          selection: FD.state.selection.slice(), tool: FD.state.tool, zoom: FD.view.zoom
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
      exportJson: function () { return FD.exporter.exportJson(); },
      loadJsonText: function (t) { return FD.exporter.loadJsonText(t); },
      addSlide: function () { return FD.model.addSlide(FD.state.currentSlideId).id; },
      insertImage: insertImage,
      present: { open: openPresent, close: closePresent, isOpen: function () { return present.open; } }
    };
    document.body.dataset.ready = '1';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.FD);
