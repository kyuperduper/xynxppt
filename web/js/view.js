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

  FD.state.openGroups = FD.state.openGroups || {};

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

    themeFor: function (slide) {
      var dark = FD.chart.isDark((slide && slide.background) || '#ffffff');
      return {
        dark: dark,
        ink: dark ? '#C9D2E3' : '#4A5468',
        grid: dark ? 'rgba(255,255,255,0.14)' : 'rgba(16,24,40,0.10)'
      };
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
      this.renderNotes();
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
      if (!this._gridBound) {
        this._gridBound = true;
        /* delegated: the grid is rebuilt on every render, the container is not */
        grid.addEventListener('click', function (e) {
          var cell = e.target.closest ? e.target.closest('.slide-cell') : null;
          if (!cell || (e.target.closest && e.target.closest('.el'))) return;
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            e.preventDefault();
            self.selectSlideFromList(cell.dataset.slide, e);
            return;
          }
          FD.model.setSlideSelection([cell.dataset.slide], cell.dataset.slide);
        });
      }
      doc.slides.forEach(function (slide, i) {
        var cell = document.createElement('div');
        var slideSel = FD.state.slideSelection || [];
        cell.className = 'slide-cell' + (slide.id === FD.state.currentSlideId ? ' current' : '') +
          (slideSel.indexOf(slide.id) >= 0 ? ' selected' : '');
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
          '<span>' + slide.elements.length + '개 요소' + (slide.notes ? ' · 노트' : '') + '</span>';

        cell.appendChild(frame);
        cell.appendChild(label);
        cell.addEventListener('pointerdown', function (e) {
          if (e.target.closest && e.target.closest('.el')) return;
          if (e.shiftKey || e.ctrlKey || e.metaKey) return;   /* multi-select goes through the delegated click handler */
          if ((e.target.closest && e.target.closest('.slide-cell') === cell)) {
            FD.model.setSlideSelection([slide.id], slide.id);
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
      if (isThumb || scale !== 1) {
        canvas.style.transform = 'scale(' + scale + ')';
        canvas.style.transformOrigin = 'top left';
      }
      canvas.style.setProperty('--hs', (8 / (scale || 1)).toFixed(2) + 'px');

      var self = this;
      var theme = this.themeFor(slide);
      slide.elements.forEach(function (el) {
        if (!el.visible) return;
        canvas.appendChild(self.buildElement(el, isThumb, theme));
      });

      if (!isThumb && FD.state.mode === 'focus' && FD.state.selection.length > 1) {
        var box = this.selectionBox();
        if (box) canvas.appendChild(this.buildMultiBox(box));
      }
      return canvas;
    },

    selectionBox: function () {
      var els = FD.model.selectedEls();
      if (!els.length) return null;
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      els.forEach(function (e) {
        minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
        maxX = Math.max(maxX, e.x + e.w); maxY = Math.max(maxY, e.y + e.h);
      });
      return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
    },

    buildMultiBox: function (box) {
      var d = document.createElement('div');
      d.className = 'multibox';
      d.style.left = box.x + 'px';
      d.style.top = box.y + 'px';
      d.style.width = box.w + 'px';
      d.style.height = box.h + 'px';
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(function (h) {
        var hd = document.createElement('div');
        hd.className = 'handle mhandle';
        hd.dataset.mh = h;
        hd.dataset.h = h;
        d.appendChild(hd);
      });
      var tag = document.createElement('div');
      tag.className = 'multibox-tag';
      tag.textContent = FD.state.selection.length + '개 선택';
      d.appendChild(tag);
      return d;
    },

    /* paint one element (recursive for groups) */
    buildElement: function (el, isThumb, theme, decor) {
      var d = document.createElement('div');
      d.className = 'el el-' + el.type;
      d.dataset.type = el.type;
      if (el.type === 'rect' && el.shape && el.shape !== 'rect') d.classList.add('el-shape');
      if (!isThumb && !decor) d.dataset.el = el.id;   /* thumbnails are decorative: no queryable id */
      if (!isThumb && decor && el.childId) d.dataset.child = el.childId;   /* 컴포넌트 인스턴스의 자식 */
      d.style.left = el.x + 'px';
      d.style.top = el.y + 'px';
      d.style.width = Math.max(1, el.w) + 'px';
      d.style.height = Math.max(1, el.h) + 'px';
      d.style.transform = 'rotate(' + (el.rotation || 0) + 'deg)';
      d.style.opacity = el.opacity == null ? 1 : el.opacity;
      if (el.locked) d.classList.add('locked');

      var self = this;
      var face = document.createElement('div');
      face.className = 'el-face';

      if (FD.isContainer(el)) {
        var isFrame = el.type === 'frame';
        var isInst = el.type === 'instance';
        d.classList.add(isFrame ? 'el-frame' : (isInst ? 'el-instance' : 'el-group'));
        if (isInst) {
          d.classList.add('el-instance');
          if (el.componentId) d.dataset.component = el.componentId;
        }
        var visual = isInst ? el.self : el;
        if (visual && (visual.fill || visual.fillType === 'gradient' || (visual.stroke && visual.strokeWidth > 0))) {
          this.paintFace(face, visual);
          d.appendChild(face);
        } else if (isFrame && !isThumb) {
          face.style.background = '#FFFFFF';
          d.appendChild(face);
        }

        var clip = document.createElement('div');
        clip.className = 'frame-clip';
        var clipOn = isFrame ? el.clipContent !== false : (isInst ? !!(el.self && el.self.clipContent) : false);
        if (clipOn) clip.classList.add('clip');
        var rad = isInst ? (el.self && el.self.radius) : el.radius;
        if (rad) clip.style.borderRadius = rad + 'px';
        (el.children || []).forEach(function (child) {
          if (child.visible === false) return;
          clip.appendChild(self.buildElement(child, isThumb, theme, true));
        });
        d.appendChild(clip);
        if (!isThumb && !decor) {
          this.addHandles(d, el);
          if (isFrame && !isThumb && FD.state.mode === 'focus') {
            var lab = document.createElement('div');
            lab.className = 'frame-label';
            lab.textContent = el.name || '프레임';
            d.appendChild(lab);
          }
          if (isInst) {
            var tag = document.createElement('div');
            tag.className = 'instance-tag';
            tag.textContent = '인스턴스';
            d.appendChild(tag);
          }
        }
        return d;
      }

      if (el.type === 'rect' || el.type === 'ellipse') {
        this.paintFace(face, el);
        d.appendChild(face);
        this.buildText(el, d);
      } else if (el.type === 'text') {
        if (el.fill || (el.fillType === 'gradient')) {
          this.paintFace(face, el);
          d.appendChild(face);
        }
        this.buildText(el, d);
      } else if (el.type === 'image') {
        if (el.src) {
          var img = document.createElement('img');
          img.src = el.src;
          img.alt = '';
          img.draggable = false;
          if (el.radius) img.style.borderRadius = el.radius + 'px';
          var mask = FD.pictureMask(el);
          if (el.pptxCrop || el.pptxEllipse || mask || el.flipX || el.flipY) {
            var frame = document.createElement('div'), box = FD.cropRect(el);
            frame.className = 'el-face';
            frame.style.overflow = 'hidden';
            if (mask) {
              var pathData = mask.map(function(op){
                return op[0]+op.slice(1).map(function(x,i){return FD.round(x*(i%2?el.h:el.w),3);}).join(' ');
              }).join(' ');
              frame.style.clipPath='path("'+pathData+'")';
            }
            frame.style.borderRadius = el.pptxEllipse ? '50%' : (el.radius || 0)+'px';
            frame.style.transform = 'scale('+(el.flipX?-1:1)+','+(el.flipY?-1:1)+')';
            img.style.cssText = 'position:absolute;left:'+(box.x*100)+'%;top:'+(box.y*100)+'%;width:'+(box.w*100)+'%;height:'+(box.h*100)+'%';
            frame.appendChild(img); d.appendChild(frame);
          } else d.appendChild(img);
        } else {
          face.style.background = '#E8EAF0';
          face.style.borderRadius = (el.radius || 0) + 'px';
          d.appendChild(face);
        }
      } else if (el.type === 'line') {
        this.buildLine(el, d);
      } else if (el.type === 'table') {
        this.buildTable(el, d, isThumb);
      } else if (el.type === 'chart') {
        this.buildChart(el, d, theme);
      }

      if (!isThumb && !decor) this.addHandles(d, el);
      return d;
    },

    addHandles: function (d, el) {
      var hl = document.createElement('div');
      hl.className = 'el-line-hl';
      d.appendChild(hl);
      var handles = el.type === 'line' ? ['p1', 'p2']
        : (el.type === 'table' || el.type === 'chart' ? ['se', 'e', 's']
          : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rot']);
      handles.forEach(function (h) {
        var hd = document.createElement('div');
        hd.className = 'handle';
        hd.dataset.h = h;
        d.appendChild(hd);
      });
    },

    paintFace: function (face, el) {
      var isPoly = FD.isPolygon(el) || el.type === 'star';
      var gradient = el.fillType === 'gradient';
      if (gradient) face.style.background = FD.gradientCss(el);
      else face.style.background = el.fill ? FD.withAlpha(el.fill, 1) : 'transparent';

      if (el.stroke && el.strokeWidth > 0) face.style.border = el.strokeWidth + 'px solid ' + el.stroke;
      if (el.type === 'ellipse') face.style.borderRadius = '50%';
      else if (isPoly) face.style.clipPath = FD.clipPath(el.shape, el.w, el.h, el.arrowAdjust);
      else face.style.borderRadius = (el.radius || 0) + 'px';

      if (el.shadow && el.shadow.on) {
        if (isPoly) face.style.filter = 'drop-shadow(' + (el.shadow.dx || 0) + 'px ' + (el.shadow.dy || 0) + 'px ' +
          (el.shadow.blur == null ? 18 : el.shadow.blur) + 'px ' + FD.withAlpha(el.shadow.color || '#000000', el.shadow.opacity == null ? 0.35 : el.shadow.opacity) + ')';
        else face.style.boxShadow = FD.shadowCss(el);
      }
    },

    buildText: function (el, d) {
      var t = document.createElement('div');
      t.className = 'el-text';
      t.style.fontFamily = '"' + (el.fontFamily || 'Noto Sans KR') + '", "Noto Sans KR", sans-serif';
      t.style.fontSize = (el.fontSize || 32) + 'px';
      t.style.fontWeight = el.fontWeight || 400;
      t.style.color = el.color || '#101828';
      t.style.textAlign = el.align || 'left';
      t.style.lineHeight = el.lineHeight || 1.25;
      t.style.letterSpacing = (el.letterSpacing || 0) + 'px';
      t.style.alignItems = el.valign === 'middle' ? 'center' : (el.valign === 'bottom' ? 'flex-end' : 'flex-start');
      t.style.justifyContent = 'flex-start';
      if (el.type !== 'text') t.style.padding = (el.textPad == null ? 8 : el.textPad) + 'px';

      var inner = document.createElement('div');
      inner.className = 't-inner' + (el.bullet ? ' bulleted' : '');
      var runs = FD.pptxRuns(el);
      if (runs) {
        runs.forEach(function (r) {
          var span = document.createElement('span'), s = r.style;
          span.textContent = r.text;
          if (s.color) span.style.color = s.color;
          if (s.fontSize) span.style.fontSize = s.fontSize + 'px';
          if (s.fontWeight) span.style.fontWeight = s.fontWeight;
          if (s.italic != null) span.style.fontStyle = s.italic ? 'italic' : 'normal';
          if (s.letterSpacing != null) span.style.letterSpacing = s.letterSpacing + 'px';
          if (s.fontFamily) span.style.fontFamily = '"' + s.fontFamily.replace(/["\\]/g, '') + '",sans-serif';
          inner.appendChild(span);
        });
      } else if (el.bullet) {
        FD.lines(el.text).forEach(function (line) {
          var ln = document.createElement('div');
          ln.className = 't-line';
          ln.textContent = line || ' ';
          inner.appendChild(ln);
        });
      } else {
        inner.textContent = el.text || '';
      }
      t.appendChild(inner);
      d.appendChild(t);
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

    buildTable: function (el, d, isThumb) {
      var wrap = document.createElement('div');
      wrap.className = 'tbl';
      wrap.style.cssText = 'position:absolute;inset:0;border:' + (el.borderWidth || 0) + 'px solid ' +
        (el.borderColor || '#D8DEE9') + ';border-radius:' + (el.radius || 0) + 'px;overflow:hidden;background:' +
        (el.fill ? FD.withAlpha(el.fill, 1) : (el.fillType === 'gradient' ? FD.gradientCss(el) : 'transparent'));

      var cw = el.w / Math.max(1, el.cols), rh = el.h / Math.max(1, el.rows);
      var sel = FD.state.cellSel;
      for (var r = 0; r < el.rows; r++) {
        for (var c = 0; c < el.cols; c++) {
          var cell = (el.cells[r] && el.cells[r][c]) || { text: '' };
          var isHeader = el.headerRow && r === 0;
          var cd = document.createElement('div');
          cd.className = 'tbl-cell';
          cd.dataset.r = r; cd.dataset.c = c;
          var bg = cell.fill || (isHeader ? (el.headerFill || '#F1F3F9') : 'transparent');
          cd.style.cssText = 'position:absolute;left:' + (c * cw) + 'px;top:' + (r * rh) + 'px;width:' + cw +
            'px;height:' + rh + 'px;display:flex;align-items:center;padding:0 ' + (el.cellPad || 8) + 'px;' +
            'background:' + bg + ';color:' + (cell.color || (isHeader ? (el.headerColor || '#101828') : '#28313F')) + ';' +
            'font-size:' + (el.fontSize || 16) + 'px;font-weight:' + (cell.bold == null ? (isHeader ? 700 : 400) : (cell.bold ? 700 : 400)) + ';' +
            'justify-content:' + (cell.align === 'center' ? 'center' : (cell.align === 'right' ? 'flex-end' : 'flex-start')) + ';' +
            'letter-spacing:normal;line-height:1.25;' +
            (c < el.cols - 1 ? 'border-right:' + (el.borderWidth || 0) + 'px solid ' + (el.borderColor || '#D8DEE9') + ';' : '') +
            (r < el.rows - 1 ? 'border-bottom:' + (el.borderWidth || 0) + 'px solid ' + (el.borderColor || '#D8DEE9') + ';' : '');
          if (!isThumb && sel && sel.el === el.id && sel.r === r && sel.c === c) cd.classList.add('cell-sel');
          var txt = document.createElement('div');
          txt.className = 'cell-txt';
          txt.style.cssText = 'width:100%;white-space:pre-wrap;overflow:hidden;';
          txt.textContent = cell.text || '';
          cd.appendChild(txt);
          wrap.appendChild(cd);
        }
      }
      d.appendChild(wrap);
    },

    buildChart: function (el, d, theme) {
      var wrap = document.createElement('div');
      wrap.className = 'chart-wrap';
      wrap.style.cssText = 'position:absolute;inset:0;';
      wrap.innerHTML = FD.chart.svg(el, Math.max(20, el.w), Math.max(20, el.h), theme || { dark: false });
      d.appendChild(wrap);
    },

    /* click handling shared by the slide list and the grid view (Shift = range, Ctrl/Cmd = toggle) */
    selectSlideFromList: function (slideId, e) {
      var shift = !!(e && e.shiftKey);
      var toggle = !!(e && (e.ctrlKey || e.metaKey));
      var current = (FD.state.slideSelection || []).slice();
      if (shift) {
        var anchor = FD.state.slideAnchor && FD.model.slide(FD.state.slideAnchor)
          ? FD.state.slideAnchor : FD.state.currentSlideId;
        FD.model.setSlideSelection(FD.model.slideRange(anchor, slideId), slideId, true);
        return;
      }
      if (toggle) {
        var at = current.indexOf(slideId);
        if (at >= 0) current.splice(at, 1); else current.push(slideId);
        if (!current.length) current = [slideId];
        FD.model.setSlideSelection(current, slideId);
        FD.model.clearSelection();
        return;
      }
      FD.model.setSlideSelection([slideId], slideId);
      FD.model.clearSelection();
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
        var slideSel = FD.state.slideSelection || [];
        item.className = 'slide-item' +
          (slide.id === FD.state.currentSlideId ? ' active' : '') +
          (slideSel.indexOf(slide.id) >= 0 ? ' selected' : '');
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
        if (slide.notes) {
          var dot = document.createElement('span');
          dot.className = 'notes-dot';
          dot.title = '발표자 노트 있음';
          item.appendChild(dot);
        }
        item.title = (slide.name || ('슬라이드 ' + (i + 1))) +
          (slideSel.length > 1 ? ' · Shift+클릭 범위, Ctrl+클릭 개별 선택' : '');
        item.addEventListener('click', function (e) {
          self.selectSlideFromList(slide.id, e);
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

      function row(el, depth, parentId) {
        var r = document.createElement('div');
        r.className = 'layer-row' +
          (FD.state.selection.indexOf(el.id) >= 0 ? ' sel' : '') +
          (FD.state.selection.indexOf(parentId) >= 0 ? ' child-of-sel' : '') +
          (el.visible === false ? ' hidden-el' : '');
        if (depth) r.classList.add('depth-' + depth);
        r.dataset.el = el.id;
        r.dataset.testid = 'layer-' + el.id;
        if (parentId) r.dataset.parent = parentId;

        if (FD.isContainer(el) && el.type !== 'instance') {
          var caret = document.createElement('button');
          caret.className = 'l-btn caret-btn' + (FD.state.openGroups[el.id] ? ' on' : '');
          caret.innerHTML = FD.icon.caret;
          caret.title = FD.state.openGroups[el.id] ? '접기' : '펼치기';
          caret.dataset.act = 'caret';
          caret.addEventListener('click', function (e) {
            e.stopPropagation();
            FD.state.openGroups[el.id] = !FD.state.openGroups[el.id];
            self.renderLayers();
          });
          r.appendChild(caret);
        }

        var ico = document.createElement('span');
        ico.className = 'l-ico';
        ico.innerHTML = FD.iconFor(el);

        var name = document.createElement('span');
        name.className = 'l-name';
        name.textContent = el.name || FD.defaultName(el);
        if (FD.isContainer(el) && el.type !== 'instance') name.textContent += ' (' + (el.children || []).length + ')';

        if (el.isMaster) {
          var tagC = document.createElement('span');
          tagC.className = 'l-tag comp';
          tagC.textContent = '컴포넌트';
          tagC.title = '마스터 컴포넌트 — 고치면 인스턴스가 함께 바뀝니다';
        } else if (el.type === 'instance') {
          var tagI = document.createElement('span');
          tagI.className = 'l-tag inst';
          tagI.textContent = '인스턴스';
        }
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

        r.appendChild(ico); r.appendChild(name);
        if (typeof tagC !== 'undefined' && tagC) { r.appendChild(tagC); tagC = null; }
        if (typeof tagI !== 'undefined' && tagI) { r.appendChild(tagI); tagI = null; }
        r.appendChild(eye); r.appendChild(lock);
        r.addEventListener('pointerdown', function (e) {
          if (e.target.closest('.l-btn')) return;
          FD.model.select([parentId || el.id]);
        });
        list.appendChild(r);

        if (FD.isContainer(el) && el.type !== 'instance' && FD.state.openGroups[el.id]) {
          (el.children || []).slice().reverse().forEach(function (c) { row(c, depth + 1, el.id); });
        }
      }

      slide.elements.slice().reverse().forEach(function (el) { row(el, 0, null); });

      document.getElementById('layer-count').textContent = slide.elements.length;
      if (!slide.elements.length) {
        list.innerHTML = '<div class="layer-empty">아직 요소가 없어요.<br>상단 도구로 사각형·텍스트를 추가해 보세요.</div>';
      }
    },

    /* ───────────── notes bar ───────────── */
    renderNotes: function () {
      var wrap = document.getElementById('notes-bar');
      if (!wrap) return;
      var slide = FD.model.current();
      var ta = document.getElementById('notes-input');
      var badge = document.getElementById('notes-count');
      if (ta && slide && document.activeElement !== ta) ta.value = slide.notes || '';
      if (badge) badge.textContent = slide && slide.notes ? '노트 ' + slide.notes.length + '자' : '노트';
      wrap.classList.toggle('open', !!FD.state.notesOpen);
      var btn = document.getElementById('btn-notes');
      if (btn) btn.classList.toggle('active', !!FD.state.notesOpen);
    },

    toggleNotes: function (force) {
      FD.state.notesOpen = force == null ? !FD.state.notesOpen : !!force;
      this.renderNotes();
      var ta = document.getElementById('notes-input');
      if (FD.state.notesOpen && ta) ta.focus();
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
      /* multi-selection box */
      document.querySelectorAll('.slide-canvas .multibox').forEach(function (n) { n.remove(); });
      if (FD.state.mode === 'focus' && sel.length > 1) {
        var box = this.selectionBox();
        var canvas = this.canvasFor(FD.state.currentSlideId);
        if (box && canvas) canvas.appendChild(this.buildMultiBox(box));
      }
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
      var sel = FD.state.selection;
      var inspTitle = document.getElementById('insp-title');
      if (inspTitle) {
        inspTitle.textContent = sel.length > 1 ? sel.length + '개 선택' :
          (sel.length === 1 ? '요소' : '슬라이드');
      }
      var hint = document.getElementById('view-hint');
      if (hint) {
        hint.innerHTML = FD.state.mode === 'grid'
          ? '요소를 다른 슬라이드로 드래그 · <b>Alt</b>+드래그 복사 · <b>G</b> 포커스 뷰'
          : 'Space+드래그 이동 · Ctrl+휠 확대 · <b>Ctrl+G</b> 그룹 · <b>G</b> 그리드 뷰';
      }
      var stage = document.getElementById('stage');
      if (stage && FD.state.mode === 'focus') this.applyTransform();
      var tr = document.getElementById('slide-transition');
      var cur = FD.model.current();
      if (tr && cur && document.activeElement !== tr) tr.value = cur.transition || 'none';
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

    flashSaved: function () { this.setSaveStatus('saved'); },

    /* 저장 상태 배지 — 실제 쓰기 결과만 '저장됨'으로 보여줍니다 */
    setSaveStatus: function (state, detail) {
      var b = document.getElementById('saved-badge');
      if (!b) return;
      var labels = {
        pending: '변경됨',
        saving: '저장 중…',
        saved: '저장됨',
        error: '저장 실패 · 미저장',
        conflict: '다른 탭에서 수정됨 · 내 사본 보관',
        'read-error': '읽기 오류 · 저장 잠금'
      };
      b.dataset.state = state;
      b.textContent = labels[state] || state;
      b.hidden = false;
      b.title = (detail && (detail.error || detail.reason)) || '';
      var actions = document.getElementById('save-actions');
      if (actions) {
        actions.hidden = !(state === 'error' || state === 'conflict' || state === 'read-error');
        var detach = document.getElementById('save-detach');
        if (detach) detach.hidden = state !== 'conflict';
        var reload = document.getElementById('save-reload');
        if (reload) reload.hidden = state === 'read-error';
      }
      clearTimeout(this._saveTimer);
      if (state === 'saved') {
        var self = this;
        this._saveTimer = setTimeout(function () {
          if (b.dataset.state === 'saved') b.hidden = true;
        }, 1400);
      }
    }
  };

  FD.view = view;

  FD.bus.on('doc', function () { view.render(); });
  FD.bus.on('slide', function () { view.render(); });
  FD.bus.on('selection', function () { view.updateSelection(); FD.inspector && FD.inspector.update(); view.updateChrome(); });
  FD.bus.on('saved', function (res) { view.flashSaved(res); });
  FD.bus.on('save-status', function (state, detail) { view.setSaveStatus(state, detail); });
})(window.FD);
