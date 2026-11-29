/* figdeck — document model, selection state, undo history, persistence */
(function (FD) {
  'use strict';

  var STORAGE_KEY = 'figdeck.doc.v1';

  FD.state = {
    mode: 'focus',          // 'focus' | 'grid'
    currentSlideId: null,
    selection: [],          // element ids on the current slide
    tool: 'select',
    zoom: 1,
    pan: { x: 0, y: 0 },
    spaceDown: false
  };

  /* ────────────────────────────── element factory ────────────────────────────── */
  FD.newElement = function (type, patch) {
    var base = {
      id: FD.uid('el_'),
      type: type,
      name: '',
      x: 100, y: 100, w: 240, h: 140,
      rotation: 0,
      opacity: 1,
      fill: type === 'text' || type === 'line' ? null : '#7B61FF',
      stroke: null,
      strokeWidth: 0,
      radius: 0,
      text: '',
      fontFamily: 'Noto Sans KR',
      fontSize: 32,
      fontWeight: 400,
      align: 'left',
      valign: 'top',
      color: '#101828',
      lineHeight: 1.25,
      src: null,
      arrow: false,
      locked: false,
      visible: true,
      flipX: false,
      flipY: false
    };
    if (type === 'text') { base.w = 420; base.h = 64; }
    if (type === 'line') { base.fill = null; base.stroke = '#101828'; base.strokeWidth = 3; base.h = 2; }
    if (type === 'ellipse') { base.radius = 0; }
    var el = Object.assign(base, patch || {});
    if (!el.name) el.name = FD.defaultName(el);
    return el;
  };

  FD.defaultName = function (el) {
    var map = { rect: '사각형', ellipse: '원', line: '선', text: '텍스트', image: '이미지' };
    var t = (el.text || '').replace(/\s+/g, ' ').trim();
    if (el.type === 'text' && t) return t.length > 18 ? t.slice(0, 18) + '…' : t;
    return map[el.type] || '요소';
  };

  /* ────────────────────────────── document factory ────────────────────────────── */
  FD.createDoc = function () {
    var doc = {
      app: 'figdeck',
      version: 1,
      title: 'Untitled deck',
      aspect: '16:9',
      slideW: 1280,
      slideH: 720,
      slides: []
    };
    doc.slides.push(FD.blankSlide(doc, '슬라이드 1'));
    return doc;
  };

  FD.blankSlide = function (doc, name) {
    return { id: FD.uid('sl_'), name: name || '', background: '#FFFFFF', elements: [] };
  };

  /* ────────────────────────────── seed demo deck ────────────────────────────── */
  FD.seedDoc = function () {
    var doc = { app: 'figdeck', version: 1, title: 'Product Deck', aspect: '16:9', slideW: 1280, slideH: 720, slides: [] };

    /* — slide 1 : cover — */
    var s1 = { id: FD.uid('sl_'), name: '커버', background: '#0E1117', elements: [] };
    s1.elements.push(FD.newElement('rect', {
      name: 'accent bar', x: 88, y: 236, w: 8, h: 148, radius: 4, fill: '#6E5BFF'
    }));
    s1.elements.push(FD.newElement('text', {
      name: 'eyebrow', x: 120, y: 196, w: 560, h: 28,
      text: 'XYNXPPT · 2026', fontSize: 17, fontWeight: 600, color: '#8F7DFF', align: 'left'
    }));
    s1.elements.push(FD.newElement('text', {
      name: 'title', x: 116, y: 228, w: 900, h: 190,
      text: '슬라이드를\n피그마처럼', fontSize: 84, fontWeight: 700, color: '#F5F7FF', lineHeight: 1.06
    }));
    s1.elements.push(FD.newElement('text', {
      name: 'subtitle', x: 120, y: 448, w: 700, h: 56,
      text: '네이티브 .pptx로 그대로 내보내는 웹 슬라이드 에디터', fontSize: 24, color: '#9AA4BA'
    }));
    s1.elements.push(FD.newElement('ellipse', {
      name: 'glow', x: 900, y: 120, w: 300, h: 300, fill: '#6E5BFF', opacity: 0.22
    }));
    s1.elements.push(FD.newElement('ellipse', {
      name: 'glow small', x: 1010, y: 330, w: 150, h: 150, fill: '#2FBF8F', opacity: 0.18
    }));
    doc.slides.push(s1);

    /* — slide 2 : three cards — */
    var s2 = { id: FD.uid('sl_'), name: '핵심 기능', background: '#F7F8FB', elements: [] };
    s2.elements.push(FD.newElement('text', {
      name: 'heading', x: 80, y: 72, w: 700, h: 60,
      text: '하나의 캔버스, 세 가지 방식', fontSize: 44, fontWeight: 700, color: '#101828'
    }));
    s2.elements.push(FD.newElement('text', {
      name: 'lead', x: 80, y: 140, w: 760, h: 34,
      text: '포커스 뷰에서 정밀하게, 그리드 뷰에서 한눈에.', fontSize: 20, color: '#5B6478'
    }));
    var cards = [
      { x: 80, color: '#EEF1FF', accent: '#6E5BFF', title: '정밀 편집', body: '스냅 가이드와\n픽셀 단위 이동' },
      { x: 464, color: '#E9F8F2', accent: '#2FBF8F', title: '그리드 이동', body: '슬라이드 사이로\n요소를 바로 드래그' },
      { x: 848, color: '#FFF1E6', accent: '#FF8A3D', title: '네이티브 PPTX', body: '텍스트·도형이\n편집 가능한 객체로' }
    ];
    cards.forEach(function (c, i) {
      s2.elements.push(FD.newElement('rect', {
        name: 'card ' + (i + 1) + ' bg', x: c.x, y: 232, w: 352, h: 300, radius: 22, fill: c.color
      }));
      s2.elements.push(FD.newElement('ellipse', {
        name: 'card ' + (i + 1) + ' dot', x: c.x + 32, y: 268, w: 40, h: 40, fill: c.accent, opacity: 0.9
      }));
      s2.elements.push(FD.newElement('text', {
        name: 'card ' + (i + 1) + ' title', x: c.x + 32, y: 328, w: 288, h: 40,
        text: c.title, fontSize: 27, fontWeight: 700, color: '#101828'
      }));
      s2.elements.push(FD.newElement('text', {
        name: 'card ' + (i + 1) + ' body', x: c.x + 32, y: 380, w: 288, h: 110,
        text: c.body, fontSize: 18, color: '#4A5468', lineHeight: 1.5
      }));
    });
    doc.slides.push(s2);

    /* — slide 3 : bars — */
    var s3 = { id: FD.uid('sl_'), name: '지표', background: '#FFFFFF', elements: [] };
    s3.elements.push(FD.newElement('text', {
      name: 'heading', x: 80, y: 68, w: 620, h: 56,
      text: '이번 분기 사용량', fontSize: 40, fontWeight: 700, color: '#101828'
    }));
    s3.elements.push(FD.newElement('line', {
      name: 'axis', x: 80, y: 560, w: 1120, h: 1, stroke: '#D8DEE9', strokeWidth: 2
    }));
    var bars = [220, 320, 280, 420, 380, 500];
    bars.forEach(function (h, i) {
      s3.elements.push(FD.newElement('rect', {
        name: 'bar ' + (i + 1), x: 120 + i * 180, y: 560 - h, w: 96, h: h, radius: 10,
        fill: i === 5 ? '#6E5BFF' : '#C9CBFF'
      }));
    });
    s3.elements.push(FD.newElement('text', {
      name: 'caption', x: 80, y: 592, w: 700, h: 30,
      text: '월별 활성 슬라이드 수 · 2026', fontSize: 16, color: '#7A8398'
    }));
    doc.slides.push(s3);
    return doc;
  };

  /* ────────────────────────────── model core ────────────────────────────── */
  var model = {
    doc: null,
    undoStack: [],
    redoStack: [],
    pending: null,

    init: function () {
      var loaded = null;
      try {
        var raw = localStorage.getItem(STORAGE_KEY);
        if (raw) loaded = JSON.parse(raw);
      } catch (e) { loaded = null; }
      if (loaded && loaded.slides && loaded.slides.length) {
        this.doc = this.normalize(loaded);
      } else {
        this.doc = FD.seedDoc();
      }
      FD.state.currentSlideId = this.doc.slides[0].id;
      this.save();
      return this.doc;
    },

    normalize: function (doc) {
      doc.slideW = doc.slideW || 1280;
      doc.slideH = doc.slideH || 720;
      doc.aspect = doc.aspect || '16:9';
      doc.title = doc.title || 'Untitled deck';
      doc.slides = (doc.slides || []).map(function (s) {
        s.id = s.id || FD.uid('sl_');
        s.background = s.background || '#FFFFFF';
        s.elements = (s.elements || []).map(function (el) {
          var def = FD.newElement(el.type || 'rect');
          var merged = Object.assign({}, def, el);
          merged.id = el.id || def.id;
          return merged;
        });
        return s;
      });
      if (!doc.slides.length) doc.slides.push(FD.blankSlide(doc, '슬라이드 1'));
      return doc;
    },

    /* ---------- history ---------- */
    capture: function () { this.pending = JSON.stringify(this.doc); },

    commit: function () {
      if (this.pending == null) return;
      var now = JSON.stringify(this.doc);
      if (now !== this.pending) {
        this.undoStack.push(this.pending);
        if (this.undoStack.length > 80) this.undoStack.shift();
        this.redoStack.length = 0;
        this.save();
        FD.bus && FD.bus.emit('history');
      }
      this.pending = null;
    },

    tx: function (fn) { this.capture(); fn(); this.commit(); },

    undo: function () {
      if (!this.undoStack.length) return false;
      var snap = this.undoStack.pop();
      this.redoStack.push(JSON.stringify(this.doc));
      this.doc = JSON.parse(snap);
      this.afterTimeTravel();
      return true;
    },

    redo: function () {
      if (!this.redoStack.length) return false;
      var snap = this.redoStack.pop();
      this.undoStack.push(JSON.stringify(this.doc));
      this.doc = JSON.parse(snap);
      this.afterTimeTravel();
      return true;
    },

    afterTimeTravel: function () {
      var ids = {};
      this.doc.slides.forEach(function (s) { s.elements.forEach(function (e) { ids[e.id] = s.id; }); });
      var cur = this.slide(FD.state.currentSlideId);
      if (!cur) FD.state.currentSlideId = this.doc.slides[0].id;
      FD.state.selection = FD.state.selection.filter(function (id) {
        return ids[id] && ids[id] === FD.state.currentSlideId;
      });
      this.save();
      FD.bus && FD.bus.emit('doc');
    },

    /* ---------- persistence ---------- */
    save: FD.debounce ? null : function () {},
    autosave: function () {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.doc));
        FD.bus && FD.bus.emit('saved');
      } catch (e) { /* quota / private mode — ignore */ }
    },

    /* ---------- lookups ---------- */
    slide: function (id) {
      return this.doc.slides.filter(function (s) { return s.id === id; })[0] || null;
    },
    current: function () {
      return this.slide(FD.state.currentSlideId) || this.doc.slides[0];
    },
    indexOfSlide: function (id) {
      return this.doc.slides.findIndex(function (s) { return s.id === id; });
    },
    locate: function (elId) {
      for (var i = 0; i < this.doc.slides.length; i++) {
        var s = this.doc.slides[i];
        for (var j = 0; j < s.elements.length; j++) {
          if (s.elements[j].id === elId) return { slide: s, el: s.elements[j], index: j };
        }
      }
      return null;
    },
    selectedEls: function () {
      var s = this.slide(FD.state.currentSlideId);
      if (!s) return [];
      return s.elements.filter(function (e) { return FD.state.selection.indexOf(e.id) >= 0; });
    },
    selectedEl: function () { return this.selectedEls()[0] || null; },

    /* ---------- selection ---------- */
    select: function (ids, slideId) {
      if (slideId && slideId !== FD.state.currentSlideId) FD.state.currentSlideId = slideId;
      FD.state.selection = (ids || []).slice();
      FD.bus && FD.bus.emit('selection');
    },
    clearSelection: function () {
      if (!FD.state.selection.length) return;
      FD.state.selection = [];
      FD.bus && FD.bus.emit('selection');
    },
    setCurrentSlide: function (id) {
      if (FD.state.currentSlideId === id) return;
      FD.state.currentSlideId = id;
      FD.state.selection = [];
      FD.bus && FD.bus.emit('slide');
    },

    /* ---------- slides ---------- */
    addSlide: function (afterId) {
      var self = this, slide;
      this.tx(function () {
        slide = FD.blankSlide(self.doc, '슬라이드 ' + (self.doc.slides.length + 1));
        var at = afterId ? self.indexOfSlide(afterId) + 1 : self.doc.slides.length;
        self.doc.slides.splice(at, 0, slide);
      });
      FD.state.currentSlideId = slide.id;
      FD.state.selection = [];
      FD.bus.emit('doc');
      return slide;
    },

    duplicateSlide: function (id) {
      var self = this, copy;
      var src = this.slide(id || FD.state.currentSlideId);
      if (!src) return null;
      this.tx(function () {
        copy = FD.clone(src);
        copy.id = FD.uid('sl_');
        copy.name = src.name + ' 복사';
        copy.elements.forEach(function (e) { e.id = FD.uid('el_'); });
        self.doc.slides.splice(self.indexOfSlide(src.id) + 1, 0, copy);
      });
      FD.state.currentSlideId = copy.id;
      FD.state.selection = [];
      FD.bus.emit('doc');
      return copy;
    },

    deleteSlide: function (id) {
      var self = this;
      if (this.doc.slides.length <= 1) { FD.toast('마지막 슬라이드는 삭제할 수 없어요', true); return false; }
      var idx = this.indexOfSlide(id || FD.state.currentSlideId);
      if (idx < 0 || this.doc.slides.length <= 1) return false;
      this.tx(function () { self.doc.slides.splice(idx, 1); });
      var next = this.doc.slides[Math.min(idx, this.doc.slides.length - 1)];
      FD.state.currentSlideId = next.id;
      FD.state.selection = [];
      FD.bus.emit('doc');
      return true;
    },

    moveSlide: function (id, dir) {
      var self = this;
      var idx = this.indexOfSlide(id);
      var to = idx + dir;
      if (idx < 0 || to < 0 || to >= this.doc.slides.length) return false;
      this.tx(function () {
        var s = self.doc.slides.splice(idx, 1)[0];
        self.doc.slides.splice(to, 0, s);
      });
      FD.bus.emit('doc');
      return true;
    },

    setSlideBg: function (id, color) {
      var self = this;
      var s = this.slide(id);
      if (!s) return;
      this.tx(function () { s.background = color; });
      FD.bus.emit('doc');
    },

    setAspect: function (aspect) {
      var self = this;
      if (this.doc.aspect === aspect) return;
      this.tx(function () {
        var nextW = aspect === '4:3' ? 960 : 1280;
        var ratio = nextW / self.doc.slideW;
        self.doc.slides.forEach(function (s) {
          s.elements.forEach(function (e) {
            e.x = FD.round(e.x * ratio, 1);
            e.w = FD.round(e.w * ratio, 1);
          });
        });
        self.doc.slideW = nextW;
        self.doc.aspect = aspect;
      });
      FD.bus.emit('doc');
    },

    /* ---------- elements ---------- */
    addElement: function (el, slideId) {
      var s = this.slide(slideId || FD.state.currentSlideId);
      if (!s) return null;
      s.elements.push(el);
      return el;
    },

    removeElements: function (ids) {
      var self = this;
      var s = this.slide(FD.state.currentSlideId);
      if (!s) return;
      this.tx(function () {
        s.elements = s.elements.filter(function (e) { return ids.indexOf(e.id) < 0; });
      });
      FD.state.selection = FD.state.selection.filter(function (id) { return ids.indexOf(id) < 0; });
      FD.bus.emit('doc');
    },

    duplicateElements: function (ids) {
      var self = this;
      var s = this.slide(FD.state.currentSlideId);
      if (!s) return [];
      var copies = [];
      this.tx(function () {
        s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; }).forEach(function (e) {
          var c = FD.clone(e);
          c.id = FD.uid('el_');
          c.x = FD.round(e.x + 24, 1);
          c.y = FD.round(e.y + 24, 1);
          c.name = e.name;
          s.elements.push(c);
          copies.push(c);
        });
      });
      FD.state.selection = copies.map(function (c) { return c.id; });
      FD.bus.emit('doc');
      return copies;
    },

    reorder: function (id, toFront) {
      var loc = this.locate(id);
      if (!loc) return;
      var self = this;
      this.tx(function () {
        var arr = loc.slide.elements;
        var i = arr.indexOf(loc.el);
        arr.splice(i, 1);
        if (toFront) arr.push(loc.el); else arr.unshift(loc.el);
      });
      FD.bus.emit('doc');
    },

    /* move element between slides, keeping its local coords */
    moveToSlide: function (el, targetSlideId) {
      if (!el) return;
      var loc = this.locate(el.id);
      var target = this.slide(targetSlideId);
      if (!loc || !target || loc.slide === target) return;
      loc.slide.elements.splice(loc.slide.elements.indexOf(el), 1);
      target.elements.push(el);
    }
  };

  model.save = FD.debounce(function () { model.autosave(); }, 350);

  FD.model = model;
})(window.FD);
