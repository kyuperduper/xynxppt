/* figdeck — canvas interactions: select, move (cross-slide), resize, rotate, create, snap, edit */
(function (FD) {
  'use strict';

  var drag = null;
  var editing = null;   /* { type:'text'|'cell', el, node, inner } */
  var spaceDown = false;
  var lastTap = null;   /* { id, t } — pointer capture eats native dblclick targets */

  function S() { return FD.state; }
  function doc() { return FD.model.doc; }

  function canvasRect(slideId) {
    var c = FD.view.canvasFor(slideId);
    return c ? c.getBoundingClientRect() : null;
  }

  function scaleOf(slideId) {
    var r = canvasRect(slideId);
    return r ? r.width / doc().slideW : 1;
  }

  /* outermost .el (a group wins over its children) */
  function outerElNode(t) {
    var n = t && t.closest ? t.closest('.el') : null;
    while (n && n.parentElement) {
      var parent = n.parentElement.closest ? n.parentElement.closest('.el') : null;
      if (!parent) break;
      n = parent;
    }
    return n;
  }

  function applyElStyle(el) {
    var node = document.querySelector('.el[data-el="' + el.id + '"]');
    if (!node) return;
    node.style.left = el.x + 'px';
    node.style.top = el.y + 'px';
    node.style.width = Math.max(1, el.w) + 'px';
    node.style.height = Math.max(1, el.h) + 'px';
    node.style.transform = 'rotate(' + (el.rotation || 0) + 'deg)';
    node.style.opacity = el.opacity == null ? 1 : el.opacity;
    var t = node.querySelector(':scope > .el-text');
    if (t && el.fontSize) t.style.fontSize = el.fontSize + 'px';
  }

  /* rebuild a line's inner strokes after geometry change */
  function refreshLine(el) {
    var node = document.querySelector('.el[data-el="' + el.id + '"]');
    if (!node) return;
    Array.prototype.slice.call(node.children).forEach(function (ch) {
      if (ch.classList.contains('line-stroke') || ch.classList.contains('line-arrow')) ch.remove();
    });
    FD.view.buildLine(el, node);
  }

  function clearGuides() {
    document.querySelectorAll('.slide-canvas .guide').forEach(function (g) { g.remove(); });
  }

  function drawGuides(slideId, guides) {
    var canvas = FD.view.canvasFor(slideId);
    if (!canvas) return;
    clearGuides();
    guides.forEach(function (g) {
      var d = document.createElement('div');
      d.className = 'guide ' + (g.axis === 'x' ? 'v' : 'h');
      if (g.axis === 'x') d.style.left = g.pos + 'px';
      else d.style.top = g.pos + 'px';
      canvas.appendChild(d);
    });
  }

  /* ───────── snapping ───────── */
  function snapAxis(el, slideId, movedIds) {
    var W = doc().slideW, H = doc().slideH;
    var canvas = FD.view.canvasFor(slideId);
    var scale = canvas ? canvas.getBoundingClientRect().width / W : 1;
    var TH = 6 / scale;

    var slide = FD.model.slide(slideId);
    if (!slide) return { dx: 0, dy: 0, guides: [] };

    var xs = [0, W / 2, W], ys = [0, H / 2, H];
    slide.elements.forEach(function (o) {
      if (o.id === el.id || movedIds.indexOf(o.id) >= 0) return;
      if (o.visible === false) return;
      xs.push(o.x, o.x + o.w / 2, o.x + o.w);
      ys.push(o.y, o.y + o.h / 2, o.y + o.h);
    });

    var mine = [el.x, el.x + el.w / 2, el.x + el.w];
    var mineY = [el.y, el.y + el.h / 2, el.y + el.h];

    var bestX = null, bestY = null;
    mine.forEach(function (m) {
      xs.forEach(function (c) {
        var d = c - m;
        if (Math.abs(d) <= TH && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d: d, pos: c };
      });
    });
    mineY.forEach(function (m) {
      ys.forEach(function (c) {
        var d = c - m;
        if (Math.abs(d) <= TH && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d: d, pos: c };
      });
    });

    var guides = [];
    if (bestX) guides.push({ axis: 'x', pos: bestX.pos });
    if (bestY) guides.push({ axis: 'y', pos: bestY.pos });
    return { dx: bestX ? bestX.d : 0, dy: bestY ? bestY.d : 0, guides: guides };
  }

  /* snap only the edge being dragged, while resizing */
  function snapResize(el, slideId, handle, movedIds) {
    var W = doc().slideW, H = doc().slideH;
    var canvas = FD.view.canvasFor(slideId);
    if (!canvas) return { guides: [] };
    var scale = canvas.getBoundingClientRect().width / W;
    var TH = 6 / scale;
    var slide = FD.model.slide(slideId);
    if (!slide) return { guides: [] };

    var xs = [0, W / 2, W], ys = [0, H / 2, H];
    slide.elements.forEach(function (o) {
      if (o.id === el.id || movedIds.indexOf(o.id) >= 0 || o.visible === false) return;
      xs.push(o.x, o.x + o.w / 2, o.x + o.w);
      ys.push(o.y, o.y + o.h / 2, o.y + o.h);
    });

    var guides = [];
    function pick(target, list, axis) {
      var best = null;
      list.forEach(function (c) {
        var d = c - target;
        if (Math.abs(d) <= TH && (!best || Math.abs(d) < Math.abs(best.d))) best = { d: d, pos: c };
      });
      if (best) guides.push({ axis: axis, pos: best.pos });
      return best ? best.pos : target;
    }

    var right = el.x + el.w, bottom = el.y + el.h;
    if (handle.indexOf('e') >= 0) el.w = pick(right, xs, 'x') - el.x;
    if (handle.indexOf('s') >= 0) el.h = pick(bottom, ys, 'y') - el.y;
    if (handle.indexOf('w') >= 0) { var nx = pick(el.x, xs, 'x'); el.w = right - nx; el.x = nx; }
    if (handle.indexOf('n') >= 0) { var ny = pick(el.y, ys, 'y'); el.h = bottom - ny; el.y = ny; }
    return { guides: guides };
  }

  /* ───────── group helpers ───────── */
  function scaleGroupChildren(group, sx, sy) {
    (group.children || []).forEach(function (c) {
      c.x = FD.round(c.x * sx, 1);
      c.y = FD.round(c.y * sy, 1);
      c.w = Math.max(2, FD.round(c.w * sx, 1));
      c.h = Math.max(2, FD.round(c.h * sy, 1));
      if (c.fontSize) c.fontSize = Math.max(4, FD.round(c.fontSize * Math.min(sx, sy), 1));
      if (c.letterSpacing) c.letterSpacing = FD.round(c.letterSpacing * Math.min(sx, sy), 2);
      if (c.children) scaleGroupChildren(c, sx, sy);
    });
  }

  /* ───────── pointer down ───────── */
  function onPointerDown(e) {
    if (e.button === 2) return;
    var t = e.target;
    /* grid view: Shift/Ctrl(+Cmd) clicks pick slides, not canvas elements */
    if (t.closest && t.closest('.slide-cell') && (e.shiftKey || e.ctrlKey || e.metaKey)) return;
    /* overlay chrome inside the viewport (zoom bar, notes, popovers) is not canvas */
    if (t.closest && t.closest('.zoom-bar, .notes-bar, .view-hint, .popover, .modal')) return;
    var mhandle = t.closest ? t.closest('.mhandle') : null;
    var node = outerElNode(t);
    var handleNode = t.closest ? t.closest('.handle') : null;
    var canvas = t.closest ? t.closest('.slide-canvas') : null;

    if (S().spaceDown || e.button === 1) { startPan(e); return; }

    if (editing && (!node || node !== editing.node)) finishEditing();

    /* multi-selection bounding box */
    if (mhandle) {
      e.preventDefault();
      startMultiResize(e, mhandle.dataset.mh);
      return;
    }

    /* creation tools win over existing elements and their handles (draw anywhere) */
    if (canvas && S().tool !== 'select') { startCreate(e, canvas.dataset.slide); return; }

    /* resize / rotate / line endpoints */
    if (handleNode && node) {
      e.preventDefault();
      if (handleNode.dataset.h === 'rot') startRotate(e, node);
      else if (handleNode.dataset.h === 'p1' || handleNode.dataset.h === 'p2') startLineEnd(e, node, handleNode.dataset.h);
      else startResize(e, node, handleNode.dataset.h);
      return;
    }

    /* element */
    if (node && canvas) {
      var elId = node.dataset.el;
      var slideId = canvas.dataset.slide;
      var slide = FD.model.slide(slideId);
      var el = slide && slide.elements.filter(function (x) { return x.id === elId; })[0];
      if (!el) return;
      if (el.locked && node.classList.contains('sel') === false) {
        /* locked: fall through to canvas behaviour */
      } else {
        var now = Date.now();
        /* 컴포넌트 인스턴스: 더블클릭하면 그 자식의 텍스트를 그 자리에서 고친다 */
        var editTarget = null;
        if (el.type === 'instance' && FD.components) {
          var childNode = t.closest ? t.closest('.el[data-child]') : null;
          var childEl = childNode ? FD.components.childByChildId(el, childNode.dataset.child) : null;
          if (childEl && childEl.type !== 'group' && FD.hasText(childEl)) {
            editTarget = { el: childEl, node: childNode };
          }
        }
        /* pointer capture swallows native dblclick targeting, so detect it here.
           Editing waits for pointerup so a quick drag still wins. */
        var editable = (el.type === 'table') || (FD.hasText(el) && el.type !== 'group') || !!editTarget;
        var doubleTap = !!(lastTap && lastTap.id === elId && now - lastTap.t < 420 && editable && !el.locked);
        lastTap = doubleTap ? null : { id: elId, t: now };
        var already = node.classList.contains('sel');
        if (e.shiftKey) {
          var next = S().selection.slice();
          var i = next.indexOf(elId);
          if (i >= 0) next.splice(i, 1); else next.push(elId);
          FD.model.select(next, slideId);
        } else if (!already) {
          FD.model.select([elId], slideId);
        } else if (slideId !== S().currentSlideId) {
          FD.model.select([elId], slideId);
        }
        /* table cell selection */
        if (el.type === 'table') selectCellAt(el, e);
        startMove(e, node, el);
        if (doubleTap && drag) {
          drag.wantEdit = {
            el: el, point: clientToLocal(slideId, e.clientX, e.clientY),
            editEl: editTarget ? editTarget.el : el,
            editNode: editTarget ? editTarget.node : null
          };
        }
        return;
      }
    }

    /* empty area */
    if (canvas) {
      var sid = canvas.dataset.slide;
      if (sid !== S().currentSlideId) FD.model.setCurrentSlide(sid);
      FD.model.clearSelection();
      if (S().mode === 'focus') startMarquee(e, sid);
      return;
    }
    FD.model.clearSelection();
  }

  function clientToLocal(slideId, cx, cy) {
    var p = FD.view.toSlide(slideId, cx, cy);
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  }

  function selectCellAt(el, e) {
    var pt = clientToLocal(S().currentSlideId, e.clientX, e.clientY);
    var cw = el.w / Math.max(1, el.cols), rh = el.h / Math.max(1, el.rows);
    var c = FD.clamp(Math.floor((pt.x - el.x) / cw), 0, el.cols - 1);
    var r = FD.clamp(Math.floor((pt.y - el.y) / rh), 0, el.rows - 1);
    S().cellSel = { el: el.id, r: r, c: c };
    document.querySelectorAll('.tbl-cell.cell-sel').forEach(function (n) { n.classList.remove('cell-sel'); });
    var node = document.querySelector('.el[data-el="' + el.id + '"] .tbl-cell[data-r="' + r + '"][data-c="' + c + '"]');
    if (node) node.classList.add('cell-sel');
    if (FD.inspector) FD.inspector.update();
  }

  /* ───────── pan ───────── */
  function startPan(e) {
    var vp = document.getElementById('viewport');
    drag = { type: 'pan', sx: e.clientX, sy: e.clientY, px: S().pan.x, py: S().pan.y };
    vp.setPointerCapture(e.pointerId);
    document.body.style.cursor = 'grabbing';
  }

  /* ───────── move ───────── */
  function startMove(e, node, refEl) {
    var list = FD.model.selectedEls();
    if (!list.length) return;
    var slideId = node.closest('.slide-canvas').dataset.slide;
    FD.model.capture();

    if (e.altKey) {
      var copies = FD.model.duplicateElements(list.map(function (x) { return x.id; }));
      if (copies.length) {
        list = copies;
        FD.model.capture();
        /* re-point the DOM node to the copy */
        FD.view.render();
        node = document.querySelector('.el[data-el="' + copies[0].id + '"]');
      }
    }

    var pt0 = FD.view.toSlide(slideId, e.clientX, e.clientY);
    if (!pt0) return;

    drag = {
      type: 'move',
      slideId: slideId,
      els: list.map(function (el) { return { el: el, x: el.x, y: el.y }; }),
      movedIds: list.map(function (el) { return el.id; }),
      /* pointer offset inside the element, in slide units — survives slide changes */
      offX: pt0.x - list[0].x,
      offY: pt0.y - list[0].y,
      startClient: { x: e.clientX, y: e.clientY },
      startX: list[0].x, startY: list[0].y,
      single: list.length === 1,
      moved: false,
      alt: e.altKey
    };
    var vp = document.getElementById('viewport');
    vp.setPointerCapture(e.pointerId);
  }

  function moveDrag(e) {
    var d = drag;
    var dxc = e.clientX - d.startClient.x, dyc = e.clientY - d.startClient.y;
    if (Math.abs(dxc) + Math.abs(dyc) > 2) d.moved = true;

    var targetSlide = d.slideId;
    if (d.single) {
      var hit = FD.view.slideAtPoint(e.clientX, e.clientY);
      if (hit) targetSlide = hit;
    }

    if (targetSlide !== d.slideId) {
      /* element(s) cross into another slide: move the model entry + the DOM node */
      d.els.forEach(function (item) { FD.model.moveToSlide(item.el, targetSlide); });
      var canvas = FD.view.canvasFor(targetSlide);
      if (canvas) {
        d.els.forEach(function (item) {
          var node = document.querySelector('.el[data-el="' + item.el.id + '"]');
          if (node && node.parentNode !== canvas) canvas.appendChild(node);
        });
      }
      d.slideId = targetSlide;
      document.querySelectorAll('.slide-cell.drop-target').forEach(function (c) { c.classList.remove('drop-target'); });
      var cell = document.querySelector('.slide-cell[data-slide="' + targetSlide + '"]');
      if (cell) cell.classList.add('drop-target');
    }

    var pt = FD.view.toSlide(d.slideId, e.clientX, e.clientY);
    if (!pt || !pt.scale || !isFinite(pt.x) || !isFinite(pt.y)) return;

    var first = d.els[0];
    if (d.single) {
      first.el.x = FD.round(pt.x - d.offX, 1);
      first.el.y = FD.round(pt.y - d.offY, 1);
      var snap = snapAxis(first.el, d.slideId, d.movedIds);
      first.el.x = FD.round(first.el.x + snap.dx, 1);
      first.el.y = FD.round(first.el.y + snap.dy, 1);
      drawGuides(d.slideId, snap.guides);
      applyElStyle(first.el);
    } else {
      var dx = dxc / pt.scale, dy = dyc / pt.scale;
      d.els.forEach(function (item) {
        item.el.x = FD.round(item.x + dx, 1);
        item.el.y = FD.round(item.y + dy, 1);
        applyElStyle(item.el);
      });
      var mb = document.querySelector('.slide-canvas .multibox');
      if (mb && d.els.length) {
        var box = FD.view.selectionBox();
        if (box) {
          mb.style.left = box.x + 'px'; mb.style.top = box.y + 'px';
          mb.style.width = box.w + 'px'; mb.style.height = box.h + 'px';
        }
      }
    }
    updateHud(first.el);
  }

  function updateHud(el) {
    /* keep inspector numbers live during drag (cheap) */
    if (!el) return;
    var x = document.getElementById('insp-x');
    if (x && !document.activeElement.matches('input:focus')) {
      document.getElementById('insp-x').value = Math.round(el.x);
      document.getElementById('insp-y').value = Math.round(el.y);
      document.getElementById('insp-w').value = Math.round(el.w);
      document.getElementById('insp-h').value = Math.round(el.h);
    }
  }

  /* ───────── resize ───────── */
  function startResize(e, node, handle) {
    var elId = node.dataset.el;
    var loc = FD.model.locate(elId);
    if (!loc) return;
    FD.model.capture();
    drag = {
      type: 'resize', handle: handle, el: loc.el, slideId: loc.slide.id,
      start: { x: loc.el.x, y: loc.el.y, w: loc.el.w, h: loc.el.h },
      childStart: FD.isContainer(loc.el) ? JSON.stringify(loc.el.children || []) : null,
      startClient: { x: e.clientX, y: e.clientY }
    };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function resizeDrag(e) {
    var d = drag, r = canvasRect(d.slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var dx = (e.clientX - d.startClient.x) / scale;
    var dy = (e.clientY - d.startClient.y) / scale;
    var s = d.start, h = d.handle;
    var x = s.x, y = s.y, w = s.w, ht = s.h;

    if (h.indexOf('w') >= 0) { x = s.x + dx; w = s.w - dx; }
    if (h.indexOf('e') >= 0) { w = s.w + dx; }
    if (h.indexOf('n') >= 0) { y = s.y + dy; ht = s.h - dy; }
    if (h.indexOf('s') >= 0) { ht = s.h + dy; }

    if (e.shiftKey && h.length === 2) {
      var ratio = s.w / s.h;
      if (Math.abs(w / ratio) > Math.abs(ht)) ht = w / ratio; else w = ht * ratio;
    }

    if (w < 2) { w = 2; if (h.indexOf('w') >= 0) x = s.x + s.w - 2; }
    if (ht < 2) { ht = 2; if (h.indexOf('n') >= 0) y = s.y + s.h - 2; }

    d.el.x = FD.round(x, 1); d.el.y = FD.round(y, 1);
    d.el.w = FD.round(w, 1); d.el.h = FD.round(ht, 1);

    var rs = snapResize(d.el, d.slideId, h, [d.el.id]);
    d.el.w = Math.max(2, FD.round(d.el.w, 1));
    d.el.h = Math.max(2, FD.round(d.el.h, 1));
    drawGuides(d.slideId, rs.guides);

    if (FD.isContainer(d.el) && d.childStart) {
      d.el.children = JSON.parse(d.childStart);
      scaleGroupChildren(d.el, d.el.w / Math.max(1, s.w), d.el.h / Math.max(1, s.h));
      FD.view.render();
    } else {
      applyElStyle(d.el);
      if (d.el.type === 'line') refreshLine(d.el);
    }
    updateHud(d.el);
  }

  /* ───────── multi-selection resize ───────── */
  function startMultiResize(e, handle) {
    var box = FD.view.selectionBox();
    if (!box) return;
    var els = FD.model.selectedEls();
    FD.model.capture();
    drag = {
      type: 'mresize', handle: handle, box: box,
      startClient: { x: e.clientX, y: e.clientY },
      els: els.map(function (el) {
        return {
          el: el, x: el.x, y: el.y, w: el.w, h: el.h, fontSize: el.fontSize,
          childStart: FD.isContainer(el) ? JSON.stringify(el.children || []) : null
        };
      })
    };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function mresizeDrag(e) {
    var d = drag, r = canvasRect(S().currentSlideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var dx = (e.clientX - d.startClient.x) / scale;
    var dy = (e.clientY - d.startClient.y) / scale;
    var b = d.box, h = d.handle;
    var x = b.x, y = b.y, w = b.w, ht = b.h;
    if (h.indexOf('w') >= 0) { x = b.x + dx; w = b.w - dx; }
    if (h.indexOf('e') >= 0) { w = b.w + dx; }
    if (h.indexOf('n') >= 0) { y = b.y + dy; ht = b.h - dy; }
    if (h.indexOf('s') >= 0) { ht = b.h + dy; }
    w = Math.max(4, w); ht = Math.max(4, ht);
    var sx = w / Math.max(1, b.w), sy = ht / Math.max(1, b.h);

    d.els.forEach(function (item) {
      var el = item.el;
      el.x = FD.round(x + (item.x - b.x) * sx, 1);
      el.y = FD.round(y + (item.y - b.y) * sy, 1);
      el.w = Math.max(2, FD.round(item.w * sx, 1));
      el.h = Math.max(2, FD.round(item.h * sy, 1));
      if (item.fontSize) el.fontSize = Math.max(4, FD.round(item.fontSize * Math.min(sx, sy), 1));
      if (FD.isContainer(el) && item.childStart) {
        el.children = JSON.parse(item.childStart);
        scaleGroupChildren(el, sx, sy);
        var node = document.querySelector('.el[data-el="' + el.id + '"]');
        if (node) node.replaceWith(FD.view.buildElement(el, false, FD.view.themeFor(FD.model.current())));
        node = document.querySelector('.el[data-el="' + el.id + '"]');
        if (node) node.classList.add('sel');
      } else {
        applyElStyle(el);
      }
    });
    var mb = document.querySelector('.slide-canvas .multibox');
    if (mb) {
      mb.style.left = x + 'px'; mb.style.top = y + 'px';
      mb.style.width = w + 'px'; mb.style.height = ht + 'px';
      var tag = mb.querySelector('.multibox-tag');
      if (tag) tag.textContent = Math.round(w) + ' × ' + Math.round(ht);
    }
  }

  /* ───────── rotate ───────── */
  function startRotate(e, node) {
    var loc = FD.model.locate(node.dataset.el);
    if (!loc) return;
    FD.model.capture();
    drag = { type: 'rotate', el: loc.el, slideId: loc.slide.id };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function rotateDrag(e) {
    var d = drag, r = canvasRect(d.slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var cx = r.left + (d.el.x + d.el.w / 2) * scale;
    var cy = r.top + (d.el.y + d.el.h / 2) * scale;
    var ang = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI + 90;
    if (e.shiftKey) ang = Math.round(ang / 15) * 15;
    d.el.rotation = FD.round(((ang % 360) + 360) % 360, 1);
    applyElStyle(d.el);
    var rot = document.getElementById('insp-rot');
    if (rot) rot.value = Math.round(d.el.rotation);
  }

  /* ───────── line endpoints ───────── */
  function startLineEnd(e, node, which) {
    var loc = FD.model.locate(node.dataset.el);
    if (!loc) return;
    FD.model.capture();
    drag = { type: 'lineEnd', el: loc.el, slideId: loc.slide.id, which: which };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function lineEndDrag(e) {
    var d = drag, r = canvasRect(d.slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var pt = { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
    var el = d.el;
    var p1 = { x: el.x + (el.flipX ? el.w : 0), y: el.y + (el.flipY ? el.h : 0) };
    var p2 = { x: el.x + (el.flipX ? 0 : el.w), y: el.y + (el.flipY ? 0 : el.h) };
    if (d.which === 'p1') p1 = pt; else p2 = pt;
    el.x = FD.round(Math.min(p1.x, p2.x), 1);
    el.y = FD.round(Math.min(p1.y, p2.y), 1);
    el.w = FD.round(Math.abs(p2.x - p1.x), 1);
    el.h = FD.round(Math.abs(p2.y - p1.y), 1);
    el.flipX = p1.x > p2.x;
    el.flipY = p1.y > p2.y;
    applyElStyle(el);
    refreshLine(el);
    updateHud(el);
  }

  /* ───────── create ───────── */
  function startCreate(e, slideId) {
    var r = canvasRect(slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var p = { x: FD.round((e.clientX - r.left) / scale, 1), y: FD.round((e.clientY - r.top) / scale, 1) };
    var tool = S().tool;

    /* click-to-place objects */
    if (tool === 'table' || tool === 'chart') {
      var el0 = FD.newElement(tool, {
        x: FD.round(FD.clamp(p.x - 280, 0, doc().slideW - 560), 1),
        y: FD.round(FD.clamp(p.y - 150, 0, doc().slideH - 340), 1),
        w: 560, h: tool === 'table' ? 300 : 340
      });
      FD.model.tx(function () { FD.model.addElement(el0, slideId); });
      FD.model.select([el0.id], slideId);
      FD.view.render();
      setTool('select');
      return;
    }

    var shape = (tool === 'triangle' || tool === 'diamond' || tool === 'star') ? tool : 'rect';
    var type = (tool === 'triangle' || tool === 'diamond' || tool === 'star') ? 'rect' : tool;
    var makePatch = {
      x: p.x, y: p.y, w: 1, h: 1,
      shape: shape,
      fill: tool === 'text' ? null : (tool === 'line' ? null : (tool === 'frame' ? '#FFFFFF' : '#6E5BFF')),
      stroke: tool === 'line' ? '#101828' : null,
      strokeWidth: tool === 'line' ? 3 : 0,
      arrow: tool === 'line',
      text: '',
      fontSize: 32
    };
    if (tool === 'frame') makePatch.clipContent = false;
    var el = FD.newElement(type, makePatch);

    FD.model.capture();
    var slide = FD.model.slide(slideId);
    if (!slide) return;
    slide.elements.push(el);
    FD.view.render();
    FD.model.select([el.id], slideId);

    drag = {
      type: 'create', el: el, slideId: slideId, start: p,
      startClient: { x: e.clientX, y: e.clientY }, moved: false, tool: tool
    };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function createDrag(e) {
    var d = drag, r = canvasRect(d.slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var p = { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
    var x = Math.min(d.start.x, p.x), y = Math.min(d.start.y, p.y);
    var w = Math.abs(p.x - d.start.x), h = Math.abs(p.y - d.start.y);
    if (w > 2 || h > 2) d.moved = true;
    var el = d.el;
    el.x = FD.round(x, 1); el.y = FD.round(y, 1);
    el.w = FD.round(Math.max(1, w), 1); el.h = FD.round(Math.max(1, h), 1);
    var snap = snapAxis(el, d.slideId, [el.id]);
    drawGuides(d.slideId, snap.guides);
    applyElStyle(el);
    updateHud(el);
  }

  /* ───────── marquee ───────── */
  function startMarquee(e, slideId) {
    var r = canvasRect(slideId);
    if (!r) return;
    drag = {
      type: 'marquee', slideId: slideId, startClient: { x: e.clientX, y: e.clientY },
      start: { x: e.clientX - r.left, y: e.clientY - r.top }
    };
    document.getElementById('viewport').setPointerCapture(e.pointerId);
  }

  function marqueeDrag(e) {
    var d = drag, r = canvasRect(d.slideId);
    if (!r) return;
    var scale = r.width / doc().slideW;
    var x1 = (d.startClient.x - r.left) / scale, y1 = (d.startClient.y - r.top) / scale;
    var x2 = (e.clientX - r.left) / scale, y2 = (e.clientY - r.top) / scale;
    var rect = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    if (!d.box) {
      d.box = document.createElement('div');
      d.box.className = 'marquee';
      FD.view.canvasFor(d.slideId).appendChild(d.box);
    }
    d.box.style.left = rect.x + 'px';
    d.box.style.top = rect.y + 'px';
    d.box.style.width = rect.w + 'px';
    d.box.style.height = rect.h + 'px';
    var slide = FD.model.slide(d.slideId);
    if (!slide) return;
    var ids = slide.elements.filter(function (el) {
      return el.visible !== false && !(el.x + el.w < rect.x || el.x > rect.x + rect.w ||
        el.y + el.h < rect.y || el.y > rect.y + rect.h);
    }).map(function (el) { return el.id; });
    if (ids.join() !== S().selection.join()) FD.model.select(ids, d.slideId);
  }

  /* ───────── pointer move / up ───────── */
  function onPointerMove(e) {
    if (!drag) return;
    if (drag.type === 'pan') {
      S().pan = { x: drag.px + (e.clientX - drag.sx), y: drag.py + (e.clientY - drag.sy) };
      FD.view.applyTransform();
      return;
    }
    if (drag.type === 'move') moveDrag(e);
    else if (drag.type === 'resize') resizeDrag(e);
    else if (drag.type === 'mresize') mresizeDrag(e);
    else if (drag.type === 'rotate') rotateDrag(e);
    else if (drag.type === 'lineEnd') lineEndDrag(e);
    else if (drag.type === 'create') createDrag(e);
    else if (drag.type === 'marquee') marqueeDrag(e);
  }

  function onPointerUp(e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    document.body.style.cursor = '';

    if (d.type === 'pan') return;

    if (d.type === 'create') {
      clearGuides();
      var el = d.el;
      if (!d.moved) {
        /* simple click: give a sensible default box */
        var def = d.tool === 'text' ? { w: 460, h: 64 }
          : (d.tool === 'line' ? { w: 320, h: 2 }
            : (d.tool === 'frame' ? { w: 480, h: 320 } : { w: 260, h: 180 }));
        el.w = def.w; el.h = def.h;
        if (d.tool === 'rect' || d.tool === 'ellipse' || d.tool === 'triangle' ||
            d.tool === 'diamond' || d.tool === 'star' || d.tool === 'frame') {
          el.x = FD.round(FD.clamp(el.x, 0, doc().slideW - def.w), 1);
          el.y = FD.round(FD.clamp(el.y, 0, doc().slideH - def.h), 1);
        }
      }
      FD.model.commit();
      FD.view.render();
      setTool('select');
      if (d.tool === 'text') {
        var node = document.querySelector('.el[data-el="' + el.id + '"]');
        if (node) startEditing(el, node);
      }
      return;
    }

    if (d.type === 'marquee') {
      if (d.box) d.box.remove();
      return;
    }

    clearGuides();
    document.querySelectorAll('.slide-cell.drop-target').forEach(function (c) { c.classList.remove('drop-target'); });

    if (d.type === 'move') {
      if (!d.moved && d.wantEdit) {
        FD.model.commit();
        var editEl = d.wantEdit.editEl || d.wantEdit.el;
        var editNode = d.wantEdit.editNode || document.querySelector('.el[data-el="' + d.wantEdit.el.id + '"]');
        if (editNode) {
          if (editEl.type === 'table') startCellEdit(editEl, editNode, d.wantEdit.point);
          else startEditing(editEl, editNode);
        }
        return;
      }
      FD.model.commit();
      if (d.moved) {
        /* if the element left its slide, keep it selected on the new one */
        var targetSlide = FD.model.locate(d.els[0].el.id);
        if (targetSlide && targetSlide.slide.id !== S().currentSlideId) {
          S().currentSlideId = targetSlide.slide.id;
        }
        FD.view.render();
      }
    } else {
      FD.model.commit();
      FD.view.render();
    }
  }

  /* ───────── inline text editing ───────── */
  function startEditing(el, node) {
    if (!el || !FD.hasText(el) || el.type === 'group') return;
    FD.model.capture();
    node.classList.add('editing');
    var inner = node.querySelector('.el-text .t-inner');
    if (!inner) return;
    var textEl = node.querySelector('.el-text');
    inner.contentEditable = 'true';
    inner.style.outline = 'none';
    inner.focus();
    try {
      var range = document.createRange();
      range.selectNodeContents(inner);
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
    } catch (err) { /* ignore */ }

    var onInput = function () {
      var wasAuto = el.name === FD.defaultName(Object.assign({}, el, { text: '' }));
      el.text = inner.innerText.replace(/\n$/, '');
      if (wasAuto) el.name = FD.defaultName(el);
    };
    var onKey = function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); finishEditing(); }
    };
    var onBlur = function () { finishEditing(); };

    inner.addEventListener('input', onInput);
    inner.addEventListener('keydown', onKey);
    inner.addEventListener('blur', onBlur);
    editing = { type: 'text', el: el, node: node, inner: inner, onInput: onInput, onKey: onKey, onBlur: onBlur, textEl: textEl };
    FD.view.renderLayers();
  }

  /* ───────── table cell editing ───────── */
  function startCellEdit(el, node, point) {
    var cw = el.w / Math.max(1, el.cols), rh = el.h / Math.max(1, el.rows);
    var c = FD.clamp(Math.floor(((point ? point.x : el.x) - el.x) / cw), 0, el.cols - 1);
    var r = FD.clamp(Math.floor(((point ? point.y : el.y) - el.y) / rh), 0, el.rows - 1);
    S().cellSel = { el: el.id, r: r, c: c };
    var cellNode = node.querySelector('.tbl-cell[data-r="' + r + '"][data-c="' + c + '"]');
    if (!cellNode) return;
    var txt = cellNode.querySelector('.cell-txt');
    if (!txt) return;
    FD.model.capture();
    cellNode.classList.add('cell-sel', 'editing');
    txt.contentEditable = 'true';
    txt.focus();
    try {
      var range = document.createRange();
      range.selectNodeContents(txt);
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
    } catch (err) { /* ignore */ }

    var onInput = function () {
      el.cells[r][c].text = txt.innerText.replace(/\n$/, '');
    };
    var onKey = function (ev) {
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); finishEditing(); }
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); finishEditing(); }
    };
    var onBlur = function () { finishEditing(); };

    txt.addEventListener('input', onInput);
    txt.addEventListener('keydown', onKey);
    txt.addEventListener('blur', onBlur);
    editing = { type: 'cell', el: el, node: node, cellNode: cellNode, inner: txt, r: r, c: c, onInput: onInput, onKey: onKey, onBlur: onBlur };
    if (FD.inspector) FD.inspector.update();
  }

  function finishEditing() {
    if (!editing) return;
    var ed = editing;
    editing = null;
    ed.inner.removeEventListener('input', ed.onInput);
    ed.inner.removeEventListener('keydown', ed.onKey);
    ed.inner.removeEventListener('blur', ed.onBlur);
    ed.inner.contentEditable = 'false';
    if (ed.type === 'cell') {
      if (ed.cellNode) ed.cellNode.classList.remove('editing');
    } else {
      ed.node.classList.remove('editing');
    }
    FD.model.commit();
    FD.view.render();
  }

  /* ───────── wheel: zoom / pan ───────── */
  function onWheel(e) {
    if (S().mode !== 'focus') return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      var f = e.deltaY < 0 ? 1.08 : 1 / 1.08;
      FD.view.setZoom(FD.view.zoom * f);
    } else {
      /* pan */
      e.preventDefault();
      S().pan = { x: S().pan.x - e.deltaX, y: S().pan.y - e.deltaY };
      FD.view.applyTransform();
    }
  }

  /* ───────── hover outline ───────── */
  function onHover(e) {
    if (drag || editing) return;
    var node = outerElNode(e.target);
    document.querySelectorAll('.el.hover').forEach(function (n) { if (n !== node) n.classList.remove('hover'); });
    if (node && !node.classList.contains('sel')) node.classList.add('hover');
  }

  /* ───────── double click ───────── */
  function onDblClick(e) {
    if (editing) return;
    var node = outerElNode(e.target);
    if (!node) return;
    var loc = FD.model.locate(node.dataset.el);
    if (!loc) return;
    if (loc.el.type === 'instance' && FD.components) {
      var childNode = e.target.closest ? e.target.closest('.el[data-child]') : null;
      var childEl = childNode ? FD.components.childByChildId(loc.el, childNode.dataset.child) : null;
      if (childEl && childEl.type !== 'group' && FD.hasText(childEl)) {
        FD.model.select([loc.el.id], loc.slide.id);
        startEditing(childEl, childNode);
      }
      return;
    }
    if (FD.hasText(loc.el) && loc.el.type !== 'group') {
      FD.model.select([loc.el.id], loc.slide.id);
      startEditing(loc.el, document.querySelector('.el[data-el="' + loc.el.id + '"]'));
    }
  }

  function setTool(tool) {
    S().tool = tool;
    document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    var vp = document.getElementById('viewport');
    vp.style.cursor = tool === 'select' ? '' : (tool === 'text' ? 'text' : 'crosshair');
  }

  var interact = {
    init: function () {
      var vp = document.getElementById('viewport');
      vp.addEventListener('pointerdown', onPointerDown);
      vp.addEventListener('pointermove', onPointerMove);
      vp.addEventListener('pointerup', onPointerUp);
      vp.addEventListener('pointercancel', onPointerUp);
      vp.addEventListener('pointermove', onHover);
      vp.addEventListener('dblclick', onDblClick);
      document.getElementById('focus-wrap').addEventListener('wheel', onWheel, { passive: false });

      document.querySelectorAll('.tool[data-tool]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.dataset.tool === 'image') { document.getElementById('image-input').click(); return; }
          if (b.dataset.tool === 'svg') { document.getElementById('svg-input').click(); return; }
          setTool(b.dataset.tool);
        });
      });
    },
    setTool: setTool,
    startEditing: startEditing,
    finishEditing: finishEditing,
    isEditing: function () { return !!editing; },
    editingKind: function () { return editing ? editing.type : null; }
  };

  FD.interact = interact;
})(window.FD);
