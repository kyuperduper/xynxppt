/* figdeck — canvas interactions: select, move (cross-slide), resize, rotate, create, snap, edit */
(function (FD) {
  'use strict';

  var drag = null;
  var editing = null;   /* { el, node, inner } */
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

  function applyElStyle(el) {
    var node = document.querySelector('.el[data-el="' + el.id + '"]');
    if (!node) return;
    node.style.left = el.x + 'px';
    node.style.top = el.y + 'px';
    node.style.width = Math.max(1, el.w) + 'px';
    node.style.height = Math.max(1, el.h) + 'px';
    node.style.transform = 'rotate(' + (el.rotation || 0) + 'deg)';
    node.style.opacity = el.opacity == null ? 1 : el.opacity;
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
      xs.push(o.id === el.id ? 0 : o.x, o.x + o.w / 2, o.x + o.w);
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

  /* ───────── pointer down ───────── */
  function onPointerDown(e) {
    if (e.button === 2) return;
    var t = e.target;
    var node = t.closest ? t.closest('.el') : null;
    var handleNode = t.closest ? t.closest('.handle') : null;
    var canvas = t.closest ? t.closest('.slide-canvas') : null;

    if (S().spaceDown || e.button === 1) { startPan(e); return; }

    if (editing && (!node || node !== editing.node)) finishEditing();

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
      var el = FD.model.slide(slideId) && FD.model.slide(slideId).elements.filter(function (x) { return x.id === elId; })[0];
      if (!el) return;
      if (el.locked && node.classList.contains('sel') === false) {
        /* locked: fall through to canvas behaviour */
      } else {
        var now = Date.now();
        /* pointer capture swallows native dblclick targeting, so detect it here.
           Editing waits for pointerup so a quick drag still wins. */
        var doubleTap = !!(lastTap && lastTap.id === elId && now - lastTap.t < 420 &&
          el.type === 'text' && !el.locked);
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
        startMove(e, node, el);
        if (doubleTap && drag) drag.wantEdit = el;
        return;
      }
    }

    /* creation tools */
    if (canvas && S().tool !== 'select') { startCreate(e, canvas.dataset.slide); return; }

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
    applyElStyle(d.el);
    if (d.el.type === 'line') refreshLine(d.el);
    updateHud(d.el);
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
    var el = FD.newElement(tool, {
      x: p.x, y: p.y, w: 1, h: 1,
      fill: tool === 'text' ? null : (tool === 'line' ? null : '#6E5BFF'),
      stroke: tool === 'line' ? '#101828' : null,
      strokeWidth: tool === 'line' ? 3 : 0,
      arrow: tool === 'line',
      text: tool === 'text' ? '' : '',
      fontSize: tool === 'text' ? 32 : 32
    });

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
        var def = d.tool === 'text' ? { w: 460, h: 64 } : (d.tool === 'line' ? { w: 320, h: 2 } : { w: 260, h: 180 });
        el.w = def.w; el.h = def.h;
        if (d.tool === 'rect' || d.tool === 'ellipse') {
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
        var editNode = document.querySelector('.el[data-el="' + d.wantEdit.id + '"]');
        if (editNode) startEditing(d.wantEdit, editNode);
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

  /* ───────── text editing ───────── */
  function startEditing(el, node) {
    if (!el || el.type !== 'text') return;
    FD.model.capture();
    node.classList.add('editing');
    var inner = node.querySelector('.t-inner');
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
      el.text = inner.innerText.replace(/\n$/, '');
      var wasAuto = el.name === FD.defaultName(Object.assign({}, el, { text: '' }));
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
    editing = { el: el, node: node, inner: inner, onInput: onInput, onKey: onKey, onBlur: onBlur, textEl: textEl };
    FD.view.renderLayers();
  }

  function finishEditing() {
    if (!editing) return;
    var ed = editing;
    editing = null;
    ed.inner.removeEventListener('input', ed.onInput);
    ed.inner.removeEventListener('keydown', ed.onKey);
    ed.inner.removeEventListener('blur', ed.onBlur);
    ed.inner.contentEditable = 'false';
    ed.node.classList.remove('editing');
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
    var node = e.target.closest && e.target.closest('.el');
    document.querySelectorAll('.el.hover').forEach(function (n) { if (n !== node) n.classList.remove('hover'); });
    if (node && !node.classList.contains('sel')) node.classList.add('hover');
  }

  /* ───────── double click ───────── */
  function onDblClick(e) {
    var node = e.target.closest && e.target.closest('.el');
    if (!node) return;
    var loc = FD.model.locate(node.dataset.el);
    if (!loc) return;
    if (loc.el.type === 'text') {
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
          setTool(b.dataset.tool);
        });
      });
    },
    setTool: setTool,
    startEditing: startEditing,
    finishEditing: finishEditing,
    isEditing: function () { return !!editing; }
  };

  FD.interact = interact;
})(window.FD);
