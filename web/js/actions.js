/* figdeck — shared editing commands used by the keyboard and the context menus */
(function (FD) {
  'use strict';

  var elClip = null;                 // cloned elements
  var lastCopy = null;               // 'elements' | 'slides'
  var SLIDE_MARK = 'XYNXPPT-SLIDES:1\n';
  var SLIDE_BUFFER_KEY = 'xynxppt-slide-clipboard';

  /* ─────────── system clipboard helpers ─────────── */
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      document.execCommand('copy');
      ta.remove();
      return true;
    } catch (e) { return false; }
  }

  function writeText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(function () { legacyCopy(text); });
      }
    } catch (e) { /* fall through */ }
    legacyCopy(text);
    return Promise.resolve();
  }

  function readText() {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        return navigator.clipboard.readText().then(function (t) { return t || ''; }, function () { return ''; });
      }
    } catch (e) { /* ignore */ }
    return Promise.resolve('');
  }

  function parseSlidePayload(text) {
    if (!text || typeof text !== 'string') return null;
    var idx = text.indexOf(SLIDE_MARK);
    if (idx < 0) return null;
    var body = text.slice(idx + SLIDE_MARK.length).trim();
    try {
      var data = JSON.parse(body);
      if (data && data.kind === 'slides' && data.slides && data.slides.length) return data;
    } catch (e) { /* not our payload */ }
    return null;
  }

  function readSlideBuffer() {
    try { return window.localStorage.getItem(SLIDE_BUFFER_KEY) || ''; } catch (e) { return ''; }
  }

  function bufferFresh(minutes) {
    var payload = parseSlidePayload(readSlideBuffer());
    if (!payload) return false;
    var t = Date.parse(payload.createdAt || '');
    if (!t) return true;
    return (Date.now() - t) < (minutes || 30) * 60000;
  }

  /* ─────────── element clipboard ─────────── */
  function copyElements() {
    var els = FD.model.selectedEls();
    if (!els.length) return false;
    elClip = FD.clone(els);
    lastCopy = 'elements';
    FD.toast(els.length + '개 요소 복사');
    return true;
  }

  function cutElements() {
    var els = FD.model.selectedEls();
    if (!els.length) return false;
    elClip = FD.clone(els);
    lastCopy = 'elements';
    FD.model.removeElements(els.map(function (e) { return e.id; }));
    FD.view.render();
    FD.toast(els.length + '개 요소 잘라내기');
    return true;
  }

  function pasteElements(at) {
    if (!elClip || !elClip.length) return false;
    var slide = FD.model.current();
    if (!slide) return false;
    var made = [];
    var minX = Infinity, minY = Infinity;
    elClip.forEach(function (s) {
      minX = Math.min(minX, s.x || 0); minY = Math.min(minY, s.y || 0);
    });
    var dx = 24, dy = 24;
    if (at && isFinite(at.x) && isFinite(at.y)) { dx = at.x - minX; dy = at.y - minY; }
    FD.model.tx(function () {
      elClip.forEach(function (src) {
        var c = FD.reid(FD.clone(src));
        c.x = FD.round((c.x || 0) + dx, 1);
        c.y = FD.round((c.y || 0) + dy, 1);
        slide.elements.push(c);
        made.push(c);
      });
    });
    FD.model.select(made.map(function (e) { return e.id; }));
    FD.view.render();
    return true;
  }

  /* ─────────── slide clipboard (works across tabs / windows) ─────────── */
  function copySlides(ids) {
    var payload = FD.model.snapshotSlides(ids);
    if (!payload.slides.length) return false;
    var text = SLIDE_MARK + JSON.stringify(payload);
    try { window.localStorage.setItem(SLIDE_BUFFER_KEY, text); } catch (e) { /* quota — system clipboard still carries it */ }
    writeText(text);
    lastCopy = 'slides';
    FD.toast(payload.slides.length + '장의 슬라이드 복사 · 다른 창에서도 Ctrl+V');
    return true;
  }

  function pasteSlides(payloadIn) {
    var own = function (payload) {
      if (!payload) return null;
      var made = FD.model.pasteSlides(payload);
      FD.view.render();
      FD.toast(made.length + '장의 슬라이드를 붙여넣었어요');
      return made;
    };
    if (payloadIn) return Promise.resolve(own(payloadIn));
    return readText().then(function (txt) {
      return own(parseSlidePayload(txt) || parseSlidePayload(readSlideBuffer()));
    });
  }

  var actions = {
    SLIDE_MARK: SLIDE_MARK,
    SLIDE_BUFFER_KEY: SLIDE_BUFFER_KEY,
    writeText: writeText,
    readText: readText,
    parseSlidePayload: parseSlidePayload,
    readSlideBuffer: readSlideBuffer,
    bufferFresh: bufferFresh,
    snapshotSlides: function (ids) { return FD.model.snapshotSlides(ids); },
    elementClipboard: function () { return elClip; },
    hasElementClipboard: function () { return !!(elClip && elClip.length); },
    lastCopyKind: function () { return lastCopy; },

    copy: function () {
      if (FD.state.selection.length) return copyElements();
      if (FD.model.selectedSlideIds().length) return copySlides();
      return false;
    },
    cut: function () {
      return cutElements();
    },
    paste: function (at) {
      if (lastCopy === 'slides' || (!elClip && readSlideBuffer())) {
        pasteSlides();
        return true;
      }
      return pasteElements(at);
    },
    pasteElementAt: pasteElements,
    pasteSlides: pasteSlides,
    copySlides: copySlides,
    duplicate: function () {
      var ids = FD.model.selectedEls().map(function (el) { return el.id; });
      if (ids.length) { FD.model.duplicateElements(ids); FD.view.render(); return ids.length; }
      var slides = FD.model.selectedSlideIds();
      var made = FD.model.duplicateSlides(slides);
      FD.view.render();
      return made.length;
    },
    duplicateSlides: function (ids) {
      var made = FD.model.duplicateSlides(ids);
      FD.view.render();
      return made.length;
    },
    remove: function () {
      var ids = FD.model.selectedEls().map(function (el) { return el.id; });
      if (ids.length) { FD.model.removeElements(ids); FD.view.render(); return ids.length; }
      var n = FD.model.deleteSlides();
      FD.view.render();
      return n;
    },
    deleteSlides: function (ids) {
      var n = FD.model.deleteSlides(ids);
      FD.view.render();
      return n;
    },
    moveSlides: function (ids, dir) {
      var ok = FD.model.moveSlides(ids, dir);
      FD.view.render();
      return ok;
    },
    selectAll: function () {
      var s = FD.model.current();
      if (!s) return 0;
      var ids = s.elements.filter(function (el) { return el.visible !== false; }).map(function (el) { return el.id; });
      FD.model.select(ids);
      return ids.length;
    },

    /* ─────────── style copy / paste ─────────── */
    styleCopy: function () {
      var style = FD.styles.copy(FD.model.selectedEls());
      if (!style) { FD.toast('스타일을 복사할 요소를 선택하세요', true); return false; }
      FD.toast('스타일 복사 · Ctrl+Alt+V로 붙여넣기');
      return true;
    },
    stylePaste: function () {
      var n = FD.styles.paste(FD.model.selectedEls());
      if (!n) { FD.toast('붙여넣을 스타일이 없어요', true); return 0; }
      FD.view.render();
      FD.toast(n + '개 요소에 스타일 붙여넣기');
      return n;
    },

    /* ─────────── structure ─────────── */
    arrange: function (mode) {
      var ids = FD.model.selectedEls().map(function (el) { return el.id; });
      if (!ids.length) return false;
      FD.model.arrange(ids, mode);
      FD.view.render();
      return true;
    },
    group: function () { var g = FD.model.groupSelection(); FD.view.render(); return g; },
    ungroup: function () { var k = FD.model.ungroupSelection(); FD.view.render(); return k; },
    frame: function (ids) {
      var box = FD.model.wrapSelection('frame', ids);
      FD.view.render();
      if (box) FD.toast('프레임으로 감쌌어요 · 프레임을 움직이면 내용도 함께 이동');
      return box;
    },
    component: function (ids) {
      var comp = FD.components.create(ids);
      FD.view.render();
      return comp;
    },
    instance: function (compId) { return FD.components.addInstance(compId); },
    detach: function () {
      var el = FD.model.selectedEl();
      if (!el || el.type !== 'instance') { FD.toast('분리할 인스턴스를 선택하세요', true); return null; }
      var made = FD.components.detach(el);
      FD.view.render();
      return made;
    },
    toggleLock: function (ids) {
      var list = ids || FD.model.selectedEls().map(function (el) { return el.id; });
      if (!list.length) return 0;
      var s = FD.model.current();
      var picked = s.elements.filter(function (e) { return list.indexOf(e.id) >= 0; });
      var want = !(picked.length && picked.every(function (e) { return e.locked; }));
      var n = FD.model.setLocked(list, want);
      FD.view.render();
      FD.toast(want ? '잠금' : '잠금 해제');
      return n;
    },
    toggleHidden: function (ids) {
      var list = ids || FD.model.selectedEls().map(function (el) { return el.id; });
      if (!list.length) return 0;
      var s = FD.model.current();
      var picked = s.elements.filter(function (e) { return list.indexOf(e.id) >= 0; });
      var wantHide = !(picked.length && picked.every(function (e) { return e.visible === false; }));
      var n = FD.model.setHidden(list, wantHide);
      FD.view.render();
      FD.toast(wantHide ? '숨김' : '표시');
      return n;
    },

    /* ─────────── align / distribute (also used by the inspector) ─────────── */
    align: function (kind) {
      var list = FD.model.selectedEls();
      if (!list.length) return;
      var W = FD.model.doc.slideW, H = FD.model.doc.slideH;
      var box;
      if (list.length === 1) {
        box = { x: 0, y: 0, w: W, h: H };
      } else {
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        list.forEach(function (e) {
          minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
          maxX = Math.max(maxX, e.x + e.w); maxY = Math.max(maxY, e.y + e.h);
        });
        box = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      }
      FD.model.tx(function () {
        list.forEach(function (e) {
          if (kind === 'left') e.x = FD.round(box.x, 1);
          if (kind === 'right') e.x = FD.round(box.x + box.w - e.w, 1);
          if (kind === 'hcenter') e.x = FD.round(box.x + (box.w - e.w) / 2, 1);
          if (kind === 'top') e.y = FD.round(box.y, 1);
          if (kind === 'bottom') e.y = FD.round(box.y + box.h - e.h, 1);
          if (kind === 'vcenter') e.y = FD.round(box.y + (box.h - e.h) / 2, 1);
        });
        if (kind === 'distribute-h' && list.length > 2) {
          var sorted = list.slice().sort(function (a, b) { return a.x - b.x; });
          var sum = 0;
          sorted.forEach(function (e) { sum += e.w; });
          var gap = (box.w - sum) / (sorted.length - 1);
          var cx = box.x;
          sorted.forEach(function (e) { e.x = FD.round(cx, 1); cx += e.w + gap; });
        }
        if (kind === 'distribute-v' && list.length > 2) {
          var sv = list.slice().sort(function (a, b) { return a.y - b.y; });
          var sumH = 0;
          sv.forEach(function (e) { sumH += e.h; });
          var gapV = (box.h - sumH) / (sv.length - 1);
          var cy = box.y;
          sv.forEach(function (e) { e.y = FD.round(cy, 1); cy += e.h + gapV; });
        }
      });
      FD.view.render();
    },

    /* ─────────── high-resolution slide image → clipboard ─────────── */
    lastSlideImage: null,
    copySlideImage: function (slideId) {
      var self = this;
      var slide = FD.model.slide(slideId || FD.state.currentSlideId);
      if (!slide) return Promise.reject(new Error('슬라이드가 없습니다'));
      var scale = 2.5;                                     /* 1280×720 → 3200×1800 */
      return FD.raster.pngBlob(slide, scale).then(function (r) {
        var meta = {
          slideId: slide.id, width: r.canvas.width, height: r.canvas.height,
          bytes: r.blob.size, scale: scale, via: 'clipboard'
        };
        var write = null;
        try {
          if (navigator.clipboard && navigator.clipboard.write && typeof window.ClipboardItem === 'function') {
            write = navigator.clipboard.write([new window.ClipboardItem({ 'image/png': r.blob })]);
          }
        } catch (e) { write = null; }
        var fallback = function (why) {
          meta.via = 'download';
          if (why) meta.error = String(why);
          FD.downloadBlob(r.blob, FD.exporter.safeName(FD.model.doc.title) + '-slide-' +
            (FD.model.indexOfSlide(slide.id) + 1) + '.png');
          FD.toast('PNG 파일로 저장했어요 (클립보드 사용 불가)', true);
          self.lastSlideImage = meta;
          return meta;
        };
        if (!write) return fallback('');
        return Promise.resolve(write).then(function () {
          FD.toast('슬라이드 이미지를 복사했어요 · Word·Notion에서 Ctrl+V');
          self.lastSlideImage = meta;
          return meta;
        }, function (err) { return fallback(err && err.message); });
      });
    }
  };

  FD.actions = actions;
})(window.FD);
