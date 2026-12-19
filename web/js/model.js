/* figdeck — document model, selection state, undo history, persistence */
(function (FD) {
  'use strict';

  FD.state = {
    mode: 'focus',          // 'focus' | 'grid'
    currentSlideId: null,
    selection: [],          // element ids on the current slide
    slideSelection: [],     // slide ids selected in the slide list / grid
    slideAnchor: null,      // range anchor for shift-click
    cellSel: null,          // { el, r, c } — selected table cell
    tool: 'select',
    zoom: 1,
    pan: { x: 0, y: 0 },
    spaceDown: false,
    notesOpen: false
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
      fillType: 'solid',
      gradient: { from: '#6E5BFF', to: '#2FBF8F', angle: 90 },
      stroke: null,
      strokeWidth: 0,
      radius: 0,
      shape: 'rect',
      shadow: { on: false, color: '#101828', opacity: 0.35, blur: 18, dx: 0, dy: 8 },
      text: '',
      fontFamily: 'Noto Sans KR',
      fontSize: 32,
      fontWeight: 400,
      align: 'left',
      valign: 'top',
      color: '#101828',
      lineHeight: 1.25,
      letterSpacing: 0,
      bullet: false,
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
    if (type === 'group') { base.children = []; base.fill = null; }
    if (type === 'frame') {
      base.children = []; base.fill = '#FFFFFF'; base.clipContent = true;
      base.w = 480; base.h = 320; base.name = '프레임';
    }
    if (type === 'instance') {
      base.children = []; base.fill = null; base.componentId = null;
      base.self = null; base.syncW = null; base.syncH = null;
      base.name = '인스턴스';
    }
    if (type === 'table') {
      base.fill = '#FFFFFF'; base.w = 560; base.h = 300;
      base.rows = 3; base.cols = 3;
      base.cells = FD.tableCells(3, 3);
      base.headerRow = true;
      base.headerFill = '#F1F3F9';
      base.headerColor = '#101828';
      base.borderColor = '#D8DEE9';
      base.borderWidth = 2;
      base.fontSize = 18;
      base.cellPad = 14;
      base.valign = 'middle';
    }
    if (type === 'chart') {
      base.fill = null; base.w = 560; base.h = 340;
      base.chartType = 'bar';
      base.labels = ['1월', '2월', '3월', '4월'];
      base.values = [42, 68, 55, 81];
      base.seriesName = '시리즈 1';
      base.chartTitle = '';
      base.showLegend = true;
      base.palette = null;
    }
    var el = Object.assign(base, patch || {});
    if (!el.name) el.name = FD.defaultName(el);
    return el;
  };

  FD.tableCells = function (rows, cols) {
    var cells = [];
    for (var r = 0; r < rows; r++) {
      var row = [];
      for (var c = 0; c < cols; c++) {
        row.push({ text: r === 0 ? '항목 ' + (c + 1) : '', fill: null, color: null, bold: null, align: null });
      }
      cells.push(row);
    }
    return cells;
  };

  /* fresh ids for a cloned element and everything inside it */
  FD.reid = function (el) {
    el.id = FD.uid('el_');
    if (el.type === 'group' && el.children) el.children.forEach(FD.reid);
    return el;
  };

  FD.defaultName = function (el) {
    var map = {
      rect: '사각형', ellipse: '원', line: '선', text: '텍스트', image: '이미지',
      table: '표', chart: '차트', group: '그룹', frame: '프레임', instance: '인스턴스'
    };
    if (el.type === 'rect' && el.shape && el.shape !== 'rect') {
      return ({ triangle: '삼각형', diamond: '다이아몬드', star: '별', pentagon: '오각형', hexagon: '육각형', rightArrow: '오른쪽 화살표' })[el.shape] || '도형';
    }
    var t = (el.text || '').replace(/\s+/g, ' ').trim();
    if (el.type === 'text' && t) return t.length > 18 ? t.slice(0, 18) + '…' : t;
    if (el.type === 'chart') {
      return ({ bar: '막대 차트', line: '꺾은선 차트', pie: '원형 차트' })[el.chartType] || '차트';
    }
    if (el.type === 'table') return '표 ' + (el.rows || 0) + '×' + (el.cols || 0);
    return map[el.type] || '요소';
  };

  /* ────────────────────────────── document factory ────────────────────────────── */
  FD.createDoc = function () {
    var doc = {
      app: 'figdeck',
      version: 2,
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
    return {
      id: FD.uid('sl_'), name: name || '', background: '#FFFFFF', elements: [],
      notes: '', transition: 'none'
    };
  };

  /* ────────────────────────────── layout presets ────────────────────────────── */
  FD.layoutPresets = [
    { id: 'blank', label: '빈 슬라이드', desc: '아무것도 없는 캔버스' },
    { id: 'title', label: '제목 + 부제', desc: '커버 슬라이드' },
    { id: 'title-body', label: '제목 + 본문', desc: '본문 텍스트 1단' },
    { id: 'two-col', label: '2단 비교', desc: '좌우로 나눈 비교' },
    { id: 'table-summary', label: '표 + 요약', desc: '네이티브 표 + 옆 요약' },
    { id: 'chart', label: '차트', desc: '막대 차트 + 설명' }
  ];

  FD.buildPreset = function (kind, doc) {
    var W = doc.slideW, H = doc.slideH;
    var slide = FD.blankSlide(doc, '');
    var E = function (type, patch) { return FD.newElement(type, patch); };
    var name = '';

    if (kind === 'title') {
      name = '제목 + 부제';
      slide.background = '#0E1117';
      slide.elements.push(E('rect', { name: 'accent', x: W * 0.07, y: H * 0.37, w: 8, h: H * 0.2, radius: 4, fill: '#6E5BFF' }));
      slide.elements.push(E('text', {
        name: '제목', x: W * 0.095, y: H * 0.33, w: W * 0.7, h: H * 0.24,
        text: '발표 제목', fontSize: Math.round(W * 0.055), fontWeight: 700, color: '#F5F7FF', lineHeight: 1.1
      }));
      slide.elements.push(E('text', {
        name: '부제', x: W * 0.095, y: H * 0.6, w: W * 0.6, h: H * 0.1,
        text: '부제목을 입력하세요', fontSize: Math.round(W * 0.02), color: '#9AA4BA'
      }));
    } else if (kind === 'title-body') {
      name = '제목 + 본문';
      slide.elements.push(E('text', {
        name: '제목', x: W * 0.07, y: H * 0.09, w: W * 0.8, h: H * 0.12,
        text: '제목', fontSize: Math.round(W * 0.036), fontWeight: 700, color: '#101828'
      }));
      slide.elements.push(E('line', { name: '구분선', x: W * 0.07, y: H * 0.23, w: W * 0.1, h: 1, stroke: '#6E5BFF', strokeWidth: 4 }));
      slide.elements.push(E('text', {
        name: '본문', x: W * 0.07, y: H * 0.29, w: W * 0.72, h: H * 0.5,
        text: '첫 번째 요점\n두 번째 요점\n세 번째 요점',
        fontSize: Math.round(W * 0.019), color: '#3C4658', lineHeight: 1.6, bullet: true
      }));
    } else if (kind === 'two-col') {
      name = '2단 비교';
      slide.elements.push(E('text', {
        name: '제목', x: W * 0.07, y: H * 0.08, w: W * 0.86, h: H * 0.11,
        text: '2단 비교', fontSize: Math.round(W * 0.034), fontWeight: 700, color: '#101828'
      }));
      [0, 1].forEach(function (i) {
        var x = W * (0.07 + i * 0.45);
        slide.elements.push(E('rect', {
          name: '패널 ' + (i + 1), x: x, y: H * 0.24, w: W * 0.41, h: H * 0.6, radius: 18,
          fill: i === 0 ? '#EEF1FF' : '#E9F8F2'
        }));
        slide.elements.push(E('text', {
          name: '항목 ' + (i + 1), x: x + W * 0.03, y: H * 0.29, w: W * 0.35, h: H * 0.09,
          text: i === 0 ? '현재' : '개선', fontSize: Math.round(W * 0.026), fontWeight: 700, color: '#101828'
        }));
        slide.elements.push(E('text', {
          name: '설명 ' + (i + 1), x: x + W * 0.03, y: H * 0.4, w: W * 0.35, h: H * 0.36,
          text: i === 0 ? '문제점을 적어보세요\n둘째 줄' : '해결책을 적어보세요\n둘째 줄',
          fontSize: Math.round(W * 0.017), color: '#4A5468', lineHeight: 1.6, bullet: true
        }));
      });
    } else if (kind === 'table-summary') {
      name = '표 + 요약';
      slide.elements.push(E('text', {
        name: '제목', x: W * 0.07, y: H * 0.08, w: W * 0.8, h: H * 0.1,
        text: '분기 실적', fontSize: Math.round(W * 0.032), fontWeight: 700, color: '#101828'
      }));
      var tb = E('table', { name: '실적 표', x: W * 0.07, y: H * 0.23, w: W * 0.58, h: H * 0.58 });
      tb.cells = [
        [{ text: '구분' }, { text: 'Q1' }, { text: 'Q2' }, { text: 'Q3' }],
        [{ text: '매출' }, { text: '120' }, { text: '185' }, { text: '240' }],
        [{ text: '성장률' }, { text: '8%' }, { text: '12%' }, { text: '19%' }]
      ];
      tb.cols = 4;
      tb.name = '실적 표';
      slide.elements.push(tb);
      slide.elements.push(E('rect', { name: '요약 배경', x: W * 0.69, y: H * 0.23, w: W * 0.24, h: H * 0.58, radius: 16, fill: '#F2F0FF' }));
      slide.elements.push(E('text', {
        name: '요약', x: W * 0.72, y: H * 0.27, w: W * 0.18, h: H * 0.5,
        text: '핵심 요약\n· 3분기 최고치\n· 성장률 가속',
        fontSize: Math.round(W * 0.015), color: '#3C4658', lineHeight: 1.7
      }));
    } else if (kind === 'chart') {
      name = '차트';
      slide.elements.push(E('text', {
        name: '제목', x: W * 0.07, y: H * 0.07, w: W * 0.8, h: H * 0.1,
        text: '월별 지표', fontSize: Math.round(W * 0.032), fontWeight: 700, color: '#101828'
      }));
      slide.elements.push(E('chart', { name: '월별 차트', x: W * 0.07, y: H * 0.2, w: W * 0.56, h: H * 0.66 }));
      slide.elements.push(E('text', {
        name: '설명', x: W * 0.67, y: H * 0.22, w: W * 0.26, h: H * 0.5,
        text: '차트 옆 설명\n· 데이터를 편집하려면\n  인스펙터에서 수정',
        fontSize: Math.round(W * 0.015), color: '#4A5468', lineHeight: 1.7
      }));
    } else {
      name = '빈 슬라이드';
    }
    slide.name = name;
    return slide;
  };

  /* ────────────────────────────── seed demo deck ────────────────────────────── */
  FD.seedDoc = function () {
    var doc = { app: 'figdeck', version: 2, title: 'Product Deck', aspect: '16:9', slideW: 1280, slideH: 720, slides: [] };

    /* — slide 1 : cover — */
    var s1 = { id: FD.uid('sl_'), name: '커버', background: '#0E1117', elements: [], notes: '커버 슬라이드 — 제품 이름과 한 줄 소개를 먼저 말합니다.', transition: 'fade' };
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
    var s2 = { id: FD.uid('sl_'), name: '핵심 기능', background: '#F7F8FB', elements: [], notes: '', transition: 'fade' };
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
    var s3 = { id: FD.uid('sl_'), name: '지표', background: '#FFFFFF', elements: [], notes: '마지막 달이 가장 높습니다.', transition: 'none' };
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

    /* 저장 상태: 'saved' | 'pending' | 'saving' | 'error' | 'conflict' | 'read-error' */
    saveState: 'saved',
    saveDetail: null,
    loadState: 'idle',          /* 'ok' | 'not_found' | 'error' */
    loadError: '',

    init: function () {
      var self = this;
      return FD.store.loadDoc().then(function (res) {
        self.loadState = res.status;
        self.loadError = res.error || '';
        if (res.status === 'ok') {
          self.doc = self.normalize(res.doc);
          self.doc.docId = res.docId || self.doc.docId;
          self.doc.rev = res.rev || 0;
          self.saveState = 'saved';
        } else if (res.status === 'not_found') {
          self.doc = FD.seedDoc();
          self.doc.docId = FD.uid('doc_');
          self.doc.rev = 0;
          self.saveState = 'saved';
        } else {
          /* 읽기 실패 — 데모 덱으로 덮어쓰지 않는다. 편집은 잠그고 복구 UI를 띄운다. */
          self.doc = FD.createDoc();
          self.doc.title = '읽기 오류 — 복구가 필요합니다';
          self.doc.docId = FD.uid('doc_');
          self.doc.rev = 0;
          self.saveState = 'read-error';
          self.saveDetail = { error: self.loadError };
        }
        FD.state.currentSlideId = self.doc.slides[0].id;
        if (res.status === 'not_found') self.saveNow();   /* 첫 실행 — 빈 슬롯에 새 덱을 만든다 */
        return self.doc;
      });
    },

    /* 저장된 문서를 다시 읽는다 (읽기 오류 화면의 재시도) */
    reloadFromStore: function () {
      var self = this;
      return FD.store.loadDoc().then(function (res) {
        if (res.status !== 'ok') {
          self.loadState = res.status;
          self.loadError = res.error || '';
          if (res.status === 'error') self.setSaveState('read-error', { error: self.loadError });
          return { status: res.status, error: self.loadError };
        }
        self.loadState = 'ok';
        self.loadError = '';
        self.doc = self.normalize(res.doc);
        self.doc.docId = res.docId || self.doc.docId;
        self.doc.rev = res.rev || 0;
        self.undoStack = [];
        self.redoStack = [];
        FD.state.currentSlideId = self.doc.slides[0].id;
        FD.state.selection = [];
        FD.state.slideSelection = [];
        self.setSaveState('saved');
        FD.bus && FD.bus.emit('doc');
        FD.bus && FD.bus.emit('slide');
        return { status: 'ok', doc: self.doc };
      });
    },

    normalize: function (doc) {
      doc.docId = doc.docId || null;
      doc.rev = typeof doc.rev === 'number' ? doc.rev : 0;
      doc.slideW = doc.slideW || 1280;
      doc.slideH = doc.slideH || 720;
      doc.aspect = doc.aspect || '16:9';
      doc.title = doc.title || 'Untitled deck';
      doc.version = doc.version || 2;
      var normEl = function (el) {
        var def = FD.newElement(el.type || 'rect');
        var merged = Object.assign({}, def, el);
        merged.id = el.id || def.id;
        if (FD.isContainer(merged)) {
          merged.children = (el.children || []).map(normEl);
        }
        if (merged.type === 'frame' && merged.clipContent == null) merged.clipContent = true;
        if (merged.type === 'instance' && el.self) {
          merged.self = Object.assign({}, def, el.self);
          merged.self.children = [];
        }
        if (merged.type === 'table') {
          var cells = el.cells || [];
          var rows = Math.max(1, el.rows || cells.length || 1);
          var cols = Math.max(1, el.cols || (cells[0] && cells[0].length) || 1);
          merged.cells = [];
          for (var r = 0; r < rows; r++) {
            var row = [];
            for (var c = 0; c < cols; c++) {
              row.push(Object.assign({ text: '', fill: null, color: null, bold: null, align: null },
                (cells[r] && cells[r][c]) || {}));
            }
            merged.cells.push(row);
          }
          merged.rows = rows; merged.cols = cols;
        }
        if (merged.type === 'chart') {
          merged.values = (el.values || merged.values || []).map(function (v) { return parseFloat(v) || 0; });
          merged.labels = (el.labels || merged.labels || []).map(String);
        }
        if (!merged.name) merged.name = FD.defaultName(merged);
        return merged;
      };
      doc.slides = (doc.slides || []).map(function (s) {
        s.id = s.id || FD.uid('sl_');
        s.background = s.background || '#FFFFFF';
        s.notes = s.notes || '';
        s.transition = s.transition || 'none';
        s.elements = (s.elements || []).map(normEl);
        return s;
      });
      if (!doc.slides.length) doc.slides.push(FD.blankSlide(doc, '슬라이드 1'));
      doc.components = (doc.components || []).filter(function (c) { return c && c.id; }).map(function (c) {
        return { id: c.id, name: c.name || '컴포넌트', masterId: c.masterId || null };
      });
      return doc;
    },

    /* ---------- history ---------- */
    capture: function () { this.pending = JSON.stringify(this.doc); },

    commit: function () {
      if (this.pending == null) return;
      if (FD.components) FD.components.syncAll();
      var now = JSON.stringify(this.doc);
      if (now !== this.pending) {
        this.undoStack.push(this.pending);
        if (this.undoStack.length > 80) this.undoStack.shift();
        this.redoStack.length = 0;
        this.setSaveState('pending');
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
      this.doc.slides.forEach(function (s) {
        FD.walkSlide(s, function (e) { ids[e.id] = s.id; });
      });
      var cur = this.slide(FD.state.currentSlideId);
      if (!cur) FD.state.currentSlideId = this.doc.slides[0].id;
      FD.state.selection = FD.state.selection.filter(function (id) {
        return ids[id] && ids[id] === FD.state.currentSlideId;
      });
      FD.state.slideSelection = FD.state.slideSelection.filter(function (id) { return !!this.slide(id); }, this);
      FD.state.cellSel = null;
      this.setSaveState('pending');
      this.save();
      FD.bus && FD.bus.emit('doc');
    },

    /* ---------- persistence ---------- */
    save: FD.debounce ? null : function () {},

    setSaveState: function (state, detail) {
      this.saveState = state;
      this.saveDetail = detail || null;
      FD.bus && FD.bus.emit('save-status', state, detail || null);
    },

    /* 실제 쓰기가 끝나기 전에는 절대 'saved'를 내지 않는다 */
    persist: function (opts) {
      var self = this;
      var doc = this.doc;
      if (!doc) return Promise.resolve({ status: 'noop' });
      if (this.loadState === 'error' || this.saveState === 'read-error') {
        this.setSaveState('read-error', { error: this.loadError });
        return Promise.resolve({ status: 'blocked', reason: 'read-error' });
      }
      if (this.saveState === 'conflict' && !(opts && opts.force)) {
        /* 충돌을 사용자가 정리할 때까지 저장 슬롯은 그대로 둔다 (사본만 늘어나는 것을 막음) */
        return Promise.resolve({ status: 'blocked', reason: 'conflict' });
      }
      if (this._inflight) {
        this._queued = true;
        return this._inflight;
      }
      this.setSaveState('saving');
      var job = FD.store.saveDoc(doc, opts || {}).then(function (res) {
        if (res && res.status === 'saved') {
          doc.rev = res.rev;
          self.loadState = 'ok';          /* 첫 실행(not_found) 이후에는 정상 상태 */
          self.setSaveState('saved', res);
          FD.bus && FD.bus.emit('saved', res);
        } else if (res && res.status === 'conflict') {
          self.setSaveState('conflict', res);
          FD.bus && FD.bus.emit('save-conflict', res);
        } else {
          self.setSaveState('error', res || {});
          FD.bus && FD.bus.emit('save-error', res || {});
        }
        return res;
      }, function (err) {
        var res = { status: 'error', error: String((err && err.message) || err) };
        self.setSaveState('error', res);
        FD.bus && FD.bus.emit('save-error', res);
        return res;
      }).then(function (res) {
        self._inflight = null;
        if (self._queued) {
          self._queued = false;
          if (res && res.status === 'conflict') return res;   /* 충돌 후 자동 재시도 금지 */
          return self.persist();
        }
        return res;
      });
      this._inflight = job;
      return job;
    },

    autosave: function () { return this.persist(); },
    saveNow: function () { return this.persist(); },

    /* 읽기 오류 상태에서 사용자가 명시적으로 고른 '새 덱 시작' — 저장 슬롯을 덮어쓴다(경고 후에만) */
    startNewDeck: function () {
      var self = this;
      this.doc = FD.seedDoc();
      this.doc.docId = FD.uid('doc_');
      this.doc.rev = 0;
      this.loadState = 'ok';
      this.loadError = '';
      this.undoStack = [];
      this.redoStack = [];
      FD.state.currentSlideId = this.doc.slides[0].id;
      FD.state.selection = [];
      FD.state.slideSelection = [];
      this.setSaveState('pending');
      FD.bus && FD.bus.emit('doc');
      FD.bus && FD.bus.emit('slide');
      if (FD.report) FD.report.hideBanner();
      return this.persist({ force: true });
    },

    /* 읽기 오류 상태에서 사용자가 새 문서를 열었을 때 잠금을 푼다 */
    clearReadError: function () {
      if (this.loadState !== 'error' && this.saveState !== 'read-error') return;
      this.loadState = 'ok';
      this.loadError = '';
      this.setSaveState('pending');
    },

    /* 충돌한 내 편집을 새 문서로 떼어내 저장 */
    detachToNewDoc: function () {
      var self = this;
      var doc = this.doc;
      if (!doc) return Promise.resolve({ status: 'error' });
      this.setSaveState('saving');
      return FD.store.detachDoc(doc).then(function (res) {
        if (res && res.status === 'saved') {
          doc.rev = res.rev;
          self.setSaveState('saved', res);
          FD.bus && FD.bus.emit('saved', res);
        } else {
          self.setSaveState('error', res || {});
          FD.bus && FD.bus.emit('save-error', res || {});
        }
        return res;
      });
    },

    /* ---------- recovery snapshots ---------- */
    snapshot: function (opts) {
      var doc = this.doc;
      if (!doc || this.loadState === 'error') return Promise.resolve(null);
      return FD.store.addSnapshot(doc, opts || {}).catch(function () { return null; });
    },

    /* 가져오기·불러오기 직전에 자동 복구 지점을 남긴다 (기다리지 않고 진행하되, 실패는 삼킨다) */
    snapshotBefore: function (label, reason) {
      return this.snapshot({ kind: 'auto', label: label, reason: reason || '' });
    },

    listSnapshots: function () { return FD.store.listSnapshots(); },
    getSnapshot: function (id) { return FD.store.getSnapshot(id); },
    deleteSnapshot: function (id) { return FD.store.deleteSnapshot(id); },

    /* 복구 기록의 문서를 새 사본으로 연다 — 지금 편집 중인 내용도 먼저 복구 기록에 남긴다 */
    restoreSnapshot: function (id, meta) {
      var self = this;
      return FD.store.getSnapshot(id).then(function (entry) {
        if (!entry || !entry.doc || !Array.isArray(entry.doc.slides)) throw new Error('복구 사본을 찾을 수 없습니다');
        var before = self.doc && self.loadState !== 'error'
          ? self.snapshot({ kind: 'auto', label: '복구 전 상태', reason: '복구 사본을 열기 직전' })
          : Promise.resolve(null);
        return before.then(function () {
          var doc = self.normalize(entry.doc);
          doc.docId = FD.uid('doc_');            /* 새 사본 — 다른 탭과 충돌하지 않는다 */
          doc.rev = 0;
          doc.title = (doc.title || 'Untitled deck') + ' (복구본)';
          self.doc = doc;
          self.loadState = 'ok';
          self.undoStack = [];
          self.redoStack = [];
          FD.state.currentSlideId = doc.slides[0].id;
          FD.state.selection = [];
          FD.state.slideSelection = [];
          FD.state.cellSel = null;
          self.setSaveState('pending');
          FD.bus && FD.bus.emit('doc');
          FD.bus && FD.bus.emit('slide');
          if (FD.report) FD.report.hideBanner();
          return self.saveNow().then(function () { return doc; });
        });
      });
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
          var grp = s.elements[j];
          if (grp.type === 'group') {
            for (var k = 0; k < (grp.children || []).length; k++) {
              if (grp.children[k].id === elId) return { slide: s, el: grp.children[k], index: k, parent: grp };
            }
          }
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
      if (!FD.state.selection.length) FD.state.cellSel = null;
      FD.bus && FD.bus.emit('selection');
    },
    clearSelection: function () {
      if (!FD.state.selection.length) return;
      FD.state.selection = [];
      FD.state.cellSel = null;
      FD.bus && FD.bus.emit('selection');
    },
    setCurrentSlide: function (id) {
      if (FD.state.currentSlideId === id) return;
      FD.state.currentSlideId = id;
      FD.state.selection = [];
      FD.state.cellSel = null;
      FD.bus && FD.bus.emit('slide');
    },

    /* ---------- slides ---------- */
    addSlide: function (afterId, preset) {
      var self = this, slide;
      this.tx(function () {
        slide = preset && preset !== 'blank' ? FD.buildPreset(preset, self.doc) : FD.blankSlide(self.doc, '슬라이드 ' + (self.doc.slides.length + 1));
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
        copy.elements.forEach(function (e) { FD.reid(e); });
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

    setNotes: function (id, text) {
      var s = this.slide(id || FD.state.currentSlideId);
      if (!s) return;
      this.tx(function () { s.notes = text; });
      FD.bus.emit('doc');
    },

    setTransition: function (id, kind) {
      var s = this.slide(id || FD.state.currentSlideId);
      if (!s) return;
      this.tx(function () { s.transition = kind; });
      FD.bus.emit('doc');
    },

    setAspect: function (aspect) {
      var self = this;
      if (this.doc.aspect === aspect) return;
      this.tx(function () {
        var nextW = aspect === '4:3' ? 960 : 1280;
        var ratio = nextW / self.doc.slideW;
        self.doc.slides.forEach(function (s) {
          s.elements.forEach(function scale(e) {
            e.x = FD.round(e.x * ratio, 1);
            e.w = FD.round(e.w * ratio, 1);
            if (e.children) e.children.forEach(scale);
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
      FD.state.cellSel = null;
      FD.bus.emit('doc');
    },

    duplicateElements: function (ids) {
      var self = this;
      var s = this.slide(FD.state.currentSlideId);
      if (!s) return [];
      var copies = [];
      this.tx(function () {
        s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; }).forEach(function (e) {
          var c = FD.reid(FD.clone(e));
          c.x = FD.round(e.x + 24, 1);
          c.y = FD.round(e.y + 24, 1);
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
      if (!loc || loc.parent) return;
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
    },

    /* ---------- grouping ---------- */
    groupSelection: function () {
      var s = this.current();
      if (!s) return null;
      var ids = FD.state.selection.slice();
      var els = s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; });
      if (els.length < 2) { FD.toast('그룹으로 묶으려면 2개 이상 선택하세요', true); return null; }
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      els.forEach(function (e) {
        minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
        maxX = Math.max(maxX, e.x + e.w); maxY = Math.max(maxY, e.y + e.h);
      });
      var bx = FD.round(minX, 1), by = FD.round(minY, 1);
      var group = FD.newElement('group', {
        x: bx, y: by, w: FD.round(maxX - minX, 1), h: FD.round(maxY - minY, 1),
        name: '그룹 (' + els.length + ')'
      });
      group.children = els.map(function (e) {
        var c = FD.clone(e);
        c.x = FD.round(c.x - bx, 1);
        c.y = FD.round(c.y - by, 1);
        return c;
      });
      var topIndex = Math.max.apply(null, els.map(function (e) { return s.elements.indexOf(e); }));
      var before = s.elements.slice(0, topIndex).filter(function (e) { return ids.indexOf(e.id) < 0; }).length;
      this.tx(function () {
        s.elements = s.elements.filter(function (e) { return ids.indexOf(e.id) < 0; });
        s.elements.splice(before, 0, group);
      });
      FD.state.selection = [group.id];
      FD.state.cellSel = null;
      FD.bus.emit('doc');
      return group;
    },

    ungroupSelection: function (ids) {
      var self = this;
      var s = this.current();
      if (!s) return [];
      ids = ids || FD.state.selection.slice();
      var groups = s.elements.filter(function (e) {
        return ids.indexOf(e.id) >= 0 && (e.type === 'group' || e.type === 'frame');
      });
      if (!groups.length) { FD.toast('그룹을 선택하세요', true); return []; }
      var out = [];
      this.tx(function () {
        groups.forEach(function (g) {
          var i = s.elements.indexOf(g);
          var cx = g.x + g.w / 2, cy = g.y + g.h / 2;
          var a = (g.rotation || 0) * Math.PI / 180;
          var kids = (g.children || []).map(function (c) {
            var k = FD.clone(c);
            k.x = FD.round(g.x + k.x, 1);
            k.y = FD.round(g.y + k.y, 1);
            if (g.rotation) {
              var kx = k.x + k.w / 2, ky = k.y + k.h / 2;
              var nx = cx + (kx - cx) * Math.cos(a) - (ky - cy) * Math.sin(a);
              var ny = cy + (kx - cx) * Math.sin(a) + (ky - cy) * Math.cos(a);
              k.x = FD.round(nx - k.w / 2, 1);
              k.y = FD.round(ny - k.h / 2, 1);
              k.rotation = FD.round((((k.rotation || 0) + g.rotation) % 360), 1);
            }
            if (!k.name) k.name = FD.defaultName(k);
            out.push(k);
            return k;
          });
          s.elements.splice.apply(s.elements, [i, 1].concat(kids));
        });
      });
      FD.state.selection = out.map(function (k) { return k.id; });
      FD.state.cellSel = null;
      FD.bus.emit('doc');
      return out;
    },

    /* ---------- table ops ---------- */
    tableAddRow: function (el) {
      if (!el || el.type !== 'table') return;
      var self = this;
      this.tx(function () {
        var row = [];
        for (var c = 0; c < el.cols; c++) row.push({ text: '', fill: null, color: null, bold: null, align: null });
        el.cells.push(row);
        el.rows = el.cells.length;
        el.name = FD.defaultName(el) === el.name ? el.name : el.name;
      });
      FD.bus.emit('doc');
    },
    tableDelRow: function (el) {
      if (!el || el.type !== 'table' || el.rows <= 1) return;
      this.tx(function () { el.cells.pop(); el.rows = el.cells.length; });
      FD.bus.emit('doc');
    },
    tableAddCol: function (el) {
      if (!el || el.type !== 'table') return;
      this.tx(function () {
        el.cells.forEach(function (r, i) {
          r.push({ text: i === 0 && el.headerRow ? '항목 ' + (r.length + 1) : '', fill: null, color: null, bold: null, align: null });
        });
        el.cols = el.cells[0].length;
      });
      FD.bus.emit('doc');
    },
    tableDelCol: function (el) {
      if (!el || el.type !== 'table' || el.cols <= 1) return;
      this.tx(function () {
        el.cells.forEach(function (r) { r.pop(); });
        el.cols = el.cells[0].length;
      });
      FD.bus.emit('doc');
    },
    setCell: function (el, r, c, patch, commit) {
      if (!el || el.type !== 'table' || !el.cells[r] || !el.cells[r][c]) return;
      if (commit === false) {
        if (!this._cellPending) { this.capture(); this._cellPending = true; }
        Object.assign(el.cells[r][c], patch);
        return;
      }
      this.tx(function () { Object.assign(el.cells[r][c], patch); });
      FD.bus.emit('doc');
    },
    commitCells: function () {
      if (!this._cellPending) return;
      this._cellPending = false;
      this.commit();
      FD.bus.emit('doc');
    },

    /* ---------- chart ops ---------- */
    setChartType: function (el, type) {
      if (!el || el.type !== 'chart') return;
      this.tx(function () { el.chartType = type; el.name = FD.defaultName(el); });
      FD.bus.emit('doc');
    },
    setChartData: function (el, labels, values) {
      if (!el || el.type !== 'chart') return;
      this.tx(function () { el.labels = labels; el.values = values; });
      FD.bus.emit('doc');
    },

    /* ---------- z-order / lock / visibility ---------- */
    arrange: function (ids, mode) {
      var s = this.current();
      if (!s) return;
      var sel = s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; });
      if (!sel.length) return;
      var self = this;
      this.tx(function () {
        var arr = s.elements.slice();
        if (mode === 'front') {
          s.elements = arr.filter(function (e) { return ids.indexOf(e.id) < 0; }).concat(sel);
        } else if (mode === 'back') {
          s.elements = sel.concat(arr.filter(function (e) { return ids.indexOf(e.id) < 0; }));
        } else if (mode === 'forward') {
          for (var i = arr.length - 2; i >= 0; i--) {
            if (ids.indexOf(arr[i].id) >= 0 && ids.indexOf(arr[i + 1].id) < 0) {
              var t = arr[i]; arr[i] = arr[i + 1]; arr[i + 1] = t;
            }
          }
          s.elements = arr;
        } else if (mode === 'backward') {
          for (var j = 1; j < arr.length; j++) {
            if (ids.indexOf(arr[j].id) >= 0 && ids.indexOf(arr[j - 1].id) < 0) {
              var k = arr[j]; arr[j] = arr[j - 1]; arr[j - 1] = k;
            }
          }
          s.elements = arr;
        }
      });
      FD.bus.emit('doc');
    },

    setLocked: function (ids, locked) {
      var s = this.current();
      if (!s) return 0;
      var els = s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; });
      if (!els.length) return 0;
      this.tx(function () { els.forEach(function (e) { e.locked = !!locked; }); });
      FD.bus.emit('doc');
      return els.length;
    },

    setHidden: function (ids, hidden) {
      var s = this.current();
      if (!s) return 0;
      var els = s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; });
      if (!els.length) return 0;
      this.tx(function () { els.forEach(function (e) { e.visible = hidden ? false : true; }); });
      FD.state.selection = FD.state.selection.filter(function (id) { return !hidden || ids.indexOf(id) < 0; });
      FD.bus.emit('doc');
      return els.length;
    },

    /* ---------- containers: frame ---------- */
    /* wrap the given (or selected) top-level elements in a frame or group */
    wrapSelection: function (kind, ids) {
      var s = this.current();
      if (!s) return null;
      ids = (ids || FD.state.selection).slice();
      var els = s.elements.filter(function (e) { return ids.indexOf(e.id) >= 0; });
      if (!els.length) { FD.toast('감쌀 요소를 선택하세요', true); return null; }
      if (els.length === 1 && el_isContainer(els[0]) && kind === 'frame') {
        /* already a container — just mark it as a frame when it is a plain group */
        var only = els[0];
        if (only.type === 'group') {
          this.tx(function () { only.type = 'frame'; only.fill = '#FFFFFF'; only.clipContent = false; });
          FD.bus.emit('doc');
          return only;
        }
      }
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      els.forEach(function (e) {
        minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
        maxX = Math.max(maxX, e.x + e.w); maxY = Math.max(maxY, e.y + e.h);
      });
      var bx = FD.round(minX, 1), by = FD.round(minY, 1);
      var box = FD.newElement(kind === 'frame' ? 'frame' : 'group', {
        x: bx, y: by, w: FD.round(Math.max(1, maxX - minX), 1), h: FD.round(Math.max(1, maxY - minY), 1),
        name: kind === 'frame' ? '프레임' : ('그룹 (' + els.length + ')')
      });
      if (kind === 'frame') { box.fill = '#FFFFFF'; box.clipContent = false; }
      box.children = els.map(function (e) {
        var c = FD.clone(e);
        c.x = FD.round(c.x - bx, 1);
        c.y = FD.round(c.y - by, 1);
        return c;
      });
      var topIndex = Math.max.apply(null, els.map(function (e) { return s.elements.indexOf(e); }));
      var before = s.elements.slice(0, topIndex).filter(function (e) { return ids.indexOf(e.id) < 0; }).length;
      this.tx(function () {
        s.elements = s.elements.filter(function (e) { return ids.indexOf(e.id) < 0; });
        s.elements.splice(before, 0, box);
      });
      FD.state.selection = [box.id];
      FD.state.cellSel = null;
      FD.bus.emit('doc');
      return box;
    },

    /* ---------- slide multi-selection ---------- */
    setSlideSelection: function (ids, primaryId, keepAnchor) {
      var valid = (ids || []).filter(function (id) { return !!this.slide(id); }, this);
      FD.state.slideSelection = valid;
      if (primaryId && valid.indexOf(primaryId) >= 0) FD.state.currentSlideId = primaryId;
      else if (valid.length) FD.state.currentSlideId = valid[valid.length - 1];
      if (!keepAnchor) FD.state.slideAnchor = primaryId || FD.state.currentSlideId;
      FD.state.selection = [];
      FD.state.cellSel = null;
      FD.bus.emit('doc');
      FD.bus.emit('slide-selection');
      return valid;
    },
    selectedSlideIds: function () {
      var self = this;
      var list = (FD.state.slideSelection || []).filter(function (id) { return !!self.slide(id); });
      if (!list.length && FD.state.currentSlideId) list = [FD.state.currentSlideId];
      return list;
    },
    slideRange: function (fromId, toId) {
      var a = this.indexOfSlide(fromId), b = this.indexOfSlide(toId);
      if (a < 0 || b < 0) return toId ? [toId] : [];
      var lo = Math.min(a, b), hi = Math.max(a, b), out = [];
      for (var i = lo; i <= hi; i++) out.push(this.doc.slides[i].id);
      return out;
    },

    /* copy slides into a portable payload (ids are re-made on paste) */
    snapshotSlides: function (ids) {
      var self = this;
      var list = (ids && ids.length ? ids : this.selectedSlideIds()).map(function (id) {
        return self.slide(id);
      }).filter(Boolean);
      var slideCopies = FD.clone(list);
      /* components whose master lives on one of these slides travel with them */
      var used = {};
      slideCopies.forEach(function (s) {
        FD.walkSlide(s, function (el) {
          if (el.componentId) used[el.componentId] = true;
          if (el.isMaster && el.componentId) used[el.componentId] = true;
        });
      });
      var comps = (this.doc.components || []).filter(function (c) { return used[c.id]; }).map(FD.clone);
      return {
        app: 'figdeck', kind: 'slides', version: 2,
        slideW: this.doc.slideW, slideH: this.doc.slideH, aspect: this.doc.aspect,
        createdAt: new Date().toISOString(),
        components: comps,
        slides: slideCopies
      };
    },

    /* insert slides after `afterId` (defaults to the current slide); returns new ids */
    pasteSlides: function (payload, afterId, atStart) {
      if (!payload || !payload.slides || !payload.slides.length) return [];
      var self = this;
      var sx = (payload.slideW || this.doc.slideW) ? this.doc.slideW / (payload.slideW || this.doc.slideW) : 1;
      var made = [];
      var known = {};
      (this.doc.components || []).forEach(function (c) { known[c.id] = true; });

      var remap = function (el, map) {
        var old = el.id;
        el.id = FD.uid('el_');
        map[old] = el.id;
        (el.children || []).forEach(function (c) { remap(c, map); });
        return el;
      };

      this.tx(function () {
        var at = atStart === true ? 0 : (afterId ? self.indexOfSlide(afterId) + 1 : self.indexOfSlide(FD.state.currentSlideId) + 1);
        var compMap = {};
        payload.slides.forEach(function (src) {
          var copy = FD.clone(src);
          copy.id = FD.uid('sl_');
          var map = {};
          copy.elements = (copy.elements || []).map(function (e) { return remap(FD.clone(e), map); });
          if (Math.abs(sx - 1) > 0.001) copy.elements.forEach(function (e) { scaleTo(e, sx); });

          /* component masters that came with the slides become real components again */
          (payload.components || []).forEach(function (comp) {
            if (compMap[comp.id] || !map[comp.masterId]) return;
            var newComp = { id: FD.uid('cmp_'), name: comp.name || '컴포넌트', masterId: map[comp.masterId] };
            FD.model.doc.components = FD.model.doc.components || [];
            FD.model.doc.components.push(newComp);
            known[newComp.id] = true;
            compMap[comp.id] = newComp.id;
            FD.walkSlide(copy, function (el) { if (el.id === newComp.masterId) { el.isMaster = true; el.componentId = newComp.id; } });
          });

          FD.walkSlide(copy, function (el) {
            if (!el.componentId) return;
            if (compMap[el.componentId]) el.componentId = compMap[el.componentId];
            else if (!known[el.componentId]) { el.componentId = null; delete el.isMaster; }
          });

          self.doc.slides.splice(at++, 0, copy);
          made.push(copy.id);
        });
      });
      FD.state.slideSelection = made.slice();
      FD.state.selection = [];
      if (made.length) FD.state.currentSlideId = made[0];
      FD.bus.emit('doc');
      FD.bus.emit('slide-selection');
      return made;
    },

    duplicateSlides: function (ids) {
      var self = this;
      var list = (ids && ids.length ? ids : this.selectedSlideIds()).slice();
      if (!list.length) return [];
      var made = [];
      this.tx(function () {
        list.forEach(function (id) {
          var idx = self.indexOfSlide(id);
          var src = self.doc.slides[idx];
          if (!src) return;
          var copy = FD.clone(src);
          copy.id = FD.uid('sl_');
          copy.name = src.name + ' 복사';
          copy.elements = (copy.elements || []).map(function (e) { return FD.reid(FD.clone(e)); });
          self.doc.slides.splice(idx + 1 + made.length, 0, copy);
          made.push(copy.id);
        });
      });
      FD.state.slideSelection = made.slice();
      FD.state.selection = [];
      if (made.length) FD.state.currentSlideId = made[0];
      FD.bus.emit('doc');
      FD.bus.emit('slide-selection');
      return made;
    },

    deleteSlides: function (ids) {
      var self = this;
      var list = (ids && ids.length ? ids : this.selectedSlideIds()).slice()
        .filter(function (id) { return !!self.slide(id); });
      if (!list.length) return 0;
      if (this.doc.slides.length - list.length < 1) { FD.toast('마지막 슬라이드는 삭제할 수 없어요', true); return 0; }
      var nextIdx = this.indexOfSlide(list[0]);
      this.tx(function () {
        self.doc.slides = self.doc.slides.filter(function (s) { return list.indexOf(s.id) < 0; });
      });
      var next = this.doc.slides[Math.min(nextIdx, this.doc.slides.length - 1)];
      FD.state.currentSlideId = next.id;
      FD.state.slideSelection = [next.id];
      FD.state.selection = [];
      FD.bus.emit('doc');
      FD.bus.emit('slide-selection');
      return list.length;
    },

    /* move a block of selected slides one place up (-1) or down (+1) */
    moveSlides: function (ids, dir) {
      var self = this;
      var list = (ids && ids.length ? ids : this.selectedSlideIds()).slice();
      var indexes = list.map(function (id) { return self.indexOfSlide(id); })
        .filter(function (i) { return i >= 0; }).sort(function (a, b) { return a - b; });
      if (!indexes.length) return false;
      if (dir < 0 && indexes[0] === 0) return false;
      if (dir > 0 && indexes[indexes.length - 1] === this.doc.slides.length - 1) return false;
      this.tx(function () {
        var order = dir < 0 ? indexes : indexes.slice().reverse();
        var arr = self.doc.slides;
        order.forEach(function (i) {
          var j = i + dir;
          var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        });
      });
      FD.bus.emit('doc');
      FD.bus.emit('slide-selection');
      return true;
    }
  };

  function el_isContainer(el) {
    return !!el && (el.type === 'group' || el.type === 'frame' || el.type === 'instance');
  }

  /* scale an element tree into a different slide width */
  function scaleTo(el, s) {
    el.x = FD.round(el.x * s, 1);
    el.y = FD.round(el.y * s, 1);
    el.w = FD.round(el.w * s, 1);
    el.h = FD.round(el.h * s, 1);
    (el.children || []).forEach(function (c) { scaleTo(c, s); });
  }

  model.save = FD.debounce(function () { model.autosave(); }, 350);

  /* ───────────────────── style copy / paste (Ctrl+Alt+C · Ctrl+Alt+V) ───────────────────── */
  var STYLE_KEYS = [
    'fill', 'fillType', 'gradient', 'stroke', 'strokeWidth', 'radius', 'shadow', 'opacity',
    'fontFamily', 'fontSize', 'fontWeight', 'align', 'valign', 'color', 'lineHeight', 'letterSpacing',
    'bullet', 'textPad', 'clipContent',
    'headerRow', 'headerFill', 'headerColor', 'borderColor', 'borderWidth', 'cellPad',
    'chartType', 'seriesName', 'chartTitle', 'showLegend', 'palette'
  ];

  FD.styles = {
    copied: null,
    copy: function (els) {
      if (!els || !els.length) return null;
      var src = els[0];
      var style = { type: src.type, name: src.name };
      STYLE_KEYS.forEach(function (k) {
        if (src[k] !== undefined) style[k] = FD.clone(src[k]);
      });
      this.copied = style;
      return style;
    },
    paste: function (els) {
      var style = this.copied;
      if (!style || !els || !els.length) return 0;
      var n = 0;
      FD.model.tx(function () {
        els.forEach(function (el) {
          STYLE_KEYS.forEach(function (k) {
            if (style[k] === undefined) return;
            if (k === 'clipContent' && el.type !== 'frame') return;
            el[k] = FD.clone(style[k]);
          });
          n++;
        });
      });
      FD.bus.emit('doc');
      return n;
    }
  };

  FD.model = model;
})(window.FD);
