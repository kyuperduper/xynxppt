/* figdeck — right-hand inspector */
(function (FD) {
  'use strict';

  var els = {};
  var colorCapture = false;

  function $(id) { return document.getElementById(id); }

  function selected() {
    return FD.model.selectedEls();
  }

  function applyToSelection(patch, geometry) {
    var list = selected();
    if (!list.length) return;
    FD.model.tx(function () {
      list.forEach(function (el, i) {
        if (geometry && i > 0) return;
        Object.keys(patch).forEach(function (k) { el[k] = patch[k]; });
      });
    });
    FD.view.render();
  }

  function bindNum(id, key, opts) {
    var el = $(id);
    if (!el) return;
    el.addEventListener('change', function () {
      var v = parseFloat(el.value);
      if (isNaN(v)) return;
      opts = opts || {};
      if (opts.min != null) v = Math.max(opts.min, v);
      if (opts.max != null) v = Math.min(opts.max, v);
      var patch = {};
      patch[key] = FD.round(v, 2);
      applyToSelection(patch, opts.geometry !== false);
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      e.stopPropagation();
    });
  }

  function bindColor(colorId, hexId, key) {
    var c = $(colorId), h = $(hexId);
    if (!c) return;
    function apply(v) {
      if (!v) return;
      if (!colorCapture) { FD.model.capture(); colorCapture = true; }
      selected().forEach(function (el) { el[key] = v; });
      FD.view.updateSelection();
      FD.view.renderLayers();
      if (FD.state.mode === 'focus') refreshLive();
    }
    c.addEventListener('input', function () { apply(c.value); if (h) h.value = c.value.toUpperCase(); });
    c.addEventListener('change', function () {
      FD.model.commit(); colorCapture = false;
      FD.view.render();
    });
    if (h) {
      h.addEventListener('change', function () {
        var v = FD.normHex(h.value);
        if (!v) { h.value = FD.hex6(selected()[0] && selected()[0][key] || '#FFFFFF'); return; }
        apply(v); FD.model.commit(); colorCapture = false;
        FD.view.render();
      });
    }
  }

  /* live update of element styles without full re-render (used while dragging a color) */
  function refreshLive() {
    var list = selected();
    list.forEach(function (el) {
      var node = document.querySelector('.el[data-el="' + el.id + '"]');
      if (!node) return;
      var face = node.querySelector('.el-face');
      if (face && (el.type === 'rect' || el.type === 'ellipse')) {
        face.style.background = el.fill ? FD.withAlpha(el.fill, 1) : 'transparent';
      }
      var t = node.querySelector('.el-text');
      if (t) t.style.color = el.color;
    });
  }

  var inspector = {
    init: function () {
      ['insp-x', 'insp-y', 'insp-w', 'insp-h', 'insp-rot', 'insp-opacity', 'insp-radius',
        'insp-stroke-w', 'insp-font-size', 'insp-text', 'insp-font', 'insp-bold',
        'insp-fill', 'insp-fill-hex', 'insp-stroke', 'insp-stroke-hex', 'insp-text-color',
        'insp-text-color-hex', 'slide-bg', 'slide-bg-hex', 'slide-size',
        'insp-stroke-on', 'sec-fill', 'sec-stroke', 'sec-text', 'sec-element', 'sec-slide',
        'insp-title', 'order-front', 'order-back', 'btn-del-el', 'btn-dup-el'
      ].forEach(function (id) { els[id] = $(id); });

      bindNum('insp-x', 'x');
      bindNum('insp-y', 'y');
      bindNum('insp-w', 'w', { min: 1 });
      bindNum('insp-h', 'h', { min: 1 });
      bindNum('insp-rot', 'rotation');
      bindNum('insp-radius', 'radius', { min: 0 });
      bindNum('insp-stroke-w', 'strokeWidth', { min: 0 });

      bindColor('insp-fill', 'insp-fill-hex', 'fill');
      bindColor('insp-stroke', 'insp-stroke-hex', 'stroke');
      bindColor('insp-text-color', 'insp-text-color-hex', 'color');

      /* opacity is shown as 0-100 % */
      els['insp-opacity'].addEventListener('change', function () {
        var v = parseFloat(els['insp-opacity'].value);
        if (!isNaN(v)) applyToSelection({ opacity: FD.round(FD.clamp(v, 0, 100) / 100, 2) }, false);
      });

      els['insp-font-size'].addEventListener('change', function () {
        var v = parseFloat(els['insp-font-size'].value);
        if (!isNaN(v)) applyToSelection({ fontSize: FD.round(v, 1) }, false);
      });
      els['insp-font'].addEventListener('change', function () {
        applyToSelection({ fontFamily: els['insp-font'].value }, false);
      });
      els['insp-bold'].addEventListener('click', function () {
        var cur = selected()[0];
        if (!cur) return;
        applyToSelection({ fontWeight: (cur.fontWeight || 400) >= 600 ? 400 : 700 }, false);
      });
      els['insp-text'].addEventListener('change', function () {
        var list = selected();
        if (!list.length) return;
        var v = els['insp-text'].value;
        FD.model.tx(function () {
          list.forEach(function (el) {
            if (el.type !== 'text') return;
            var wasAuto = el.name === FD.defaultName(el);
            el.text = v;
            if (wasAuto) el.name = FD.defaultName(el);
          });
        });
        FD.view.render();
      });
      els['insp-text'].addEventListener('keydown', function (e) { e.stopPropagation(); });
      els['insp-stroke-on'].addEventListener('change', function () {
        if (els['insp-stroke-on'].checked) {
          applyToSelection({ stroke: selected()[0] && selected()[0].stroke || '#101828', strokeWidth: 2 }, false);
        } else {
          applyToSelection({ strokeWidth: 0 }, false);
        }
      });

      document.querySelectorAll('[data-align]').forEach(function (b) {
        b.addEventListener('click', function () { align(b.dataset.align); });
      });
      document.querySelectorAll('[data-text-align]').forEach(function (b) {
        b.addEventListener('click', function () {
          applyToSelection({ align: b.dataset.textAlign }, false);
        });
      });

      els['order-front'].addEventListener('click', function () {
        selected().forEach(function (el) { FD.model.reorder(el.id, true); });
      });
      els['order-back'].addEventListener('click', function () {
        selected().slice().reverse().forEach(function (el) { FD.model.reorder(el.id, false); });
      });
      els['btn-del-el'].addEventListener('click', function () {
        var ids = selected().map(function (e) { return e.id; });
        if (ids.length) FD.model.removeElements(ids);
      });
      els['btn-dup-el'].addEventListener('click', function () {
        var ids = selected().map(function (e) { return e.id; });
        if (ids.length) FD.model.duplicateElements(ids);
      });

      /* slide background */
      function setBg(v) {
        if (!v) return;
        if (!colorCapture) { FD.model.capture(); colorCapture = true; }
        FD.model.current().background = v;
        var c = FD.view.canvasFor(FD.state.currentSlideId);
        if (c) c.style.background = v;
        var t = document.querySelector('.slide-item.active .slide-canvas');
        if (t) t.style.background = v;
      }
      els['slide-bg'].addEventListener('input', function () {
        setBg(els['slide-bg'].value);
        els['slide-bg-hex'].value = els['slide-bg'].value.toUpperCase();
      });
      els['slide-bg'].addEventListener('change', function () {
        FD.model.commit(); colorCapture = false; FD.view.render();
      });
      els['slide-bg-hex'].addEventListener('change', function () {
        var v = FD.normHex(els['slide-bg-hex'].value);
        if (!v) return;
        setBg(v); FD.model.commit(); colorCapture = false; FD.view.render();
      });

      FD.bus.on('selection', function () { inspector.update(); });
    },

    update: function () {
      if (!els['insp-x']) return;
      var list = selected();
      var el = list[0];
      var secEl = $('sec-element');
      var secSlide = $('sec-slide');
      var hasEl = !!el;

      secEl.hidden = !hasEl;
      secSlide.hidden = hasEl;
      if (!hasEl) {
        var slide = FD.model.current();
        if (slide) {
          $('slide-bg').value = FD.normHex(slide.background) || '#FFFFFF';
          $('slide-bg-hex').value = FD.hex6(slide.background);
        }
        return;
      }

      $('insp-x').value = Math.round(el.x);
      $('insp-y').value = Math.round(el.y);
      $('insp-w').value = Math.round(el.w);
      $('insp-h').value = Math.round(el.h);
      $('insp-rot').value = Math.round(el.rotation || 0);
      $('insp-opacity').value = Math.round((el.opacity == null ? 1 : el.opacity) * 100);
      $('insp-radius').value = Math.round(el.radius || 0);
      $('insp-stroke-w').value = el.strokeWidth || 0;

      var isText = el.type === 'text';
      var isLine = el.type === 'line';
      $('sec-text').hidden = !isText;
      $('sec-fill').hidden = isLine;
      $('sec-stroke').hidden = false;

      if (!isLine) {
        var hasFill = !!el.fill;
        $('insp-fill').value = hasFill ? FD.normHex(el.fill) : '#FFFFFF';
        $('insp-fill-hex').value = hasFill ? FD.hex6(el.fill) : '없음';
        $('insp-fill-hex').classList.toggle('is-none', !hasFill);
      }
      var stroke = FD.normHex(el.stroke) || '#000000';
      $('insp-stroke').value = stroke;
      $('insp-stroke-hex').value = FD.hex6(el.stroke || '#000000');
      $('insp-stroke-on').checked = !!(el.stroke && el.strokeWidth > 0);

      if (isText) {
        $('insp-text').value = el.text || '';
        $('insp-font').value = el.fontFamily || 'Noto Sans KR';
        $('insp-font-size').value = Math.round(el.fontSize || 32);
        $('insp-text-color').value = FD.normHex(el.color) || '#101828';
        $('insp-text-color-hex').value = FD.hex6(el.color || '#101828');
        $('insp-bold').classList.toggle('active', (el.fontWeight || 400) >= 600);
        document.querySelectorAll('[data-text-align]').forEach(function (b) {
          b.classList.toggle('active', (el.align || 'left') === b.dataset.textAlign);
        });
      }
    }
  };

  /* ── alignment ── */
  function align(kind) {
    var list = selected();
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
    });
    FD.view.render();
  }

  FD.inspector = inspector;
})(window.FD);
