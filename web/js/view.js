/* figdeck — rendering (focus view, grid view, thumbnails, layers) */
(function (FD) {
  'use strict';

  /* tiny event bus */
  FD.bus = {
    map: {},
    on: function (evt, fn) { (this.map[evt] = this.map[evt] || []).push(fn); },
    emit: function (evt) {
      var self = this, args = Array.prototype.slice.call(arguments, 1);
      (this.map[evt] || []).forEach(function (fn) { try { fn.apply(null, args); } catch (e) { console.error(e); } });
    }
  };

  var view = {
    zoom: 1,
    gridScale: 1,
    gridCols: 3,

    /* ───────────── geometry helpers ───────────── */
    slideW: function () { return FD.model.doc.slideW; },
    slideH: function () { return FD.model.doc.slideH; },
    aspect: function () { return FD.model.doc.slideW / FD.model.doc.slideH; },

    canvasFor: function (slideId) {
      var nodes = document.querySelectorAll('.slide-canvas[data-slide="' + slideId + '"]:not(.thumb-canvas)');
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].getBoundingClientRect().width > 0) return nodes[i];
      }
      return nodes[0] || null;
    },

    /* client point → local slide coords */
    toSlide: function (slideId, cx, cy) {
      var c = this.canvasFor(slideId);
      if (!c) return null;
      var r = c.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      var sx = r.width / this.slideW(), sy = r.height / this.slideH();
      return { x: (cx - r.left) / sx, y: (cy - r.top) / sy, scale: sx, rect: r };
    },

    slideAtPoint: function (cx, cy) {
      var canvases = document.querySelectorAll('.slide-canvas[data-slide]');
      var best = null, bestDist = Infinity;
      for (var i = 0; i < canvases.length; i++) {
        var c = canvases[i];
        if (c.classList.contains('thumb-canvas')) continue;
        var r = c.getBoundingClientRect();
        if (!r.width || !r.height) continue;   /* canvas of an inactive pane */
        if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return c.dataset.slide;
        var dx = Math.max(r.left - cx, 0, cx - r.right);
        var dy = Math.max(r.top - cy, 0, cy - r.bottom);
        var d = dx * dx + dy * dy;
        if (d < bestDist) { bestDist = d; best = c.dataset.slide; }
      }
      return best;
    },

    /* ───────────── zoom ───────────── */
    fitZoom: function () {
      var vp = document.getElementById('focus-wrap');
      if (!vp || !vp.clientWidth || !vp.clientHeight) {
        /* pane is hidden (grid mode) — measure the viewport instead */
        vp = document.getElementById('viewport');
      }
      var pad = 96;
      if (!vp.clientWidth || !vp.clientHeight) return 1;
      var z = Math.min((vp.clientWidth - pad) / this.slideW(), (vp.clientHeight - pad) / this.slideH());
      return FD.clamp(z, 0.05, 1.5);
    },

    setZoom: function (z, anchor) {
      var next = FD.clamp(z, 0.05, 4);
      if (Math.abs(next - this.zoom) < 0.0005) return;
      this.zoom = next;
      FD.state.pan = { x: 0, y: 0 };
      this.applyTransform();
      this.updateZoomLabel();
    },

    zoomBy: function (f) { this.setZoom(this.zoom * f); },

    applyTransform: function () {
      var stage = document.getElementById('stage');
      if (!stage) return;
      stage.style.transform = 'translate(' + FD.state.pan.x + 'px,' + FD.state.pan.y + 'px) scale(' + this.zoom + ')';
      stage.querySelectorAll('.slide-canvas').forEach(function (c) {
        c.style.setProperty('--hs', (8 / view.zoom).toFixed(2) + 'px');
      });
    },

    updateZoomLabel: function () {
      var el = document.getElementById('zoom-val');
      if (el) el.textContent = Math.round(this.zoom * 100) + '%';
    },

    /* ───────────── main render ───────────── */
    render: function () {
      var mode = FD.state.mode;
      document.body.classList.toggle('grid-mode', mode === 'grid');
      document.getElementById('focus-wrap').hidden = mode !== 'focus';
      document.getElementById('grid').hidden = mode !== 'grid';

      if (mode === 'focus') this.renderFocus();
      else this.renderGrid();

      this.renderThumbs();
      this.renderLayers();
      this.updateChrome();
      this.updateSelection();
      if (FD.inspector) FD.inspector.update();
    },

    renderFocus: function () {
      var stage = document.getElementById('stage');
      var slide = FD.model.current();
      if (!slide) return;
      stage.innerHTML = '';
      stage.style.width = this.slideW() + 'px';
      stage.style.height = this.slideH() + 'px';
      stage.appendChild(this.buildCanvas(slide, 1, false));
      this.applyTransform();
      this.updateZoomLabel();
    },

    renderGrid: function () {
      var grid = document.getElementById('grid');
      var doc = FD.model.doc;
      var cols = grid.clientWidth > 1150 ? 3 : (grid.clientWidth > 760 ? 2 : 1);
      if (grid.clientWidth < 540) cols = 1;
      this.gridCols = cols;
      grid.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0,1fr))';

      var gap = 24, padX = 56;
      var cellW = Math.max(120, (grid.clientWidth - padX - gap * (cols - 1)) / cols);
      var cellH = cellW * this.slideH() / this.slideW();
      var scale = cellW / this.slideW();
      this.gridScale = scale;

      grid.innerHTML = '';
      var self = this;
      doc.slides.forEach(function (slide, i) {
        var cell = document.createElement('div');
        cell.className = 'slide-cell' + (slide.id === FD.state.currentSlideId ? ' current' : '');
        cell.dataset.slide = slide.id;

        var frame = document.createElement('div');
        frame.className = 'cell-frame';
        frame.style.width = cellW + 'px';
        frame.style.height = cellH + 'px';

        var canvas = self.buildCanvas(slide, scale, false);
        canvas.style.position = 'absolute';
        canvas.style.left = '0';
        canvas.style.top = '0';
        canvas.style.setProperty('--hs', (8 / scale).toFixed(2) + 'px');
        frame.appendChild(canvas);

        var label = document.createElement('div');
        label.className = 'cell-label';
        label.innerHTML = '<span>' + (i + 1) + ' · ' + FD.esc(slide.name || '슬라이드') + '</span>' +
          '<span>' + slide.elements.length + '개 요소</span>';

        cell.appendChild(frame);
        cell.appendChild(label);
        cell.addEventListener('pointerdown', function (e) {
          if (e.target === cell || e.target === frame) {
            FD.model.setCurrentSlide(slide.id);
            FD.model.clearSelection();
          }
        });
        grid.appendChild(cell);
      });
    },

    /* ───────────── slide canvas ───────────── */
    buildCanvas: function (slide, scale, isThumb) {
      var canvas = document.createElement('div');
      canvas.className = 'slide-canvas' + (isThumb ? ' thumb-canvas' : '');
      canvas.dataset.slide = slide.id;
      canvas.style.width = this.slideW() + 'px';
      canvas.style.height = this.slideH() + 'px';
      canvas.style.background = slide.background || '#fff';
      if (isThumb) {
        canvas.style.transform = 'scale(' + scale + ')';
        canvas.style.transformOrigin = 'top left';
      } else if (scale !== 1) {
        canvas.style.transform = 'scale(' + scale + ')';
        canvas.style.transformOrigin = 'top left';
      }
      canvas.style.setProperty('--hs', (8 / (scale || 1)).toFixed(2) + 'px');

      var self = this;
      slide.elements.forEach(function (el) {
        if (!el.visible) return;
        canvas.appendChild(self.buildElement(el, isThumb));
      });
      return canvas;
    },

    buildElement: function (el, isThumb) {
      var d = document.createElement('div');
      d.className = 'el el-' + el.type;
      d.dataset.type = el.type;
      if (!isThumb) d.dataset.el = el.id;   /* thumbnails are decorative: no queryable id */
      d.style.left = el.x + 'px';
      d.style.top = el.y + 'px';
      d.style.width = Math.max(1, el.w) + 'px';
      d.style.height = Math.max(1, el.h) + 'px';
      d.style.transform = 'rotate(' + (el.rotation || 0) + 'deg)';
      d.style.opacity = el.opacity == null ? 1 : el.opacity;
      if (el.locked) d.classList.add('locked');

      var face = document.createElement('div');
      face.className = 'el-face';

      if (el.type === 'rect' || el.type === 'ellipse') {
        face.style.background = el.fill ? FD.withAlpha(el.fill, 1) : 'transparent';
        if (el.stroke && el.strokeWidth > 0) face.style.border = el.strokeWidth + 'px solid ' + el.stroke;
        face.style.borderRadius = el.type === 'ellipse' ? '50%' : (el.radius || 0) + 'px';
        if (el.type === 'ellipse') face.style.borderRadius = '50%';
        d.appendChild(face);
      } else if (el.type === 'text') {
        if (el.fill) {
          face.style.background = FD.withAlpha(el.fill, 1);
          if (el.stroke && el.strokeWidth > 0) face.style.border = el.strokeWidth + 'px solid ' + el.stroke;
          face.style.borderRadius = (el.radius || 0) + 'px';
        }
        d.appendChild(face);
        var t = document.createElement('div');
        t.className = 'el-text';
        t.style.fontFamily = '"' + (el.fontFamily || 'Noto Sans KR') + '", "Noto Sans KR", sans-serif';
        t.style.fontSize = (el.fontSize || 32) + 'px';
        t.style.fontWeight = el.fontWeight || 400;
        t.style.color = el.color || '#101828';
        t.style.textAlign = el.align || 'left';
        t.style.lineHeight = el.lineHeight || 1.25;
        t.style.alignItems = el.valign === 'middle' ? 'center' : (el.valign === 'bottom' ? 'flex-end' : 'flex-start');
        t.style.justifyContent = 'flex-start';
        var inner = document.createElement('div');
        inner.className = 't-inner';
        inner.textContent = el.text || '';
        t.appendChild(inner);
        d.appendChild(t);
      } else if (el.type === 'image') {
        if (el.src) {
          var img = document.createElement('img');
          img.src = el.src;
          img.alt = '';
          img.draggable = false;
          d.appendChild(img);
        } else {
          face.style.background = '#E8EAF0';
          face.style.borderRadius = (el.radius || 0) + 'px';
          d.appendChild(face);
        }
      } else if (el.type === 'line') {
        this.buildLine(el, d);
      }

      /* selection frame + handles */
      if (!isThumb) {
        var hl = document.createElement('div');
        hl.className = 'el-line-hl';
        d.appendChild(hl);
        var handles = el.type === 'line'
          ? ['p1', 'p2']
          : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rot'];
        handles.forEach(function (h) {
          var hd = document.createElement('div');
          hd.className = 'handle';
          hd.dataset.h = h;
          d.appendChild(hd);
        });
      }
      return d;
    },

    buildLine: function (el, d) {
      var w = Math.max(1, el.w), h = Math.max(1, el.h);
      var p1 = { x: el.flipX ? w : 0, y: el.flipY ? h : 0 };
      var p2 = { x: el.flipX ? 0 : w, y: el.flipY ? 0 : h };
      var dx = p2.x - p1.x, dy = p2.y - p1.y;
      var len = Math.max(0.5, Math.sqrt(dx * dx + dy * dy));
      var ang = Math.atan2(dy, dx) * 180 / Math.PI;
      var sw = Math.max(1, el.strokeWidth || 2);
      var color = el.stroke || '#101828';

      var stroke = document.createElement('div');
      stroke.className = 'line-stroke';
      stroke.style.cssText = 'position:absolute;left:' + p1.x + 'px;top:' + (p1.y - sw / 2) + 'px;' +
        'width:' + len + 'px;height:' + sw + 'px;background:' + color + ';border-radius:' + sw + 'px;' +
        'transform:rotate(' + ang + 'deg);transform-origin:0 50%';
      d.appendChild(stroke);

      if (el.arrow) {
        var ah = Math.max(9, sw * 4.2), aw = Math.max(9, sw * 4.2);
        var tip = document.createElement('div');
        tip.className = 'line-arrow';
        tip.style.cssText = 'position:absolute;left:' + (p2.x - ah / 2) + 'px;top:' + (p2.y - aw / 2) + 'px;' +
          'width:' + ah + 'px;height:' + aw + 'px;background:' + color + ';' +
          'clip-path:polygon(100% 50%,0% 0%,22% 50%,0% 100%);' +
          'transform:rotate(' + ang + 'deg)';
        d.appendChild(tip);
      }
    },

    /* ───────────── thumbnails ───────────── */
    renderThumbs: function () {
      var list = document.getElementById('slide-list');
      var doc = FD.model.doc;
      var thumbW = 172;
      var scale = thumbW / this.slideW();
      var thumbH = thumbW * this.slideH() / this.slideW();
      var self = this;
      list.innerHTML = '';
      doc.slides.forEach(function (slide, i) {
        var item = document.createElement('div');
        item.className = 'slide-item' + (slide.id === FD.state.currentSlideId ? ' active' : '');
        item.dataset.slide = slide.id;
        item.dataset.testid = 'slide-item-' + (i + 1);

        var idx = document.createElement('span');
        idx.className = 'idx';
        idx.textContent = i + 1;

        var thumb = document.createElement('div');
        thumb.className = 'thumb';
        thumb.style.width = thumbW + 'px';
        thumb.style.height = thumbH + 'px';
        var canvas = self.buildCanvas(slide, scale, true);
        thumb.appendChild(canvas);

        item.appendChild(idx);
        item.appendChild(thumb);
        item.title = slide.name || ('슬라이드 ' + (i + 1));
        item.addEventListener('click', function () {
          FD.model.setCurrentSlide(slide.id);
          FD.model.clearSelection();
        });
        list.appendChild(item);
      });
      document.getElementById('slide-count').textContent = doc.slides.length;
    },

    /* ───────────── layers ───────────── */
    renderLayers: function () {
      var list = document.getElementById('layer-list');
      var slide = FD.model.current();
      list.innerHTML = '';
      if (!slide) return;
      var self = this;
      /* top-most first */
      slide.elements.slice().reverse().forEach(function (el) {
        var row = document.createElement('div');
        row.className = 'layer-row' +
          (FD.state.selection.indexOf(el.id) >= 0 ? ' sel' : '') +
          (el.visible === false ? ' hidden-el' : '');
        row.dataset.el = el.id;
        row.dataset.testid = 'layer-' + el.id;

        var ico = document.createElement('span');
        ico.className = 'l-ico';
        ico.innerHTML = FD.iconFor(el);

        var name = document.createElement('span');
        name.className = 'l-name';
        name.textContent = el.name || FD.defaultName(el);

        var eye = document.createElement('button');
        eye.className = 'l-btn' + (el.visible === false ? ' on' : '');
        eye.innerHTML = el.visible === false ? FD.icon.eyeOff : FD.icon.eye;
        eye.title = el.visible === false ? '보이기' : '숨기기';
        eye.dataset.act = 'visible';
        eye.addEventListener('click', function (e) {
          e.stopPropagation();
          FD.model.tx(function () { el.visible = el.visible === false; });
          self.render();
        });

        var lock = document.createElement('button');
        lock.className = 'l-btn' + (el.locked ? ' on' : '');
        lock.innerHTML = el.locked ? FD.icon.lock : FD.icon.unlock;
        lock.title = el.locked ? '잠금 해제' : '잠금';
        lock.dataset.act = 'lock';
        lock.addEventListener('click', function (e) {
          e.stopPropagation();
          FD.model.tx(function () { el.locked = !el.locked; });
          self.render();
        });

        row.appendChild(ico); row.appendChild(name); row.appendChild(eye); row.appendChild(lock);
        row.addEventListener('pointerdown', function (e) {
          if (e.target.closest('.l-btn')) return;
          FD.model.select([el.id]);
        });
        list.appendChild(row);
      });
      document.getElementById('layer-count').textContent = slide.elements.length;
      if (!slide.elements.length) {
        list.innerHTML = '<div class="layer-empty">아직 요소가 없어요.<br>상단 도구로 사각형·텍스트를 추가해 보세요.</div>';
      }
    },

    /* ───────────── selection / chrome ───────────── */
    updateSelection: function () {
      var sel = FD.state.selection;
      document.querySelectorAll('.el.sel').forEach(function (n) { n.classList.remove('sel'); });
      sel.forEach(function (id) {
        var n = document.querySelector('.el[data-el="' + id + '"]');
        if (n) n.classList.add('sel');
      });
      document.querySelectorAll('.layer-row').forEach(function (r) {
        r.classList.toggle('sel', sel.indexOf(r.dataset.el) >= 0);
      });
    },

    updateChrome: function () {
      document.querySelectorAll('.seg-btn[data-view]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.view === FD.state.mode);
      });
      document.querySelectorAll('.seg-btn[data-aspect]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.aspect === FD.model.doc.aspect);
      });
      document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
        b.classList.toggle('active', b.dataset.tool === FD.state.tool);
      });
      var title = document.getElementById('doc-title');
      if (title && document.activeElement !== title) title.value = FD.model.doc.title;
      var size = document.getElementById('slide-size');
      if (size) size.value = FD.model.doc.slideW + ' × ' + FD.model.doc.slideH;
      document.getElementById('insp-title').textContent =
        FD.state.selection.length > 1 ? FD.state.selection.length + '개 선택' :
          (FD.state.selection.length === 1 ? '요소' : '슬라이드');
      var hint = document.getElementById('view-hint');
      if (hint) {
        hint.innerHTML = FD.state.mode === 'grid'
          ? '요소를 다른 슬라이드로 드래그 · <b>Alt</b>+드래그 복사 · <b>G</b> 포커스 뷰'
          : 'Space+드래그 이동 · Ctrl+휠 확대 · <b>G</b> 그리드 뷰';
      }
      var stage = document.getElementById('stage');
      if (stage && FD.state.mode === 'focus') this.applyTransform();
    },

    setMode: function (mode) {
      if (FD.state.mode === mode) return;
      FD.state.mode = mode;
      if (mode === 'focus') FD.state.pan = { x: 0, y: 0 };
      this.render();
      if (mode === 'focus') {
        this.fit();
      } else {
        var cur = document.querySelector('.slide-cell.current');
        if (cur) cur.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    },

    fit: function () {
      this.zoom = this.fitZoom();
      FD.state.pan = { x: 0, y: 0 };
      this.applyTransform();
      this.updateZoomLabel();
    },

    flashSaved: function () {
      var b = document.getElementById('saved-badge');
      if (!b) return;
      b.hidden = false;
      clearTimeout(this._saveTimer);
      var self = this;
      this._saveTimer = setTimeout(function () { b.hidden = true; }, 1400);
    }
  };

  FD.view = view;

  FD.bus.on('doc', function () { view.render(); });
  FD.bus.on('slide', function () { view.render(); });
  FD.bus.on('selection', function () { view.updateSelection(); FD.inspector && FD.inspector.update(); view.updateChrome(); });
  FD.bus.on('saved', function () { view.flashSaved(); });
})(window.FD);
