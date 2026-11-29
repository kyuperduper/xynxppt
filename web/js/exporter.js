/* figdeck — native .pptx export (PptxGenJS) + JSON save/load */
(function (FD) {
  'use strict';

  var PX_PER_IN = 96;          /* 1280px = 13.333in (16:9 wide), 960px = 10in (4:3) */
  var PT_PER_PX = 72 / 96;     /* 1px = 0.75pt */

  function hex6(c) {
    var h = FD.normHex(c);
    return h ? h.slice(1).toUpperCase() : '000000';
  }
  function inch(px) { return FD.round(px / PX_PER_IN, 4); }
  function pt(px) { return FD.round(px * PT_PER_PX, 2); }

  function fillOf(el) {
    var transparency = Math.round((1 - (el.opacity == null ? 1 : el.opacity)) * 100);
    if (!el.fill) return { color: 'FFFFFF', transparency: 100 };
    return { color: hex6(el.fill), transparency: FD.clamp(transparency, 0, 100) };
  }

  function lineOf(el) {
    if (!el.stroke || !(el.strokeWidth > 0)) return { color: 'FFFFFF', transparency: 100, width: 0 };
    return {
      color: hex6(el.stroke),
      width: pt(el.strokeWidth),
      transparency: FD.clamp(Math.round((1 - (el.opacity == null ? 1 : el.opacity)) * 100), 0, 100),
      beginArrowType: 'none',
      endArrowType: el.arrow ? 'triangle' : 'none'
    };
  }

  function linePoints(el) {
    var p1 = { x: el.x + (el.flipX ? el.w : 0), y: el.y + (el.flipY ? el.h : 0) };
    var p2 = { x: el.x + (el.flipX ? 0 : el.w), y: el.y + (el.flipY ? 0 : el.h) };
    return { p1: p1, p2: p2 };
  }

  /* build one PptxGenJS presentation object from the document */
  function buildPresentation() {
    if (typeof PptxGenJS === 'undefined') throw new Error('PptxGenJS 라이브러리를 찾을 수 없습니다');
    var doc = FD.model.doc;
    var pptx = new PptxGenJS();
    pptx.layout = doc.slideW > doc.slideH * 1.4 ? 'LAYOUT_WIDE' : 'LAYOUT_4x3';
    pptx.author = 'XynxPPT';
    pptx.company = 'XynxPPT';
    pptx.title = doc.title || 'figdeck deck';
    pptx.subject = 'figdeck presentation';

    doc.slides.forEach(function (slide) {
      var s = pptx.addSlide();
      s.background = { color: hex6(slide.background) };

      slide.elements.forEach(function (el) {
        if (el.visible === false) return;
        var common = {
          x: inch(el.x), y: inch(el.y),
          w: inch(Math.max(1, el.w)), h: inch(Math.max(1, el.h)),
          rotate: el.rotation || 0
        };

        if (el.type === 'rect' || el.type === 'ellipse') {
          var type = el.type === 'ellipse' ? pptx.ShapeType.ellipse
            : (el.radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect);
          var opts = Object.assign({}, common, { fill: fillOf(el), line: lineOf(el) });
          if (el.type === 'rect' && el.radius > 0) opts.rectRadius = inch(Math.min(el.radius, Math.min(el.w, el.h) / 2));
          s.addShape(type, opts);
          if (el.text) addTextShape(s, el, common);
        } else if (el.type === 'line') {
          var lp = linePoints(el);
          var x = Math.min(lp.p1.x, lp.p2.x), y = Math.min(lp.p1.y, lp.p2.y);
          var w = Math.abs(lp.p2.x - lp.p1.x), h = Math.abs(lp.p2.y - lp.p1.y);
          s.addShape(pptx.ShapeType.line, {
            x: inch(x), y: inch(y), w: inch(Math.max(0.01, w)), h: inch(Math.max(0.01, h)),
            flipH: !!el.flipX, flipV: !!el.flipY,
            rotate: el.rotation || 0,
            line: lineOf(el)
          });
        } else if (el.type === 'text') {
          if (el.fill) {
            s.addShape(el.radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect,
              Object.assign({}, common, { fill: fillOf(el), line: lineOf(el) }));
          } else if (el.stroke && el.strokeWidth > 0) {
            s.addShape(pptx.ShapeType.rect,
              Object.assign({}, common, { fill: { color: 'FFFFFF', transparency: 100 }, line: lineOf(el) }));
          }
          addTextShape(s, el, common);
        } else if (el.type === 'image' && el.src) {
          s.addImage(Object.assign({}, common, { data: el.src }));
        }
      });
    });
    return pptx;
  }

  function addTextShape(s, el, common) {
    if (!el.text) return;
    var opts = {
      x: common.x, y: common.y, w: common.w, h: common.h,
      rotate: common.rotate || 0,
      fontSize: pt(el.fontSize || 32),
      fontFace: el.fontFamily || 'Noto Sans KR',
      color: hex6(el.color || '#101828'),
      bold: (el.fontWeight || 400) >= 600,
      align: el.align || 'left',
      valign: el.valign === 'middle' ? 'middle' : (el.valign === 'bottom' ? 'bottom' : 'top'),
      margin: 0,
      wrap: true,
      fit: 'none',
      lineSpacing: pt((el.fontSize || 32) * (el.lineHeight || 1.25)),
      transparency: FD.clamp(Math.round((1 - (el.opacity == null ? 1 : el.opacity)) * 100), 0, 100)
    };
    s.addText(String(el.text), opts);
  }

  function safeName(s) {
    return String(s || 'deck').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'deck';
  }

  var exporter = {
    buildPresentation: buildPresentation,

    exportPptx: function () {
      var pptx = buildPresentation();
      var name = safeName(FD.model.doc.title) + '-' + new Date().toISOString().slice(0, 10) + '.pptx';
      return pptx.writeFile({ fileName: name }).then(function () {
        FD.toast('pptx 내보내기 완료 · ' + name);
        return name;
      });
    },

    exportJson: function () {
      var doc = FD.clone(FD.model.doc);
      var blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
      var name = safeName(doc.title) + '.figdeck.json';
      FD.downloadBlob(blob, name);
      FD.toast('JSON 저장 완료 · ' + name);
      return name;
    },

    loadJsonText: function (text) {
      var data = JSON.parse(text);
      if (!data || !Array.isArray(data.slides) || !data.slides.length) throw new Error('슬라이드가 없는 파일입니다');
      if (data.app && data.app !== 'figdeck') throw new Error('figdeck 문서가 아닙니다');
      FD.model.tx(function () {
        FD.model.doc = FD.model.normalize(data);
      });
      FD.state.currentSlideId = FD.model.doc.slides[0].id;
      FD.state.selection = [];
      FD.bus.emit('doc');
      FD.bus.emit('slide');
      return FD.model.doc;
    },

    loadJsonFile: function (file) {
      var self = this;
      return new Promise(function (resolve, reject) {
        var r = new FileReader();
        r.onload = function () {
          try { resolve(self.loadJsonText(String(r.result))); }
          catch (e) { reject(e); }
        };
        r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
        r.readAsText(file);
      });
    }
  };

  FD.exporter = exporter;
})(window.FD);
