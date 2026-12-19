/* figdeck — native .pptx export (PptxGenJS) + OOXML post-pass + JSON save/load */
(function (FD) {
  'use strict';

  var PT_PER_PX = 72 / 96;     /* 1px = 0.75pt */
  var EMU_PER_PX = 9525;       /* 96px = 1in — 1280px = 13.333in (16:9 wide), 960px = 10in (4:3) */

  /* 빌드 중에만 바뀌는 값 — 원본 .pptx 크기에 맞춰 슬라이드를 만들 때 씀 */
  var emuPerPx = EMU_PER_PX;

  function hex6(c) {
    var h = FD.normHex(c);
    return h ? h.slice(1).toUpperCase() : '000000';
  }
  function inch(px) { return FD.round(px * emuPerPx / 914400, 5); }
  function pt(px) { return FD.round(px * PT_PER_PX, 2); }
  function emu(px) { return Math.round(px * emuPerPx); }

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

  function shadowOf(el) {
    if (!el.shadow || !el.shadow.on) return null;
    var s = el.shadow;
    var dist = Math.sqrt(Math.pow(s.dx || 0, 2) + Math.pow(s.dy || 0, 2));
    var angle = Math.atan2(s.dy || 0, s.dx || 0) * 180 / Math.PI;
    return {
      type: 'outer',
      color: hex6(s.color || '#000000'),
      opacity: s.opacity == null ? 0.35 : s.opacity,
      blur: Math.max(0, pt(s.blur == null ? 18 : s.blur)),
      offset: Math.max(0, pt(dist)),
      angle: FD.round(angle, 1)
    };
  }

  function linePoints(el) {
    var p1 = { x: el.x + (el.flipX ? el.w : 0), y: el.y + (el.flipY ? el.h : 0) };
    var p2 = { x: el.x + (el.flipX ? 0 : el.w), y: el.y + (el.flipY ? 0 : el.h) };
    return { p1: p1, p2: p2 };
  }

  function shapeTypeOf(pptx, el) {
    if (el.type === 'ellipse') return pptx.ShapeType.ellipse;
    var map = {
      triangle: pptx.ShapeType.triangle,
      diamond: pptx.ShapeType.diamond,
      star: pptx.ShapeType.star5,
      pentagon: pptx.ShapeType.pentagon,
      hexagon: pptx.ShapeType.hexagon, rightArrow: pptx.ShapeType.rightArrow
    };
    if (el.shape && map[el.shape]) return map[el.shape];
    return el.radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
  }

  /* build one PptxGenJS presentation object from the document
   * opts.emuPerPx  — 원본 .pptx 와 같은 슬라이드 크기로 맞출 때의 px→EMU
   * opts.layoutSize — 위 크기가 표준(16:9/4:3)이 아니면 커스텀 레이아웃으로 정의
   */
  function buildPresentation(opts) {
    if (typeof PptxGenJS === 'undefined') throw new Error('PptxGenJS 라이브러리를 찾을 수 없습니다');
    opts = opts || {};
    /* opts.doc — 한 장만 내보낼 때처럼 문서 모델 대신 임시 문서를 넘길 수 있다 */
    var doc = opts.doc || FD.model.doc;
    emuPerPx = opts.emuPerPx || EMU_PER_PX;
    /* 내보내기 직전 한 번 더 — 인스턴스의 개별 수정(overrides)이 자식에 반영된 상태로 나간다 */
    if (doc === FD.model.doc && FD.components && doc && (doc.components || []).length) {
      try { FD.components.syncAll(); } catch (e) { /* 내보내기를 막지는 않는다 */ }
    }
    var pptx = new PptxGenJS();
    if (opts.layoutSize && opts.layoutSize.cx > 0 && opts.layoutSize.cy > 0) {
      pptx.defineLayout({ name: 'FD_ORIGINAL', width: opts.layoutSize.cx / 914400, height: opts.layoutSize.cy / 914400 });
      pptx.layout = 'FD_ORIGINAL';
    } else {
      pptx.layout = doc.slideW > doc.slideH * 1.4 ? 'LAYOUT_WIDE' : 'LAYOUT_4x3';
    }
    pptx.author = 'XynxPPT';
    pptx.company = 'XynxPPT';
    pptx.title = doc.title || 'figdeck deck';
    pptx.subject = 'figdeck presentation';

    var plan = { slides: [] };

    function nameFor(el) { return 'fd-' + el.id; }

    function addText(s, el, common, name) {
      if (!el.text) return null;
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
        charSpacing: pt(el.letterSpacing || 0),
        transparency: FD.clamp(Math.round((1 - (el.opacity == null ? 1 : el.opacity)) * 100), 0, 100),
        objectName: name
      };
      var rich = FD.pptxRuns(el);
      if (rich) {
        s.addText(rich.map(function (r) {
          var st = r.style, o = {};
          if (st.color) o.color = hex6(st.color);
          if (st.fontSize) o.fontSize = pt(st.fontSize);
          if (st.fontFamily) o.fontFace = st.fontFamily;
          if (st.fontWeight) o.bold = st.fontWeight >= 600;
          if (st.italic != null) o.italic = st.italic;
          if (st.letterSpacing != null) o.charSpacing = pt(st.letterSpacing);
          return {text:r.text,options:o};
        }), opts);
      } else if (el.bullet) {
        var lines = FD.lines(el.text);
        var runs = lines.map(function (line, i) {
          return { text: line, options: { bullet: true, breakLine: i < lines.length - 1 } };
        });
        s.addText(runs, opts);
      } else {
        s.addText(String(el.text), opts);
      }
      return name;
    }

    function paint(s, el, post, ctx) {
      if (el.visible === false) return [];
      var ox = (ctx && ctx.offsetX) || 0;
      var oy = (ctx && ctx.offsetY) || 0;
      var added = [];
      if (el.type === 'group' || el.type === 'frame' || el.type === 'instance') {
        var childNames = [];
        var self = el.type === 'instance' ? el.self : (el.type === 'frame' ? el : null);
        if (self) {
          var bgName = nameFor(el) + (el.type === 'frame' ? '-frame' : '-self');
          var bgOpts = {
            x: inch(ox + el.x), y: inch(oy + el.y),
            w: inch(Math.max(1, el.w)), h: inch(Math.max(1, el.h)),
            fill: fillOf(self), line: lineOf(self), objectName: bgName
          };
          if (self.radius > 0) bgOpts.rectRadius = inch(Math.min(self.radius, Math.min(el.w, el.h) / 2));
          var bgShadow = shadowOf(self);
          if (bgShadow) bgOpts.shadow = bgShadow;
          s.addShape(self.radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect, bgOpts);
          if (self.fillType === 'gradient') {
            var sg = self.gradient || {};
            post.gradients.push({
              name: bgName, from: hex6(sg.from || '#6E5BFF'),
              to: hex6(sg.to || '#2FBF8F'), angle: sg.angle == null ? 90 : sg.angle
            });
          }
          added.push(bgName);
        }
        var inner = { offsetX: ox + el.x, offsetY: oy + el.y, local: true };
        (el.children || []).forEach(function (child) {
          childNames = childNames.concat(paint(s, child, post, inner));
        });
        if (el.type === 'group') {
          post.groups.push({
            name: nameFor(el) + '-group',
            x: emu(ox + el.x), y: emu(oy + el.y),
            w: emu(Math.max(1, el.w)), h: emu(Math.max(1, el.h)),
            rotation: el.rotation || 0,
            children: childNames
          });
        }
        return added.concat(childNames);
      }

      var abs = { x: el.x + ox, y: el.y + oy };
      var common = {
        x: inch(abs.x), y: inch(abs.y),
        w: inch(Math.max(1, el.w)), h: inch(Math.max(1, el.h)),
        rotate: el.rotation || 0
      };
      var name = nameFor(el);
      var shadow = shadowOf(el);

      if (el.type === 'rect' || el.type === 'ellipse') {
        if(el.shape==='rightArrow' && el.arrowAdjust) post.arrows.push({name:name,adj:el.arrowAdjust});
        var opts = Object.assign({}, common, {
          fill: fillOf(el), line: lineOf(el), objectName: name
        });
        if (shadow) opts.shadow = shadow;
        if (el.type === 'rect' && el.radius > 0 && (!el.shape || el.shape === 'rect')) {
          opts.rectRadius = inch(Math.min(el.radius, Math.min(el.w, el.h) / 2));
        }
        s.addShape(shapeTypeOf(pptx, el), opts);
        added.push(name);
        if (el.fillType === 'gradient') {
          var g = el.gradient || {};
          post.gradients.push({ name: name, from: hex6(g.from || '#6E5BFF'), to: hex6(g.to || '#2FBF8F'), angle: g.angle == null ? 90 : g.angle });
        }
        if (el.text) added.push(addText(s, el, common, name + '-t'));
        return added;
      }

      if (el.type === 'line') {
        var lp = linePoints(el);
        var x = Math.min(lp.p1.x, lp.p2.x) + ox, y = Math.min(lp.p1.y, lp.p2.y) + oy;
        var w = Math.abs(lp.p2.x - lp.p1.x), h = Math.abs(lp.p2.y - lp.p1.y);
        s.addShape(pptx.ShapeType.line, {
          x: inch(x), y: inch(y), w: inch(Math.max(0.01, w)), h: inch(Math.max(0.01, h)),
          flipH: !!el.flipX, flipV: !!el.flipY,
          rotate: el.rotation || 0,
          line: lineOf(el),
          objectName: name
        });
        added.push(name);
        return added;
      }

      if (el.type === 'text') {
        if (el.fill || el.fillType === 'gradient') {
          s.addShape(el.radius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect,
            Object.assign({}, common, { fill: fillOf(el), line: lineOf(el), objectName: name + '-bg' }));
          if (el.fillType === 'gradient') {
            var g2 = el.gradient || {};
            post.gradients.push({ name: name + '-bg', from: hex6(g2.from || '#6E5BFF'), to: hex6(g2.to || '#2FBF8F'), angle: g2.angle == null ? 90 : g2.angle });
          }
          added.push(name + '-bg');
        } else if (el.stroke && el.strokeWidth > 0) {
          s.addShape(pptx.ShapeType.rect,
            Object.assign({}, common, { fill: { color: 'FFFFFF', transparency: 100 }, line: lineOf(el), objectName: name + '-bg' }));
          added.push(name + '-bg');
        }
        if (addText(s, el, common, name)) added.push(name);
        return added;
      }

      if (el.type === 'image' && el.src) {
        var mask=FD.pictureMask(el);
        if (el.pptxCrop || el.pptxEllipse || mask) post.pictures.push({name:name,crop:el.pptxCrop,ellipse:el.pptxEllipse,mask:mask});
        s.addImage(Object.assign({}, common, { data: el.src, objectName: name, flipH:!!el.flipX, flipV:!!el.flipY }));
        added.push(name);
        return added;
      }

      if (el.type === 'table') {
        var rows = el.cells.map(function (row, r) {
          return row.map(function (cell) {
            var o = {};
            if (cell.fill) o.fill = { color: hex6(cell.fill) };
            else if (el.headerRow && r === 0 && el.headerFill) o.fill = { color: hex6(el.headerFill) };
            else if (el.fill) o.fill = { color: hex6(el.fill) };
            o.color = hex6(cell.color || (el.headerRow && r === 0 ? (el.headerColor || '#101828') : '#28313F'));
            o.bold = cell.bold == null ? !!(el.headerRow && r === 0) : !!cell.bold;
            if (cell.align) o.align = cell.align;
            return { text: String(cell.text == null ? '' : cell.text), options: o };
          });
        });
        var colW = [], rowH = [];
        for (var c = 0; c < el.cols; c++) colW.push(inch(el.w / el.cols));
        for (var r2 = 0; r2 < el.rows; r2++) rowH.push(inch(el.h / el.rows));
        s.addTable(rows, {
          x: common.x, y: common.y, w: common.w, h: common.h,
          colW: colW, rowH: rowH,
          border: { type: 'solid', color: hex6(el.borderColor || '#D8DEE9'), pt: Math.max(0.5, pt(el.borderWidth || 1)) },
          fontSize: pt(el.fontSize || 16),
          fontFace: el.fontFamily || 'Noto Sans KR',
          color: '28313F',
          valign: 'middle',
          margin: Math.max(1, pt(el.cellPad || 8) / 2),
          objectName: name
        });
        added.push(name);
        return added;
      }

      if (el.type === 'chart') {
        var d = FD.chart.data(el);
        var kind = FD.chart.pptxType(el);
        var series = [{ name: el.seriesName || '시리즈 1', labels: d.labels, values: d.values }];
        var chartOpts = {
          x: common.x, y: common.y, w: common.w, h: common.h,
          objectName: name,
          showLegend: el.showLegend !== false,
          legendPos: 'b',
          legendFontFace: el.fontFamily || 'Noto Sans KR',
          legendFontSize: 10,
          catAxisLabelFontFace: el.fontFamily || 'Noto Sans KR',
          catAxisLabelFontSize: 10,
          valAxisLabelFontFace: el.fontFamily || 'Noto Sans KR',
          valAxisLabelFontSize: 10,
          chartColors: FD.chart.colors(el).map(function (c) { return hex6(c); }),
          border: { pt: 0, color: 'FFFFFF' },
          showTitle: !!(el.chartTitle || '').trim(),
          title: el.chartTitle || '',
          titleFontSize: 12,
          titleFontFace: el.fontFamily || 'Noto Sans KR'
        };
        if (kind === 'bar') { chartOpts.barDir = 'col'; chartOpts.showValue = false; }
        if (kind === 'pie') { chartOpts.showPercent = true; chartOpts.showValue = false; }
        s.addChart(pptx.ChartType[kind], series, chartOpts);
        added.push(name);
        return added;
      }
      return added;
    }

    doc.slides.forEach(function (slide) {
      var s = pptx.addSlide();
      s.background = { color: hex6(slide.background) };
      var post = { gradients: [], groups: [], pictures: [], arrows: [] };
      plan.slides.push(post);
      slide.elements.forEach(function (el) { paint(s, el, post, { offsetX: 0, offsetY: 0 }); });
      if (slide.notes && String(slide.notes).trim()) s.addNotes(String(slide.notes));
    });

    return { pptx: pptx, plan: plan };
  }

  /* ───────────── OOXML post-pass: gradient fills + native shape groups ───────────── */
  var NSP = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  var NSA = 'http://schemas.openxmlformats.org/drawingml/2006/main';

  function findShapeByName(doc, name) {
    var ids = doc.getElementsByTagName('p:cNvPr');
    for (var i = 0; i < ids.length; i++) {
      if (ids[i].getAttribute('name') === name) {
        var n = ids[i];
        while (n && n.nodeName !== 'p:sp' && n.nodeName !== 'p:pic' && n.nodeName !== 'p:graphicFrame' && n.nodeName !== 'p:grpSp') {
          n = n.parentNode;
        }
        return n;
      }
    }
    return null;
  }

  function directChild(parent, prefix) {
    for (var i = 0; i < parent.childNodes.length; i++) {
      var c = parent.childNodes[i];
      if (c.nodeName && c.nodeName.indexOf(prefix) === 0) return c;
    }
    return null;
  }

  function applyGradient(doc, spec) {
    var shape = findShapeByName(doc, spec.name);
    if (!shape) return false;
    var spPr = directChild(shape, 'p:spPr');
    if (!spPr) return false;
    ['a:solidFill', 'a:noFill', 'a:gradFill', 'a:pattFill', 'a:blipFill'].forEach(function (tag) {
      var n = directChild(spPr, tag);
      if (n) spPr.removeChild(n);
    });
    var grad = doc.createElementNS(NSA, 'a:gradFill');
    grad.setAttribute('rotWithShape', '1');
    var gsLst = doc.createElementNS(NSA, 'a:gsLst');
    [[0, spec.from], [100000, spec.to]].forEach(function (pair) {
      var gs = doc.createElementNS(NSA, 'a:gs');
      gs.setAttribute('pos', String(pair[0]));
      var clr = doc.createElementNS(NSA, 'a:srgbClr');
      clr.setAttribute('val', pair[1]);
      gs.appendChild(clr);
      gsLst.appendChild(gs);
    });
    grad.appendChild(gsLst);
    var lin = doc.createElementNS(NSA, 'a:lin');
    var ang = ((Number(spec.angle) || 0) - 90 + 360) % 360;
    lin.setAttribute('ang', String(Math.round(ang * 60000)));
    lin.setAttribute('scaled', '0');
    grad.appendChild(lin);
    var ln = directChild(spPr, 'a:ln');
    if (ln) spPr.insertBefore(grad, ln); else spPr.appendChild(grad);
    return true;
  }

  function applyGroup(doc, spec, idRef) {
    var nodes = [];
    spec.children.forEach(function (name) {
      var s = findShapeByName(doc, name);
      if (s) nodes.push(s);
    });
    if (!nodes.length) return false;
    var spTree = nodes[0].parentNode;

    var grp = doc.createElementNS(NSP, 'p:grpSp');
    var nv = doc.createElementNS(NSP, 'p:nvGrpSpPr');
    var cNvPr = doc.createElementNS(NSP, 'p:cNvPr');
    cNvPr.setAttribute('id', String(++idRef.v));
    cNvPr.setAttribute('name', spec.name);
    nv.appendChild(cNvPr);
    nv.appendChild(doc.createElementNS(NSP, 'p:cNvGrpSpPr'));
    nv.appendChild(doc.createElementNS(NSP, 'p:nvPr'));
    grp.appendChild(nv);

    var pr = doc.createElementNS(NSP, 'p:grpSpPr');
    var xfrm = doc.createElementNS(NSA, 'a:xfrm');
    if (spec.rotation) xfrm.setAttribute('rot', String(Math.round(spec.rotation * 60000)));
    var off = doc.createElementNS(NSA, 'a:off');
    off.setAttribute('x', String(spec.x)); off.setAttribute('y', String(spec.y));
    var ext = doc.createElementNS(NSA, 'a:ext');
    ext.setAttribute('cx', String(spec.w)); ext.setAttribute('cy', String(spec.h));
    var chOff = doc.createElementNS(NSA, 'a:chOff');
    chOff.setAttribute('x', String(spec.x)); chOff.setAttribute('y', String(spec.y));
    var chExt = doc.createElementNS(NSA, 'a:chExt');
    chExt.setAttribute('cx', String(spec.w)); chExt.setAttribute('cy', String(spec.h));
    xfrm.appendChild(off); xfrm.appendChild(ext); xfrm.appendChild(chOff); xfrm.appendChild(chExt);
    pr.appendChild(xfrm);
    grp.appendChild(pr);

    spTree.insertBefore(grp, nodes[0]);
    nodes.forEach(function (n) { grp.appendChild(n); });
    return true;
  }

  function postProcessSlide(xml, post) {
    if (!post || (!post.gradients.length && !post.groups.length && !(post.pictures && post.pictures.length) && !(post.arrows && post.arrows.length))) return xml;
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (!doc || doc.getElementsByTagName('parsererror').length) return xml;

    (post.arrows||[]).forEach(function(spec){
      var sp=findShapeByName(doc,spec.name);
      var geo=sp && sp.getElementsByTagNameNS(NSA,'prstGeom')[0];
      if (!geo || geo.getAttribute('prst')!=='rightArrow') return;
      var list=directChild(geo,'a:avLst');
      if(!list) geo.appendChild(list=doc.createElementNS(NSA,'a:avLst'));
      ['adj1','adj2'].forEach(function(k){if(!Number.isFinite(spec.adj[k]))return;
        var gd=doc.createElementNS(NSA,'a:gd');gd.setAttribute('name',k);gd.setAttribute('fmla','val '+Math.round(spec.adj[k]));list.appendChild(gd);});
    });
    (post.pictures || []).forEach(function (spec) {
      var pic = findShapeByName(doc,spec.name);
      if (!pic) return;
      if (spec.crop) {
        var fill=directChild(pic,'p:blipFill'), rect=fill && directChild(fill,'a:srcRect');
        if (fill && !rect) {rect=doc.createElementNS(NSA,'a:srcRect');fill.insertBefore(rect,directChild(fill,'a:stretch') || directChild(fill,'a:tile') || null);}
        ['l','t','r','b'].forEach(function(k){if(rect && Number.isFinite(spec.crop[k])) rect.setAttribute(k,String(Math.round(spec.crop[k])));});
      }
      var sp=directChild(pic,'p:spPr'), geo=sp && directChild(sp,'a:prstGeom');
      if(spec.ellipse && geo) geo.setAttribute('prst','ellipse');
      if(spec.mask && geo) {
        var make=function(n){return doc.createElementNS(NSA,'a:'+n);};
        var cust=make('custGeom'), list=make('pathLst'), contour=make('path'), kinds={M:'moveTo',L:'lnTo',C:'cubicBezTo',Q:'quadBezTo',Z:'close'};
        contour.setAttribute('w','1000000');contour.setAttribute('h','1000000');
        spec.mask.forEach(function(op){
          var cmd=make(kinds[op[0]]);
          for(var j=1;j<op.length;j+=2){var pt=make('pt');pt.setAttribute('x',String(Math.round(op[j]*1000000)));pt.setAttribute('y',String(Math.round(op[j+1]*1000000)));cmd.appendChild(pt);}
          contour.appendChild(cmd);
        });
        list.appendChild(contour);cust.appendChild(list);sp.replaceChild(cust,geo);
      }
    });
    post.gradients.forEach(function (g) {
      try { applyGradient(doc, g); } catch (e) { console.warn('gradient post-pass', e); }
    });
    var idRef = { v: 1 };
    Array.prototype.forEach.call(doc.getElementsByTagName('p:cNvPr'), function (n) {
      var v = parseInt(n.getAttribute('id') || '0', 10);
      if (v > idRef.v) idRef.v = v;
    });
    post.groups.forEach(function (g) {
      try { applyGroup(doc, g, idRef); } catch (e) { console.warn('group post-pass', e); }
    });

    var out = new XMLSerializer().serializeToString(doc);
    out = out.replace(/^<\?xml[^>]*\?>\s*/, '');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + out;
  }

  var pptxPost = {
    NSP: NSP,
    NSA: NSA,
    postProcessSlide: postProcessSlide,

    /* blob → rewritten blob */
    run: function (blob, plan) {
      if (!plan || !plan.slides.length) return Promise.resolve(blob);
      if (typeof JSZip === 'undefined') return Promise.resolve(blob);
      return new JSZip().loadAsync(blob).then(function (zip) {
        var jobs = [];
        plan.slides.forEach(function (post, i) {
          if (!post.gradients.length && !post.groups.length && !(post.pictures && post.pictures.length) && !(post.arrows && post.arrows.length)) return;
          var path = 'ppt/slides/slide' + (i + 1) + '.xml';
          var f = zip.file(path);
          if (!f) return;
          jobs.push(f.async('string').then(function (xml) {
            zip.file(path, postProcessSlide(xml, post));
          }));
        });
        return Promise.all(jobs).then(function () {
          return zip.generateAsync({
            type: 'blob',
            mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            compression: 'DEFLATE'
          });
        });
      });
    }
  };

  function safeName(s) {
    return String(s || 'deck').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'deck';
  }

  var exporter = {
    buildPresentation: buildPresentation,
    postProcessSlide: postProcessSlide,
    safeName: safeName,

    /* 패스스루 판정 + PptxGenJS 빌드 + OOXML 후처리 + 원본 병합
     * opts.doc — 이 문서를 내보낸다(기본: 편집 중인 문서). 한 장 내보내기가 임시 1장 문서를 넘긴다 */
    buildPackage: function (opts) {
      opts = opts || {};
      var self = this;
      var doc = opts.doc || FD.model.doc;
      if (!opts.noPassthrough && doc.nativeSource && FD.store.hasNativeWorkspace) {
        var order = doc.nativeSlidePaths || [];
        var size = doc.nativeSlideSize;
        var exact = (!size || (size.w === doc.slideW && size.h === doc.slideH)) && order.length === doc.slides.length && doc.slides.every(function (slide, index) {
          return slide.passthrough && slide.passthrough.archiveId === doc.nativeSource && slide.passthrough.slidePath === order[index]
            && FD.passthrough.digestSlide(slide) === slide.passthrough.digest;
        });
        if (!exact) return Promise.reject(new Error('현재 편집을 원본 패키지 그대로 내보낼 수 없습니다. 원본을 다시 열거나 “전체 새로 생성”을 명시적으로 선택하세요.'));
        return FD.store.verifyNativeArchive(doc.nativeSource).then(function () {
          return FD.store.nativeArchive(doc.nativeSource, true);
        }).then(function (blob) {
          return { blob: blob, summary: { total: order.length, preserved: order.length, rebuilt: 0, exact: true } };
        });
      }
      return FD.passthrough.prepare(doc, opts).then(function (ctx) {
        if (!opts.noPassthrough && (ctx.summary.reasons.missing || ctx.items.some(function (item) {
          return item.slide.pptxSourceRequired && !item.archiveId;
        }))) throw new Error('원본 PPTX 자료를 읽을 수 없어 보존 내보내기를 중단했습니다. 원본을 다시 열거나 “전체 새로 생성”을 선택하세요.');
        var built = buildPresentation({ doc: doc, emuPerPx: ctx.emuPerPx, layoutSize: ctx.layoutSize });
        return built.pptx.write({ outputType: 'blob' }).then(function (blob) {
          return pptxPost.run(blob, built.plan);
        }).then(function (blob) {
          if (!ctx.summary || !ctx.summary.preserved) {
            /* 원본을 쓰지 않는 내보내기도 Content_Types 만은 실제 파트와 맞춰 둔다 */
            return FD.passthrough.tidy(blob).then(function (clean) {
              return { blob: clean, summary: ctx.summary };
            });
          }
          return FD.passthrough.merge(blob, ctx).catch(function (err) {
            throw new Error('원본을 병합하지 못해 보존 내보내기를 중단했습니다. 필요하면 “전체 새로 생성”을 선택하세요. ' + ((err && err.message) || ''));
          });
        });
      });
    },

    /* the raw presentation (used by tests and the Drive backup) */
    buildBlob: function (opts) {
      return this.buildPackage(opts).then(function (res) { return res.blob; });
    },

    summaryLine: function (summary) {
      if (!summary || !summary.total) return '';
      if (!summary.preserved) {
        if (summary.fallback) return '전체 새로 생성 (원본 병합 실패) · ' + summary.total + '장';
        if (summary.reasons && summary.reasons.option) return '전체 새로 생성 (옵션) · ' + summary.total + '장';
        if (summary.reasons && summary.reasons['no-archive']) return '';
        return '전체 새로 생성 · ' + summary.total + '장';
      }
      var line = '원본 보존 ' + summary.preserved + '장 · 새로 생성 ' + summary.rebuilt + '장';
      if (summary.reasons && summary.reasons.missing) line += ' (원본 보관 없는 장 ' + summary.reasons.missing + ') ';
      return line;
    },

    exportPptx: function (opts) {
      var self = this;
      var name = safeName(FD.model.doc.title) + '-' + new Date().toISOString().slice(0, 10) + '.pptx';
      return this.buildPackage(opts).then(function (res) {
        FD.downloadBlob(res.blob, name);
        var line = self.summaryLine(res.summary);
        FD.toast('pptx 내보내기 완료' + (line ? ' · ' + line : '') + ' · ' + name);
        return name;
      });
    },

    /* ───────────── 한 장만 .pptx ─────────────
     * 지정한 슬라이드 하나로만 이루어진 .pptx 를 만든다.
     *   · 그 장에 살아 있는 원본 패스스루가 있으면(미수정) 원본 OOXML 그대로 — SmartArt·차트·
     *     레이아웃·마스터·미디어·애니메이션까지 원본 장과 같은 1장 파일이 나온다.
     *   · 수정됐거나 원본이 없으면 PptxGenJS 로 1장을 새로 그린다.
     * 전체 덱과 같은 prepare → build → merge 경로를 그대로 쓰므로 결과가 어긋나지 않는다. */
    singleSlideBlob: function (index, opts) {
      opts = opts || {};
      var doc = FD.model.doc;
      var at = (typeof index === 'number' && index >= 0) ? index : FD.model.indexOfSlide(FD.state.currentSlideId);
      var slide = doc && doc.slides[at];
      if (!slide) return Promise.reject(new Error('내보낼 슬라이드를 찾을 수 없습니다'));
      if (FD.components && (doc.components || []).length) {
        try { FD.components.syncAll(); } catch (e) { /* 내보내기를 막지는 않는다 */ }
      }
      var only = FD.clone(slide);
      var one = {
        app: 'figdeck', version: doc.version || 2, title: doc.title,
        aspect: doc.aspect, slideW: doc.slideW, slideH: doc.slideH,
        slides: [only]
      };
      var name = safeName(doc.title) + '-slide-' + (at + 1) + '.pptx';
      return this.buildPackage({ doc: one, noPassthrough: !!opts.noPassthrough }).then(function (res) {
        return {
          blob: res.blob, name: name, index: at, slideId: slide.id,
          summary: res.summary,
          preserved: !!(res.summary && res.summary.preserved)
        };
      });
    },

    exportSingleSlidePptx: function (index, opts) {
      return this.singleSlideBlob(index, opts).then(function (out) {
        FD.downloadBlob(out.blob, out.name);
        FD.toast('슬라이드 ' + (out.index + 1) + '만 .pptx로 내보냈어요 · ' +
          (out.preserved ? '원본 그대로' : '웹에서 다시 그림') + ' · ' + out.name);
        return out;
      });
    },

    exportPng: function (which) {
      return FD.raster.exportPng(which);
    },

    exportPdf: function () {
      return FD.raster.exportPdf();
    },

    exportJson: function () {
      if (FD.components && FD.model.doc && (FD.model.doc.components || []).length) {
        try { FD.components.syncAll(); } catch (e) { /* ignore */ }
      }
      var doc = FD.clone(FD.model.doc);
      var blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
      var name = safeName(doc.title) + '.figdeck.json';
      FD.downloadBlob(blob, name);
      FD.toast('JSON 저장 완료 · ' + name);
      return name;
    },

    toJsonBlob: function () {
      return new Blob([JSON.stringify(FD.model.doc, null, 2)], { type: 'application/json' });
    },

    loadJsonText: function (text, opts) {
      var data = JSON.parse(text);
      if (!data || !Array.isArray(data.slides) || !data.slides.length) throw new Error('슬라이드가 없는 파일입니다');
      if (data.app && data.app !== 'figdeck') throw new Error('figdeck 문서가 아닙니다');
      /* 불러오기 직전 상태를 복구 기록에 남긴다 (다음 방문에서도 돌아올 수 있게) */
      if (!(opts && opts.noSnapshot)) {
        FD.model.snapshotBefore('JSON 불러오기 전' + (opts && opts.name ? ' · ' + opts.name : ''), '문서를 교체하기 직전');
      }
      FD.model.clearReadError();
      FD.model.tx(function () {
        FD.model.doc = FD.model.normalize(data);
      });
      FD.state.currentSlideId = FD.model.doc.slides[0].id;
      FD.state.selection = [];
      FD.bus.emit('doc');
      FD.bus.emit('slide');
      /* 다른 문서를 열었으면 지난 .pptx 불러오기 보고서 배너는 내린다 */
      if (FD.report) FD.report.hideBanner();
      return FD.model.doc;
    },

    loadJsonFile: function (file) {
      var self = this;
      return new Promise(function (resolve, reject) {
        var r = new FileReader();
        r.onload = function () {
          try { resolve(self.loadJsonText(String(r.result), { name: file && file.name })); }
          catch (e) { reject(e); }
        };
        r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
        r.readAsText(file);
      });
    }
  };

  FD.pptxPost = pptxPost;
  FD.exporter = exporter;
})(window.FD);
