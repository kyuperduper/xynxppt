/* figdeck — right-hand inspector */
(function (FD) {
  'use strict';

  var els = {};
  var colorCapture = false;
  var cellCapture = false;

  function $(id) { return document.getElementById(id); }

  function selected() {
    return FD.model.selectedEls();
  }

  /* 인스턴스의 색·테두리·그림자는 인스턴스 자신(el)이 아니라 마스터에서 온 self 에 그린다 */
  var GEOMETRY_KEYS = ['x', 'y', 'w', 'h', 'rotation', 'opacity'];
  function styleTarget(el) {
    return (el && el.type === 'instance' && el.self) ? el.self : el;
  }

  function applyToSelection(patch, geometry) {
    var list = selected();
    if (!list.length) return;
    FD.model.tx(function () {
      list.forEach(function (el, i) {
        var tgt = styleTarget(el);
        Object.keys(patch).forEach(function (k) {
          if (geometry && i > 0 && GEOMETRY_KEYS.indexOf(k) >= 0) return;
          if (GEOMETRY_KEYS.indexOf(k) >= 0) el[k] = patch[k];
          else tgt[k] = patch[k];
        });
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
      selected().forEach(function (el) { styleTarget(el)[key] = v; });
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
        if (!v) { h.value = FD.hex6((selected()[0] && styleTarget(selected()[0])[key]) || '#FFFFFF'); return; }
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
      var face = node.querySelector(':scope > .el-face');
      if (face && (el.type === 'rect' || el.type === 'ellipse' || el.type === 'text')) {
        if (el.fillType === 'gradient') face.style.background = FD.gradientCss(el);
        else face.style.background = el.fill ? FD.withAlpha(el.fill, 1) : 'transparent';
      }
      var t = node.querySelector(':scope > .el-text');
      if (t) t.style.color = el.color;
    });
  }

  function shadowOf(el) {
    return el.shadow || { on: false, color: '#101828', opacity: 0.35, blur: 18, dx: 0, dy: 8 };
  }

  /* ── 컴포넌트 인스턴스 — 자식별 개별 수정과 '기본값으로 되돌리기' ── */
  function instanceKids(inst) {
    var out = [];
    (function walk(list) {
      (list || []).forEach(function (c) {
        if (c.childId) out.push(c);
        walk(c.children);
      });
    })(inst && inst.children);
    return out;
  }

  function renderInstance(inst) {
    var wrap = els['inst-rows'];
    if (!wrap) return;
    var comp = FD.components && inst.componentId ? FD.components.byId(inst.componentId) : null;
    if (els['inst-name']) {
      els['inst-name'].textContent = comp ? comp.name : (inst.masterName || '인스턴스');
    }
    var master = FD.components.masterForInstance(inst);
    if (els['inst-go-master']) els['inst-go-master'].disabled = !master;
    if (els['inst-detach']) els['inst-detach'].disabled = !inst.componentId;

    var report = FD.components.overrideReport(inst);
    var byChild = {};
    report.forEach(function (r) { byChild[r.childId] = r; });
    var kids = instanceKids(inst);
    wrap.innerHTML = '';

    if (!kids.length) {
      wrap.innerHTML = '<div class="inst-empty">이 인스턴스에는 자식이 없습니다.</div>';
      return;
    }

    kids.forEach(function (kid) {
      var row = document.createElement('div');
      row.className = 'inst-row';
      row.dataset.child = kid.childId;
      row.dataset.testid = 'inst-row-' + kid.childId;

      var head = document.createElement('div');
      head.className = 'inst-row-head';
      var nm = document.createElement('span');
      nm.className = 'inst-row-name';
      nm.textContent = kid.name || FD.defaultName(kid);
      head.appendChild(nm);
      var ov = byChild[kid.childId];
      if (ov) {
        var badge = document.createElement('span');
        badge.className = 'inst-badge';
        badge.textContent = '수정 ' + ov.keys.length;
        head.appendChild(badge);
        var reset = document.createElement('button');
        reset.className = 'inst-reset';
        reset.dataset.reset = '*';
        reset.textContent = '되돌리기';
        reset.dataset.testid = 'inst-reset-' + kid.childId;
        head.appendChild(reset);
      }
      row.appendChild(head);

      if (FD.hasText(kid) && kid.type !== 'group') {
        var ta = document.createElement('textarea');
        ta.className = 'inst-text';
        ta.rows = 1;
        ta.spellcheck = false;
        ta.value = kid.text || '';
        ta.dataset.field = 'text';
        ta.dataset.child = kid.childId;
        ta.placeholder = '텍스트';
        ta.dataset.testid = 'inst-text-' + kid.childId;
        row.appendChild(ta);
      }
      if (kid.type === 'rect' || kid.type === 'ellipse' || kid.type === 'table' || kid.type === 'chart') {
        var colorRow = document.createElement('label');
        colorRow.className = 'inst-color';
        var so = document.createElement('span');
        so.textContent = '채우기';
        var ci = document.createElement('input');
        ci.type = 'color';
        ci.value = FD.normHex(kid.fill) || '#FFFFFF';
        ci.dataset.field = 'fill';
        ci.dataset.child = kid.childId;
        ci.dataset.testid = 'inst-fill-' + kid.childId;
        colorRow.appendChild(so);
        colorRow.appendChild(ci);
        row.appendChild(colorRow);
      }
      if (ov) {
        var chips = document.createElement('div');
        chips.className = 'inst-chips';
        ov.keys.forEach(function (key) {
          var chip = document.createElement('button');
          chip.className = 'inst-chip';
          chip.dataset.reset = key;
          chip.dataset.testid = 'inst-chip-' + kid.childId + '-' + key;
          chip.textContent = key + ' ×';
          chip.title = key + ' 을(를) 기본값으로 되돌리기';
          chips.appendChild(chip);
        });
        row.appendChild(chips);
      }
      wrap.appendChild(row);
    });
  }

  function findInstanceChild(inst, childId) {
    var kids = instanceKids(inst);
    for (var i = 0; i < kids.length; i++) if (kids[i].childId === childId) return kids[i];
    return null;
  }

  function bindInstancePanel() {
    var wrap = els['inst-rows'];
    if (wrap) {
      wrap.addEventListener('change', function (e) {
        var t = e.target;
        var inst = selected()[0];
        if (!inst || inst.type !== 'instance') return;
        var childId = t.dataset.child;
        var kid = findInstanceChild(inst, childId);
        if (!kid) return;
        var field = t.dataset.field;
        if (field === 'text') {
          var v = t.value;
          FD.model.tx(function () {
            var wasAuto = kid.name === FD.defaultName(kid);
            kid.text = v;
            if (wasAuto) kid.name = FD.defaultName(kid);
          });
          FD.view.render();
        } else if (field === 'fill') {
          FD.model.tx(function () { kid.fill = t.value; });
          FD.view.render();
        }
      });
      wrap.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-reset]') : null;
        if (!btn) return;
        var inst = selected()[0];
        if (!inst || inst.type !== 'instance') return;
        var row = btn.closest('.inst-row');
        var childId = row ? row.dataset.child : null;
        var which = btn.dataset.reset;
        FD.model.tx(function () {
          FD.components.resetOverrides(inst, childId, which === '*' ? null : [which]);
        });
        FD.view.render();
        inspector.update();
        FD.toast(which === '*' ? '이 자식을 마스터 기본값으로 되돌렸어요' : '“' + which + '”을(를) 기본값으로 되돌렸어요');
      });
    }
    if (els['inst-go-master']) {
      els['inst-go-master'].addEventListener('click', function () {
        var inst = selected()[0];
        if (inst && inst.componentId) FD.components.goToMaster(inst.componentId);
      });
    }
    if (els['inst-detach']) {
      els['inst-detach'].addEventListener('click', function () {
        var inst = selected()[0];
        if (inst && inst.type === 'instance') {
          FD.components.detach(inst);
          FD.view.render();
        }
      });
    }
  }

  var inspector = {
    init: function () {
      [
        'insp-x', 'insp-y', 'insp-w', 'insp-h', 'insp-rot', 'insp-opacity', 'insp-radius',
        'insp-stroke-w', 'insp-font-size', 'insp-text', 'insp-font', 'insp-bold',
        'insp-fill', 'insp-fill-hex', 'insp-stroke', 'insp-stroke-hex', 'insp-text-color',
        'insp-text-color-hex', 'slide-bg', 'slide-bg-hex', 'slide-size', 'slide-transition', 'slide-notes',
        'insp-stroke-on', 'sec-fill', 'sec-stroke', 'sec-text', 'sec-element', 'sec-slide',
        'insp-title', 'order-front', 'order-back', 'btn-del-el', 'btn-dup-el',
        'insp-line-height', 'insp-letter-spacing', 'insp-bullet',
        'grad-from', 'grad-to', 'grad-from-hex', 'grad-to-hex', 'grad-angle',
        'shadow-on', 'shadow-color', 'shadow-color-hex', 'shadow-blur', 'shadow-dx', 'shadow-dy', 'shadow-opacity',
        'sec-shadow', 'sec-table', 'sec-chart', 'sec-group', 'sec-align',
        'tbl-rows', 'tbl-cols', 'tbl-header', 'tbl-border', 'tbl-border-hex', 'tbl-border-w',
        'cell-fill', 'cell-fill-hex', 'cell-color', 'cell-color-hex',
        'chart-labels', 'chart-values', 'chart-series', 'chart-title-input', 'chart-legend',
        'group-info', 'btn-ungroup', 'tbl-cell-info',
        'sec-instance', 'inst-rows', 'inst-name', 'inst-go-master', 'inst-detach'
      ].forEach(function (id) { els[id] = $(id); });

      bindInstancePanel();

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
      els['insp-line-height'].addEventListener('change', function () {
        var v = parseFloat(els['insp-line-height'].value);
        if (!isNaN(v)) applyToSelection({ lineHeight: FD.round(FD.clamp(v, 0.6, 4), 2) }, false);
      });
      els['insp-letter-spacing'].addEventListener('change', function () {
        var v = parseFloat(els['insp-letter-spacing'].value);
        if (!isNaN(v)) applyToSelection({ letterSpacing: FD.round(v, 2) }, false);
      });
      els['insp-bullet'].addEventListener('click', function () {
        var cur = selected()[0];
        if (!cur) return;
        applyToSelection({ bullet: !cur.bullet }, false);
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
            if (!FD.hasText(el)) return;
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

      /* fill mode */
      document.querySelectorAll('[data-fill-mode]').forEach(function (b) {
        b.addEventListener('click', function () {
          var mode = b.dataset.fillMode;
          var cur = selected()[0];
          if (!cur) return;
          var patch = { fillType: mode };
          if (mode === 'gradient') {
            patch.fill = null;
            patch.gradient = Object.assign({ from: '#6E5BFF', to: '#2FBF8F', angle: 90 }, cur.gradient || {});
          } else if (!cur.fill) {
            var g = cur.gradient || {};
            patch.fill = FD.normHex(g.from) || '#6E5BFF';
          }
          applyToSelection(patch, false);
        });
      });

      var gradFrom = els['grad-from'], gradTo = els['grad-to'], gradAngle = els['grad-angle'];
      function setGrad(key, v, live) {
        var list = selected();
        if (!list.length) return;
        if (!live) { FD.model.capture(); }
        list.forEach(function (el) {
          var tgt = styleTarget(el);
          tgt.fillType = 'gradient';
          tgt.gradient = Object.assign({ from: '#6E5BFF', to: '#2FBF8F', angle: 90 }, tgt.gradient || {});
          tgt.gradient[key] = v;
        });
        refreshLive();
        if (!live) { FD.model.commit(); FD.view.render(); }
      }
      if (gradFrom) gradFrom.addEventListener('input', function () { setGrad('from', gradFrom.value, true); if (els['grad-from-hex']) els['grad-from-hex'].value = gradFrom.value.toUpperCase(); });
      if (gradTo) gradTo.addEventListener('input', function () { setGrad('to', gradTo.value, true); if (els['grad-to-hex']) els['grad-to-hex'].value = gradTo.value.toUpperCase(); });
      if (gradAngle) gradAngle.addEventListener('change', function () { setGrad('angle', FD.clamp(parseFloat(gradAngle.value) || 0, 0, 360), false); });

      /* shadow */
      function shadowPatch(patch, live) {
        var list = selected();
        if (!list.length) return;
        if (!live) FD.model.capture();
        list.forEach(function (el) {
          var tgt = styleTarget(el);
          tgt.shadow = Object.assign({ on: true, color: '#101828', opacity: 0.35, blur: 18, dx: 0, dy: 8 }, tgt.shadow || {}, patch);
        });
        refreshLive();
        if (!live) { FD.model.commit(); FD.view.render(); }
      }
      els['shadow-on'].addEventListener('change', function () {
        shadowPatch({ on: els['shadow-on'].checked }, false);
      });
      els['shadow-color'].addEventListener('input', function () {
        shadowPatch({ color: els['shadow-color'].value }, true);
        if (els['shadow-color-hex']) els['shadow-color-hex'].value = els['shadow-color'].value.toUpperCase();
      });
      els['shadow-color'].addEventListener('change', function () { shadowPatch({ color: els['shadow-color'].value }, false); });
      ['shadow-blur', 'shadow-dx', 'shadow-dy', 'shadow-opacity'].forEach(function (id) {
        els[id].addEventListener('change', function () {
          var key = id.replace('shadow-', '');
          var v = parseFloat(els[id].value);
          if (isNaN(v)) return;
          if (key === 'opacity') v = FD.clamp(v, 0, 100) / 100;
          var patch = {};
          patch[key] = v;
          shadowPatch(patch, false);
        });
      });

      document.querySelectorAll('[data-align]').forEach(function (b) {
        b.addEventListener('click', function () { align(b.dataset.align); });
      });
      document.querySelectorAll('[data-text-align]').forEach(function (b) {
        b.addEventListener('click', function () {
          applyToSelection({ align: b.dataset.textAlign }, false);
        });
      });

      /* table controls */
      els['tbl-rows'] && els['tbl-rows'].closest('.row').addEventListener('click', function (e) {
        var btn = e.target.closest('[data-row-op]');
        if (!btn) return;
        var el = selected()[0];
        if (!el || el.type !== 'table') return;
        if (btn.dataset.rowOp === 'add') FD.model.tableAddRow(el);
        else FD.model.tableDelRow(el);
      });
      els['tbl-cols'].closest('.row').addEventListener('click', function (e) {
        var btn = e.target.closest('[data-col-op]');
        if (!btn) return;
        var el = selected()[0];
        if (!el || el.type !== 'table') return;
        if (btn.dataset.colOp === 'add') FD.model.tableAddCol(el);
        else FD.model.tableDelCol(el);
      });
      els['tbl-header'].addEventListener('change', function () {
        applyToSelection({ headerRow: els['tbl-header'].checked }, false);
      });
      bindColor('tbl-border', 'tbl-border-hex', 'borderColor');
      els['tbl-border-w'].addEventListener('change', function () {
        var v = parseFloat(els['tbl-border-w'].value);
        if (!isNaN(v)) applyToSelection({ borderWidth: FD.clamp(v, 0, 12) }, false);
      });

      function applyCell(patch, live) {
        var el = selected()[0];
        if (!el || el.type !== 'table') return;
        var sel = FD.state.cellSel;
        if (!live) FD.model.capture();
        var r0 = 0, r1 = el.rows - 1, c0 = 0, c1 = el.cols - 1;
        if (sel && sel.el === el.id) { r0 = r1 = sel.r; c0 = c1 = sel.c; }
        for (var r = r0; r <= r1; r++) {
          for (var c = c0; c <= c1; c++) {
            if (el.cells[r] && el.cells[r][c]) Object.assign(el.cells[r][c], patch);
          }
        }
        if (!live) { FD.model.commit(); FD.view.render(); }
      }
      els['cell-fill'].addEventListener('input', function () {
        applyCell({ fill: els['cell-fill'].value }, true);
        if (els['cell-fill-hex']) els['cell-fill-hex'].value = els['cell-fill'].value.toUpperCase();
      });
      els['cell-fill'].addEventListener('change', function () { applyCell({ fill: els['cell-fill'].value }, false); });
      els['cell-color'].addEventListener('change', function () { applyCell({ color: els['cell-color'].value }, false); });

      /* chart controls */
      document.querySelectorAll('[data-chart-type]').forEach(function (b) {
        b.addEventListener('click', function () {
          var el = selected()[0];
          if (el && el.type === 'chart') FD.model.setChartType(el, b.dataset.chartType);
        });
      });
      function chartData() {
        var el = selected()[0];
        if (!el || el.type !== 'chart') return;
        var labels = els['chart-labels'].value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        var values = els['chart-values'].value.split('\n').map(function (s) { return parseFloat(s); }).filter(function (n) { return !isNaN(n); });
        FD.model.setChartData(el, labels.length ? labels : el.labels, values.length ? values : el.values);
      }
      els['chart-labels'].addEventListener('change', chartData);
      els['chart-values'].addEventListener('change', chartData);
      els['chart-labels'].addEventListener('keydown', function (e) { e.stopPropagation(); });
      els['chart-values'].addEventListener('keydown', function (e) { e.stopPropagation(); });
      els['chart-series'].addEventListener('change', function () { applyToSelection({ seriesName: els['chart-series'].value }, false); });
      els['chart-title-input'].addEventListener('change', function () { applyToSelection({ chartTitle: els['chart-title-input'].value }, false); });
      els['chart-legend'].addEventListener('change', function () { applyToSelection({ showLegend: els['chart-legend'].checked }, false); });

      els['btn-ungroup'].addEventListener('click', function () {
        FD.model.ungroupSelection();
      });
      var groupSelBtn = $('btn-group-sel');
      if (groupSelBtn) groupSelBtn.addEventListener('click', function () { FD.model.groupSelection(); });
      var ungroupSelBtn = $('btn-ungroup-sel');
      if (ungroupSelBtn) ungroupSelBtn.addEventListener('click', function () { FD.model.ungroupSelection(); });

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

      /* slide background / notes / transition */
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
      els['slide-transition'].addEventListener('change', function () {
        FD.model.setTransition(FD.state.currentSlideId, els['slide-transition'].value);
      });
      els['slide-notes'].addEventListener('change', function () {
        FD.model.setNotes(FD.state.currentSlideId, els['slide-notes'].value);
      });
      els['slide-notes'].addEventListener('keydown', function (e) { e.stopPropagation(); });

      FD.bus.on('selection', function () { inspector.update(); });
    },

    update: function () {
      if (!els['insp-x']) return;
      var list = selected();
      var el = list[0];
      var secEl = $('sec-element');
      var secSlide = $('sec-slide');
      var hasEl = !!el;
      var multi = list.length > 1;

      secEl.hidden = !hasEl;
      secSlide.hidden = hasEl;
      if (!hasEl) {
        var slide = FD.model.current();
        if (slide) {
          $('slide-bg').value = FD.normHex(slide.background) || '#FFFFFF';
          $('slide-bg-hex').value = FD.hex6(slide.background);
          if (document.activeElement !== $('slide-notes')) $('slide-notes').value = slide.notes || '';
          $('slide-transition').value = slide.transition || 'none';
        }
        return;
      }

      $('insp-x').value = Math.round(el.x);
      $('insp-y').value = Math.round(el.y);
      $('insp-w').value = Math.round(el.w);
      $('insp-h').value = Math.round(el.h);
      $('insp-rot').value = Math.round(el.rotation || 0);
      $('insp-opacity').value = Math.round((el.opacity == null ? 1 : el.opacity) * 100);
      var vis = styleTarget(el);          /* 인스턴스는 self 의 시각 속성을 보여준다 */
      $('insp-radius').value = Math.round(vis.radius || el.radius || 0);
      $('insp-stroke-w').value = vis.strokeWidth || 0;

      var isText = el.type === 'text';
      var isLine = el.type === 'line';
      var isTable = !multi && el.type === 'table';
      var isChart = !multi && el.type === 'chart';
      var isGroup = !multi && el.type === 'group';
      var isInstance = !multi && el.type === 'instance';
      var canText = !multi && FD.hasText(el) && !isGroup;

      $('sec-text').hidden = !canText;
      $('sec-fill').hidden = isLine || isGroup || multi;
      $('sec-stroke').hidden = isGroup || multi;
      $('sec-shadow').hidden = isLine || isGroup || multi;
      $('sec-table').hidden = !isTable;
      $('sec-chart').hidden = !isChart;
      $('sec-group').hidden = !isGroup;
      $('sec-instance').hidden = !isInstance;
      $('sec-align').hidden = list.length < 2;
      if (isInstance) renderInstance(el);

      if (!isLine && !isGroup) {
        var hasFill = !!vis.fill;
        $('insp-fill').value = hasFill ? FD.normHex(vis.fill) : '#FFFFFF';
        $('insp-fill-hex').value = vis.fillType === 'gradient' ? '그라데이션' : (hasFill ? FD.hex6(vis.fill) : '없음');
        $('insp-fill-hex').classList.toggle('is-none', !FD.normHex(vis.fill) && vis.fillType !== 'gradient');
        document.querySelectorAll('[data-fill-mode]').forEach(function (b) {
          b.classList.toggle('active', (vis.fillType || 'solid') === b.dataset.fillMode);
        });
        var g = vis.gradient || { from: '#6E5BFF', to: '#2FBF8F', angle: 90 };
        var gwrap = $('grad-controls');
        if (gwrap) gwrap.hidden = vis.fillType !== 'gradient';
        if ($('grad-from')) $('grad-from').value = FD.normHex(g.from) || '#6E5BFF';
        if ($('grad-from-hex')) $('grad-from-hex').value = FD.hex6(g.from || '#6E5BFF');
        if ($('grad-to')) $('grad-to').value = FD.normHex(g.to) || '#2FBF8F';
        if ($('grad-to-hex')) $('grad-to-hex').value = FD.hex6(g.to || '#2FBF8F');
        if ($('grad-angle')) $('grad-angle').value = g.angle == null ? 90 : g.angle;
      }
      var stroke = FD.normHex(vis.stroke) || '#000000';
      $('insp-stroke').value = stroke;
      $('insp-stroke-hex').value = FD.hex6(vis.stroke || '#000000');
      $('insp-stroke-on').checked = !!(vis.stroke && vis.strokeWidth > 0);

      if (!isLine && !isGroup) {
        var sh = shadowOf(vis);
        $('shadow-on').checked = !!sh.on;
        $('shadow-color').value = FD.normHex(sh.color) || '#101828';
        $('shadow-color-hex').value = FD.hex6(sh.color || '#101828');
        $('shadow-blur').value = sh.blur == null ? 18 : sh.blur;
        $('shadow-dx').value = sh.dx || 0;
        $('shadow-dy').value = sh.dy == null ? 8 : sh.dy;
        $('shadow-opacity').value = Math.round((sh.opacity == null ? 0.35 : sh.opacity) * 100);
      }

      if (canText) {
        $('insp-text').value = el.text || '';
        $('insp-font').value = el.fontFamily || 'Noto Sans KR';
        $('insp-font-size').value = Math.round(el.fontSize || 32);
        $('insp-text-color').value = FD.normHex(el.color) || '#101828';
        $('insp-text-color-hex').value = FD.hex6(el.color || '#101828');
        $('insp-bold').classList.toggle('active', (el.fontWeight || 400) >= 600);
        $('insp-line-height').value = el.lineHeight || 1.25;
        $('insp-letter-spacing').value = el.letterSpacing || 0;
        $('insp-bullet').classList.toggle('active', !!el.bullet);
        document.querySelectorAll('[data-text-align]').forEach(function (b) {
          b.classList.toggle('active', (el.align || 'left') === b.dataset.textAlign);
        });
      }

      if (isTable) {
        $('tbl-rows').value = el.rows;
        $('tbl-cols').value = el.cols;
        $('tbl-header').checked = !!el.headerRow;
        $('tbl-border').value = FD.normHex(el.borderColor) || '#D8DEE9';
        $('tbl-border-hex').value = FD.hex6(el.borderColor || '#D8DEE9');
        $('tbl-border-w').value = el.borderWidth || 0;
        var sel = FD.state.cellSel;
        var cell = sel && sel.el === el.id && el.cells[sel.r] ? el.cells[sel.r][sel.c] : null;
        $('tbl-cell-info').textContent = cell ? ('선택한 셀: ' + (sel.r + 1) + '행 ' + (sel.c + 1) + '열') : '셀을 클릭하면 그 셀에만 서식을 적용합니다';
        if (cell) {
          $('cell-fill').value = FD.normHex(cell.fill) || '#FFFFFF';
          $('cell-fill-hex').value = cell.fill ? FD.hex6(cell.fill) : '없음';
          $('cell-color').value = FD.normHex(cell.color) || '#28313F';
        }
      }

      if (isChart) {
        document.querySelectorAll('[data-chart-type]').forEach(function (b) {
          b.classList.toggle('active', (el.chartType || 'bar') === b.dataset.chartType);
        });
        if (document.activeElement !== $('chart-labels')) $('chart-labels').value = (el.labels || []).join('\n');
        if (document.activeElement !== $('chart-values')) $('chart-values').value = (el.values || []).join('\n');
        $('chart-series').value = el.seriesName || '';
        $('chart-title-input').value = el.chartTitle || '';
        $('chart-legend').checked = el.showLegend !== false;
      }

      if (isGroup) {
        $('group-info').textContent = (el.children || []).length + '개 요소를 묶었습니다';
      }
    }
  };

  /* ── alignment (shared with the right-click menu) ── */
  function align(kind) {
    if (FD.actions) { FD.actions.align(kind); return; }
    FD.model.tx(function () {});
  }

  FD.inspector = inspector;
})(window.FD);
