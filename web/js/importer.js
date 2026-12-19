/* figdeck — import an existing .pptx (OOXML) into the document model
 *
 * Uses a local JSZip (web/vendor/jszip.min.js) + DOMParser, so it works offline
 * inside the PWA. Everything is parsed with localName matching, which makes it
 * tolerant of transitional and strict OOXML namespace prefixes.
 */
(function (FD) {
  'use strict';

  var EMU_PER_PX = 9525;                    /* 1280px = 12192000EMU (16:9 wide) */
  var MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff'
  };
  /* Office preset colours (a:prstClr) — the handful that actually show up */
  var PRESET = {
    black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000', blue: '#0000FF',
    yellow: '#FFFF00', gray: '#808080', grey: '#808080', orange: '#FFA500', purple: '#800080'
  };

  /* ─────────────────────────── import report ───────────────────────────
   * 불러오면서 단순화·근사한 것과 건너뛴 개체를 슬라이드별로 모읍니다.
   * 사용자는 배너 → 보고서에서 무엇이 바뀌었는지 확인하고 그 슬라이드로 바로 갈 수 있습니다. */
  var REPORT_LABEL = { simplified: '단순화', skipped: '건너뜀', approximated: '근사' };

  function newReport(name) {
    return {
      name: name || '', at: new Date().toISOString(),
      slides: [], counts: { simplified: 0, skipped: 0, approximated: 0 }
    };
  }

  function reportEntry(ctx) {
    if (!ctx.repCur) {
      ctx.repCur = { index: ctx.rep.slides.length, slideId: null, slideName: '', items: [] };
      ctx.rep.slides.push(ctx.repCur);
    }
    return ctx.repCur;
  }

  function report(ctx, kind, reason, detail, name, elId) {
    if (!ctx || !ctx.rep) return;
    var entry = reportEntry(ctx);
    entry.items.push({
      kind: kind, label: REPORT_LABEL[kind] || kind,
      reason: reason, detail: detail || '',
      elementName: name || '', elementId: elId || null
    });
    ctx.rep.counts[kind] = (ctx.rep.counts[kind] || 0) + 1;
  }

  function finalizeReport(ctx, doc) {
    var rep = ctx.rep || newReport();
    rep.slides = rep.slides.filter(function (s) { return s.items.length; });
    rep.slides.forEach(function (s) { s.slideName = s.slideName || ('슬라이드 ' + (s.index + 1)); });
    rep.importedSlides = doc ? doc.slides.length : 0;
    rep.slidesWithIssues = rep.slides.length;
    rep.totalItems = rep.counts.simplified + rep.counts.skipped + rep.counts.approximated;
    return rep;
  }

  /* 이 파일에서 그대로 살릴 수 있는 도형 모양 */
  var KNOWN_PRESETS = {
    rect: 1, roundRect: 1, ellipse: 1, circle: 1, donut: 1, blockArc: 1,
    triangle: 1, rtTriangle: 1, diamond: 1, star4: 1, star5: 1, star: 1,
    pentagon: 1, hexagon: 1, rightArrow: 1
  };

  /* ─────────────────────────── XML helpers ─────────────────────────── */

  function parseXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var err = doc && doc.getElementsByTagName('parsererror');
    if (!doc || (err && err.length)) throw new Error('XML을 해석할 수 없습니다');
    return doc;
  }

  function ln(node) { return (node.localName || node.nodeName || '').split(':').pop(); }

  function kids(node, name) {
    var out = [];
    if (!node || !node.childNodes) return out;
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = node.childNodes[i];
      if (c.nodeType === 1 && (!name || ln(c) === name)) out.push(c);
    }
    return out;
  }

  function kid(node, name) { var k = kids(node, name); return k.length ? k[0] : null; }

  function first(node, name) {
    if (!node) return null;
    var all = node.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) if (ln(all[i]) === name) return all[i];
    return null;
  }

  function desc(node, name) {
    var out = [];
    if (!node) return out;
    var all = node.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) if (ln(all[i]) === name) out.push(all[i]);
    return out;
  }

  function at(node, name) {
    if (!node || !node.attributes) return null;
    for (var i = 0; i < node.attributes.length; i++) {
      var a = node.attributes[i];
      var local = a.localName || (a.name || '').split(':').pop();
      if (local === name) return a.value;
    }
    return null;
  }

  /* relationship ids live in the r: namespace — never confuse them with plain id */
  function rid(node) {
    if (!node || !node.attributes) return null;
    for (var i = 0; i < node.attributes.length; i++) {
      var a = node.attributes[i];
      if (a.name === 'r:id' || a.name === 'r:embed' || a.name === 'r:link') return a.value;
    }
    return null;
  }

  function num(v, dflt) {
    var n = parseFloat(v);
    return isFinite(n) ? n : (dflt || 0);
  }

  function lead(v) { return String(v || '').replace(/^#/, '').toUpperCase(); }

  /* ─────────────────────────── colours ─────────────────────────── */

  function alphaOf(clrNode) {
    var a = kid(clrNode, 'alpha');
    if (!a) return 1;
    return FD.clamp(num(at(a, 'val'), 100000) / 100000, 0, 1);
  }

  function themeColor(ctx, name) {
    var key = String(name || '');
    var map = {
      bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
      dk1: 'dk1', lt1: 'lt1', dk2: 'dk2', lt2: 'lt2',
      accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4',
      accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink'
    };
    var slot = (ctx && ctx.colorMap && ctx.colorMap[key]) || map[key] || key;
    var theme = ctx && ctx.theme;
    return (theme && theme[slot]) || '#000000';
  }

  function solidColor(fillNode, ctx) {
    if (!fillNode) return null;
    var c = kid(fillNode, 'srgbClr');
    if (c) return { color: '#' + lead(at(c, 'val') || '000000'), alpha: alphaOf(c) };
    var s = kid(fillNode, 'schemeClr');
    if (s) return { color: themeColor(ctx, at(s, 'val')), alpha: alphaOf(s) };
    var sys = kid(fillNode, 'sysClr');
    if (sys) return { color: '#' + lead(at(sys, 'lastClr') || at(sys, 'val') || '000000'), alpha: alphaOf(sys) };
    var p = kid(fillNode, 'prstClr');
    if (p) return { color: PRESET[at(p, 'val')] || '#000000', alpha: alphaOf(p) };
    return null;
  }

  function colorOf(fillNode, ctx) {            /* just the hex, ignoring transparency */
    var c = solidColor(fillNode, ctx);
    return c ? c.color : null;
  }

  function alphaOfFill(fillNode, ctx) {
    var c = solidColor(fillNode, ctx);
    return c ? c.alpha : 1;
  }

  /* ─────────────────────────── fills & lines ─────────────────────────── */

  function gradientAngle(gradNode) {
    var lin = kid(gradNode, 'lin');
    if (!lin) return 90;
    /* OOXML angle: 1/60000 deg, clockwise, 0 = pointing right.
       CSS angle: clockwise, 0 = pointing up → +90 */
    return FD.round(((num(at(lin, 'ang'), 0) / 60000) + 90 + 360) % 360, 1);
  }

  function parseFill(spPr, ctx) {
    var out = { fill: null, fillType: 'solid', gradient: null, opacity: 1, stops: 0, unsupportedFill: false };
    if (!spPr) return out;
    if (kid(spPr, 'pattFill') || kid(spPr, 'blipFill')) out.unsupportedFill = true;
    var solid = kid(spPr, 'solidFill');
    if (solid) {
      var c = solidColor(solid, ctx);
      if (c) { out.fill = c.color; out.opacity = c.alpha; }
      return out;
    }
    var grad = kid(spPr, 'gradFill');
    if (grad) {
      var stops = kids(kid(grad, 'gsLst'), 'gs').map(function (gs) {
        return { pos: num(at(gs, 'pos'), 0), color: colorOf(gs, ctx) };
      }).filter(function (s) { return !!s.color; });
      if (stops.length) {
        stops.sort(function (a, b) { return a.pos - b.pos; });
        out.stops = stops.length;
        out.fillType = 'gradient';
        out.fill = null;
        out.gradient = {
          from: stops[0].color,
          to: stops[stops.length - 1].color,
          angle: gradientAngle(grad)
        };
        out.opacity = alphaOfFill(kid(grad, 'gsLst'), ctx);
      }
      return out;
    }
    return out;                                /* noFill / blipFill / pattFill */
  }

  function parseLine(spPr, ctx) {
    var out = { stroke: null, strokeWidth: 0, arrow: false };
    if (!spPr) return out;
    var node = kid(spPr, 'ln');
    if (!node) return out;
    if (kid(node, 'noFill')) return out;
    var color = null;
    var solid = kid(node, 'solidFill');
    if (solid) color = solidColor(solid, ctx);
    if (!color) {
      var grad = kid(node, 'gradFill');
      if (grad) {
        var gs = kids(kid(grad, 'gsLst'), 'gs');
        if (gs.length) color = solidColor(gs[0], ctx);
      }
    }
    if (!color || color.alpha <= 0.01) return out;
    out.stroke = color.color;
    out.strokeWidth = Math.max(1, FD.round(num(at(node, 'w'), 12700) / EMU_PER_PX, 1));
    var tail = kid(node, 'tailEnd');
    if (tail && at(tail, 'type') && at(tail, 'type') !== 'none') out.arrow = true;
    return out;
  }

  /* ─────────────────────────── geometry ─────────────────────────── */

  function xfrmOf(node) {
    var x = first(node, 'xfrm');
    if (!x) return null;
    var off = kid(x, 'off'), ext = kid(x, 'ext');
    if (!off || !ext) return null;
    return {
      x: num(at(off, 'x')), y: num(at(off, 'y')),
      cx: num(at(ext, 'cx')), cy: num(at(ext, 'cy')),
      rot: FD.round(num(at(x, 'rot'), 0) / 60000, 2),
      flipH: at(x, 'flipH') === '1', flipV: at(x, 'flipV') === '1'
    };
  }

  /* group/slide coordinate transform: child EMU → absolute EMU */
  function applyTx(tx, x, y) {
    return { x: tx.dx + x * tx.sx, y: tx.dy + y * tx.sy };
  }

  /* EMU → document px, honouring custom slide sizes */
  function px(emu, ctx) {
    return FD.round(emu * (ctx && ctx.pxPerEmu ? ctx.pxPerEmu : (1 / EMU_PER_PX)), 1);
  }

  function childTx(tx, grpXfrm, off, ext) {
    var abs = applyTx(tx, grpXfrm.x, grpXfrm.y);
    var sx = grpXfrm.cx && ext.cx ? (grpXfrm.cx / ext.cx) * tx.sx : tx.sx;
    var sy = grpXfrm.cy && ext.cy ? (grpXfrm.cy / ext.cy) * tx.sy : tx.sy;
    return {
      dx: abs.x - off.x * sx,
      dy: abs.y - off.y * sy,
      sx: sx, sy: sy
    };
  }

  function roundRectRadius(geom, w, h) {
    var av = kid(geom, 'avLst');
    var gd = av && kid(av, 'gd');
    var adj = gd ? num((at(gd, 'fmla') || '').replace(/[^0-9.-]/g, ''), 16667) : 16667;
    return Math.round(Math.min(w, h) * Math.min(50000, Math.max(0, adj)) / 100000);
  }

  var SHAPE_MAP = {
    triangle: 'triangle', rtTriangle: 'triangle',
    diamond: 'diamond', star5: 'star', star4: 'star', star: 'star',
    pentagon: 'pentagon', hexagon: 'hexagon', rightArrow: 'rightArrow'
  };

  function isLinePreset(prst) {
    return prst === 'line' || prst === 'straightConnector1' || prst === 'bentConnector3' ||
      prst === 'straightConnector2' || prst === 'curvedConnector3';
  }

  /* ─────────────────────────── text ─────────────────────────── */

  function fontLayer(node, ctx, text, result) {
    if (!node) return;
    var resultColor = colorOf(kid(node, 'solidFill'), ctx);
    if (resultColor) result.color = resultColor;
    var sz = num(at(node, 'sz'));
    if (sz > 0) result.fontSize = FD.round(sz / 100 * 4 / 3, 2);
    if (at(node,'b') != null) result.fontWeight = /^(1|true)$/.test(at(node,'b')) ? 700 : 400;
    if (at(node,'i') != null) result.italic = /^(1|true)$/.test(at(node,'i'));
    if (at(node,'spc') != null) result.letterSpacing = FD.round(num(at(node,'spc')) / 100 * 4 / 3, 2);
    var east = /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af]/.test(text);
    var family = east ? at(kid(node,'ea'),'typeface') : null;
    family = family && family[0] !== '+' ? family : faceOf(node, ctx);
    if (family && family[0] !== '+') result.fontFamily = family;
  }

  function paragraphRuns(p, txBody, ctx) {
    var pp = kid(p, 'pPr'), lst = kid(txBody,'lstStyle'), lvl = Math.min(8,Math.max(0,num(at(pp,'lvl'),0)));
    var level = kid(lst,'lvl' + (lvl + 1) + 'pPr');
    var defaults = [kid(kid(lst,'defPPr'),'defRPr'),kid(level,'defRPr'),kid(pp,'defRPr')];
    var spans = [];
    kids(p).forEach(function (r) {
      if (ln(r) === 'br') { spans.push({text:'\n', style:{}}); return; }
      if (ln(r) !== 'r' && ln(r) !== 'fld') return;
      var t = kid(r,'t'), value = t && t.textContent;
      if (!value) return;
      var s = {};
      defaults.concat(kid(r,'rPr')).forEach(function (node) { fontLayer(node,ctx,value,s); });
      var previous=spans[spans.length-1];
      if (previous && JSON.stringify(previous.style)===JSON.stringify(s)) previous.text+=value;
      else spans.push({text:value, style:s});
    });
    return {spans:spans, align:at(pp,'algn') || at(level,'algn') || at(kid(lst,'defPPr'),'algn')};
  }

  function paragraphStyle(p, ctx) {
    var pPr = kid(p, 'pPr');
    var r = kid(p, 'r');
    var rPr = r ? kid(r, 'rPr') : null;
    if (!rPr && pPr) rPr = kid(pPr, 'defRPr');
    var sz = num(at(rPr, 'sz'), 0);
    var fontSize = sz > 0 ? Math.max(1, Math.round(sz / 100 * 4 / 3)) : 0;   /* 1/100pt → px */
    var color = null;
    if (rPr) {
      var sf = kid(rPr, 'solidFill');
      if (sf) color = colorOf(sf, ctx);
    }
    var pPrAlign = pPr ? at(pPr, 'algn') : null;
    var align = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[pPrAlign] || null;

    var bullet = false;
    if (pPr && (kid(pPr, 'buChar') || kid(pPr, 'buAutoNum') || kid(pPr, 'buBlip'))) bullet = true;

    var lnSpc = pPr && kid(pPr, 'lnSpc');
    var linePct = null, linePts = null;
    if (lnSpc) {
      var pct = kid(lnSpc, 'spcPct'), pts = kid(lnSpc, 'spcPts');
      if (pct) linePct = num(at(pct, 'val'), 100000) / 100000;
      if (pts) linePts = num(at(pts, 'val'), 0) / 100;               /* points */
    }
    return {
      fontSize: fontSize,
      color: color,
      bold: at(rPr, 'b') === '1' || at(rPr, 'b') === 'true',
      align: align,
      bullet: bullet,
      linePct: linePct,
      linePts: linePts,
      letterSpacing: at(rPr, 'spc') != null ? FD.round(num(at(rPr, 'spc')) / 100 * 4 / 3, 2) : null,
      fontFamily: (function () { return faceOf(rPr, ctx); })(),
      themeFont: (function () {
        var latin = rPr && kid(rPr, 'latin');
        var face = latin ? at(latin, 'typeface') : null;
        return !!face && /^\+m[jn]-/.test(face) && !faceOf(rPr, ctx);
      })()
    };
  }

  /* +mn-lt / +mj-lt → 테마에 실제로 적힌 글꼴 이름 (있으면) */
  function faceOf(rPr, ctx) {
    var latin = rPr && kid(rPr, 'latin');
    var face = latin ? at(latin, 'typeface') : null;
    if (!face) return null;
    var fonts = (ctx && ctx.themeFonts) || {};
    if (face === '+mn-lt') return fonts.minor || null;
    if (face === '+mj-lt') return fonts.major || null;
    return face;
  }

  /* 한 문단 안에서 글자 서식이 섞여 있는지 — 우리는 첫 서식으로 그립니다 */
  function mixedRuns(p, ctx) {
    var runs = kids(p, 'r');
    if (runs.length < 2) return false;
    var sig = runs.map(function (r) {
      var rp = kid(r, 'rPr');
      var sf = rp && kid(rp, 'solidFill');
      return [at(rp, 'sz'), at(rp, 'b'), at(rp, 'i'), sf ? colorOf(sf, ctx) : ''].join('|');
    });
    return sig.some(function (s) { return s !== sig[0]; });
  }

  function paragraphText(p) {
    var text = '';
    var nodes = kids(p);
    nodes.forEach(function (n) {
      var name = ln(n);
      if (name === 'r' || name === 'fld') {
        var t = kid(n, 't');
        if (t && t.textContent != null) text += t.textContent;
      } else if (name === 'br') {
        text += '\n';
      }
    });
    return text;
  }

  function parseTextBody(txBody, ctx) {
    var paras = kids(txBody, 'p');
    var bodyPr = kid(txBody, 'bodyPr');
    var anchor = bodyPr ? at(bodyPr, 'anchor') : null;
    var styles = [], rich = [];
    var lines = [];
    var bullets = 0;
    var mixed = false;
    paras.forEach(function (p) {
      var st = paragraphStyle(p, ctx);
      var details = paragraphRuns(p, txBody, ctx);
      rich.push(details.spans);
      var leadRun = details.spans.find(function (x) {return x.text.trim();});
      if (leadRun) {
        var base = leadRun.style;
        ['fontFamily','color','fontSize','letterSpacing'].forEach(function (k) {if (base[k] != null) st[k] = base[k];});
        if (base.fontWeight != null) st.bold = base.fontWeight >= 600;
      }
      st.align = st.align || ({l:'left',r:'right',ctr:'center',just:'justify',dist:'justify'})[details.align];
      lines.push(paragraphText(p));
      styles.push(st);
      if (st.bullet) bullets++;
      if (!mixed && mixedRuns(p, ctx)) mixed = true;
    });
    /* the run that actually carries text decides the box style */
    var style = null;
    for (var i = 0; i < styles.length; i++) {
      if (String(lines[i]).trim() && styles[i].fontSize) { style = styles[i]; break; }
    }
    if (!style) style = styles.filter(function (s) { return s.fontSize; })[0] || styles[0] || paragraphStyle(paras[0], ctx);

    /* drop trailing empty paragraphs PowerPoint loves to leave behind */
    while (lines.length > 1 && !String(lines[lines.length - 1]).trim()) lines.pop();
    rich.length = lines.length;
    var spans = [];
    rich.forEach(function (rows,i) {if(i) spans.push({text:'\n',style:{}}); rows.forEach(function (r){spans.push(r);});});
    var text = lines.join('\n');

    var fontSize = style.fontSize || 24;
    var lineHeight = 1.25;
    if (style.linePts) lineHeight = FD.round((style.linePts * 4 / 3) / fontSize, 3);
    else if (style.linePct) lineHeight = FD.round(style.linePct, 3);

    return {
      text: text,
      fontSize: fontSize,
      color: style.color || null,
      bold: style.bold,
      align: style.align || null,
      valign: anchor === 'ctr' ? 'middle' : (anchor === 'b' ? 'bottom' : 'top'),
      lineHeight: lineHeight,
      letterSpacing: style.letterSpacing || 0,
      bullet: bullets > 0,
      fontFamily: style.fontFamily || null,
      spans: spans, mixedRuns: mixed,
      themeFont: !!style.themeFont
    };
  }

  /* ─────────────────────────── relationships ─────────────────────────── */

  function relsPathFor(path) {
    var i = path.lastIndexOf('/');
    var dir = i >= 0 ? path.slice(0, i) : '';
    var base = i >= 0 ? path.slice(i + 1) : path;
    return (dir ? dir + '/' : '') + '_rels/' + base + '.rels';
  }

  function resolveTarget(basePath, target) {
    if (!target) return null;
    if (/^https?:/i.test(target) || /^data:/i.test(target)) return target;
    var dir = basePath.indexOf('/') >= 0 ? basePath.slice(0, basePath.lastIndexOf('/')) : '';
    var t = String(target).replace(/\\/g, '/');
    var fromRoot = t.charAt(0) === '/';       /* "/ppt/charts/chart1.xml" is package-root relative */
    var parts = fromRoot ? [] : (dir ? dir.split('/') : []).filter(function (s) { return s !== ''; });
    t.split('/').forEach(function (seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    });
    return parts.join('/');
  }

  function readRels(zip, path, ctx) {
    var cache = ctx.relsCache;
    var rp = relsPathFor(path);
    if (cache[rp]) return cache[rp];
    var map = {};
    var file = zip.file(rp);
    if (file) {
      /* synchronous zip.text is not available — rels are pre-loaded */
      var text = ctx.raw[rp];
      if (text) {
        var root = parseXml(text);
        var rels = desc(root, 'Relationship');
        rels.forEach(function (r) {
          var id = at(r, 'Id');
          if (!id) return;
          map[id] = {
            target: at(r, 'Target'),
            type: at(r, 'Type') || '',
            external: at(r, 'TargetMode') === 'External'
          };
        });
      }
    }
    cache[rp] = map;
    return map;
  }

  function relTarget(rels, id) {
    var r = rels && rels[id];
    return r ? r.target : null;
  }

  function relOfType(rels, suffix) {
    var out = [];
    Object.keys(rels || {}).forEach(function (id) {
      if (String(rels[id].type).slice(-suffix.length) === suffix) out.push(rels[id]);
    });
    return out;
  }

  /* ─────────────────────────── media ─────────────────────────── */

  function b64FromBytes(bytes) {
    var chunk = 0x8000, out = '';
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(out);
  }

  function loadMedia(zip, ctx) {
    var jobs = [];
    var media = {};
    Object.keys(zip.files).forEach(function (path) {
      var f = zip.files[path];
      if (f.dir) return;
      if (path.indexOf('ppt/media/') !== 0 || (ctx.onlyMedia && !ctx.onlyMedia[path])) return;
      var ext = (path.split('.').pop() || '').toLowerCase();
      var mime = MIME[ext];
      if (!mime) return;
      jobs.push(f.async('uint8array').then(function (bytes) {
        if (bytes.length > XynxPptxEnvelope.IMAGE_LIMIT) return; /* keep the deck responsive */
        media[path] = 'data:' + mime + ';base64,' + b64FromBytes(bytes);
      }, function () { /* unreadable media is skipped */ }));
    });
    return Promise.all(jobs).then(function () { return media; });
  }

  function picSrc(blipNode, rels, slidePath, ctx) {
    var id = rid(blipNode);
    if (!id) return null;
    var rel = rels[id];
    if (!rel) return null;
    if (rel.external) return rel.target;
    var path = resolveTarget(slidePath, rel.target);
    return ctx.media[path] || null;
  }

  /* ─────────────────────────── slide parts ─────────────────────────── */

  function buildElement(type, patch) {
    return FD.newElement(type, patch || {});
  }

  function shapeName(sp, fallback) {
    var cNvPr = first(sp, 'cNvPr');
    var name = cNvPr ? at(cNvPr, 'name') : null;
    var trimmed = name ? name.trim() : '';
    var auto = /^[A-Za-z][A-Za-z0-9 .\-]*\s\d+$/.test(trimmed);   /* "Rectangle 3", "Isosceles Triangle 5" */
    if (trimmed && !auto && !/^fd-/i.test(trimmed) &&
        !/^(TextBox|Rectangle|Oval|Rounded Rectangle|AutoShape|Freeform|Chart|Table|Picture|Group|Placeholder|Slide Placeholder)/i.test(trimmed)) {
      return trimmed;
    }
    return fallback;
  }

  function placeholderOf(node) {
    var nvNames = ['nvSpPr', 'nvPicPr', 'nvGraphicFramePr', 'nvCxnSpPr'];
    for (var i = 0; i < nvNames.length; i++) {
      var nv = kid(node, nvNames[i]);
      if (!nv) continue;
      var nvPr = kid(nv, 'nvPr');
      var ph = nvPr && kid(nvPr, 'ph');
      if (ph) return { type: at(ph, 'type') || 'body', idx: at(ph, 'idx') };
    }
    return null;
  }

  /* placeholder without its own xfrm inherits geometry from the layout (then master) */
  function placeholderXfrm(ctx, slidePath, ph) {
    if (!ph) return null;
    var slideRels = readRels(ctx.zip, slidePath, ctx);
    var chain = [];
    var layout = relOfType(slideRels, '/slideLayout')[0];
    if (layout && !layout.external) chain.push(resolveTarget(slidePath, layout.target));
    var seen = {};
    for (var c = 0; c < chain.length; c++) {
      var path = chain[c];
      if (!path || seen[path]) continue;
      seen[path] = true;
      var text = ctx.raw[path] || (ctx.zip.file(path) && null);
      if (!text) continue;
      var root;
      try { root = parseXml(text); } catch (e) { continue; }
      var sps = desc(root, 'sp');
      for (var i = 0; i < sps.length; i++) {
        var p = placeholderOf(sps[i]);
        if (!p) continue;
        var idxMatch = ph.idx != null && p.idx != null && String(ph.idx) === String(p.idx);
        if (!idxMatch && p.type !== ph.type) continue;
        var xf = xfrmOf(sps[i]);
        if (xf) return xf;
      }
      /* go one level up: layout → master */
      var rp = readRels(ctx.zip, path, ctx);
      var master = relOfType(rp, '/slideMaster')[0];
      if (master && !master.external) {
        var mp = resolveTarget(path, master.target);
        if (mp && !seen[mp]) {
          var mtext = ctx.raw[mp];
          if (mtext) {
            try {
              var mroot = parseXml(mtext);
              var msp = desc(mroot, 'sp');
              for (var j = 0; j < msp.length; j++) {
                var mp2 = placeholderOf(msp[j]);
                if (!mp2) continue;
                if (ph.idx != null && mp2.idx != null && String(ph.idx) !== String(mp2.idx)) continue;
                var mxf = xfrmOf(msp[j]);
                if (mxf) return mxf;
              }
            } catch (e2) { /* ignore */ }
          }
        }
      }
    }
    return null;
  }

  function textDefaults(el, style) {
    if (style.fontFamily) el.fontFamily = style.fontFamily;
    if (style.color) el.color = style.color;
    if (style.fontSize) el.fontSize = style.fontSize;
    if (style.bold) el.fontWeight = 700;
    if (style.align) el.align = style.align;
    if (style.valign) el.valign = style.valign;
    if (style.lineHeight) el.lineHeight = style.lineHeight;
    if (style.letterSpacing) el.letterSpacing = style.letterSpacing;
    el.bullet = !!style.bullet;
    return el;
  }

  function parseShape(sp, tx, ctx, slidePath, out) {
    var spPr = kid(sp, 'spPr');
    var xf = xfrmOf(spPr);
    var ph = placeholderOf(sp);
    if (!xf && ph) xf = placeholderXfrm(ctx, slidePath, ph);
    if (!xf) {
      report(ctx, 'skipped', '도형의 위치(xfrm)를 찾지 못해 건너뛰었습니다',
        ph ? ('자리표시자 ' + (ph.type || '') + (ph.idx != null ? ' idx=' + ph.idx : '')) : 'xfrm 없음',
        shapeName(sp, ''));
      return;
    }
    var geom = spPr && kid(spPr, 'prstGeom');
    var prst = geom ? at(geom, 'prst') : null;
    var custGeom = spPr && kid(spPr, 'custGeom');

    var abs = applyTx(tx, xf.x, xf.y);
    var w = xf.cx * tx.sx, h = xf.cy * tx.sy;
    var x = abs.x, y = abs.y;

    var fill = parseFill(spPr, ctx);
    var line = parseLine(spPr, ctx);
    var txBody = kid(sp, 'txBody');
    var style = txBody ? parseTextBody(txBody, ctx) : null;
    var hasText = !!(style && String(style.text).trim());

    var wPx = Math.max(1, px(w, ctx));
    var hPx = Math.max(1, px(h, ctx));
    var xPx = px(x, ctx);
    var yPx = px(y, ctx);

    var type, shape = 'rect', radius = 0;
    if (isLinePreset(prst) && !hasText && !fill.fill) {
      type = 'line';
    } else if (prst === 'ellipse' || prst === 'circle' || prst === 'donut' || prst === 'blockArc') {
      type = 'ellipse';
    } else if (prst === 'roundRect') {
      type = hasText && !fill.fill && !line.stroke ? 'text' : 'rect';
      radius = roundRectRadius(geom, wPx, hPx);
    } else if (SHAPE_MAP[prst]) {
      type = 'rect';
      shape = SHAPE_MAP[prst];
    } else if (hasText && !fill.fill && fill.fillType !== 'gradient' && !line.stroke && !custGeom) {
      type = 'text';
    } else {
      type = 'rect';                                            /* rect, arrows, chevrons… */
    }

    var name = shapeName(sp, '');
    var el = buildElement(type, {
      name: undefined,
      x: xPx, y: yPx, w: wPx, h: hPx,
      rotation: xf.rot || 0,
      flipX: !!xf.flipH, flipY: !!xf.flipV
    });
    if (type === 'rect') {
      el.shape = shape;
      if (shape === 'rightArrow') {
        var adjustments = {};
        kids(kid(geom,'avLst'),'gd').forEach(function(g){
          var key=at(g,'name'), value=/^val (-?\d+)$/.exec(at(g,'fmla') || '');
          if (['adj1','adj2'].includes(key) && value) adjustments[key]=Number(value[1]);
        });
        if (Object.keys(adjustments).length) el.arrowAdjust=adjustments;
      }
      el.radius = radius;
      el.fill = fill.fill;
      el.fillType = fill.fillType;
      if (fill.gradient) el.gradient = fill.gradient;
      el.opacity = fill.opacity == null ? 1 : fill.opacity;
      el.stroke = line.stroke;
      el.strokeWidth = line.strokeWidth;
    } else if (type === 'ellipse') {
      el.fill = fill.fill;
      el.fillType = fill.fillType;
      if (fill.gradient) el.gradient = fill.gradient;
      el.opacity = fill.opacity == null ? 1 : fill.opacity;
      el.stroke = line.stroke;
      el.strokeWidth = line.strokeWidth;
    } else if (type === 'line') {
      el.stroke = line.stroke || '#101828';
      el.strokeWidth = line.strokeWidth || 2;
      el.arrow = !!line.arrow;
      el.h = Math.max(1, hPx);
    } else if (type === 'text') {
      el.fill = null;
      el.stroke = line.stroke;
      el.strokeWidth = line.strokeWidth;
    }
    if (style && hasText) {
      el.text = style.text;
      textDefaults(el, style);
      if (!el.bullet && style.spans && style.spans.length) {
        var baseFields = ['color','fontFamily','fontSize','fontWeight','letterSpacing','italic'];
        var base = {};
        baseFields.forEach(function(k) {base[k] = el[k] == null ? null : el[k];});
        var runs = style.spans.map(function (r) {
          var s = {};
          baseFields.forEach(function(k) {
            var v = r.style[k];
            if (v != null && v !== base[k]) s[k] = v;
          });
          return {text:r.text, style:s};
        });
        if (runs.some(function (r) {return Object.keys(r.style).length;})) el.pptxRich = {base:base, runs:runs};
      }
    }
    el.name = name || FD.defaultName(el);
    out.push(el);

    /* 무엇이 원본과 달라졌는지 — 슬라이드별 보고서에 남긴다 */
    var issues = [];
    if (custGeom) issues.push(['simplified', '자유형(custom geometry) 도형을 사각형으로 단순화했습니다', 'custGeom']);
    else if (prst && !KNOWN_PRESETS[prst] && !isLinePreset(prst)) {
      issues.push(['simplified', '도형 모양을 사각형으로 단순화했습니다', 'prst=' + prst]);
    }
    if (fill.unsupportedFill) issues.push(['approximated', '그림·패턴 채우기를 단색(또는 없음)으로 근사했습니다', 'pattFill/blipFill']);
    if (fill.stops > 2) issues.push(['approximated', '그라데이션을 2색으로 근사했습니다', fill.stops + '색 → 2색']);
    if (style && hasText && style.mixedRuns && !el.pptxRich && el.bullet) {
      issues.push(['approximated', '한 문단 안의 서로 다른 글자 서식을 첫 서식으로 근사했습니다', '혼합 런']);
    }
    if (style && hasText && style.themeFont) {
      issues.push(['approximated', '테마 글꼴을 기본 글꼴로 근사했습니다', '+mn-lt / +mj-lt']);
    }
    issues.forEach(function (it) { report(ctx, it[0], it[1], it[2], el.name, el.id); });
  }

  // A single closed DrawingML contour with numeric coordinates, not general
  // geometry guides/formulas. Never insert OOXML as SVG/HTML markup.
  function numericMask(custom) {
    var paths = kids(kid(custom,'pathLst'),'path'), path = paths[0];
    if (paths.length !== 1 || at(path,'fill') === 'none') return null;
    var w=Number(at(path,'w')), h=Number(at(path,'h')), cmds=kids(path), result=[];
    if (!(w>0 && h>0) || !Number.isSafeInteger(w) || !Number.isSafeInteger(h) ||
        !cmds.length || cmds.length>256 || ln(cmds[0])!=='moveTo' || ln(cmds[cmds.length-1])!=='close') return null;
    var types={moveTo:['M',1],lnTo:['L',1],cubicBezTo:['C',3],quadBezTo:['Q',2],close:['Z',0]};
    for (var j=0;j<cmds.length;j++) {
      var type=types[ln(cmds[j])], pts=kids(cmds[j]);
      if (!type || pts.length!==type[1]) return null;
      var op=[type[0]];
      for (var pt of pts) {
        var x=at(pt,'x'),y=at(pt,'y');
        if (ln(pt)!=='pt' || !/^-?\d+$/.test(x) || !/^-?\d+$/.test(y)) return null;
        var nx=Number(x)/w,ny=Number(y)/h;
        if (!Number.isFinite(nx) || !Number.isFinite(ny) || Math.abs(nx)>8 || Math.abs(ny)>8) return null;
        op.push(nx,ny);
      }
      result.push(op);
    }
    return result;
  }

  function parsePic(pic, tx, ctx, slidePath, out) {
    var media = first(pic, 'videoFile') || first(pic, 'audioFile') || first(pic, 'audioCd') || first(pic, 'wavAudioFile');
    if (media) {
      report(ctx, 'skipped', '동영상·오디오는 가져오지 않습니다', ln(media), shapeName(pic, '') || '미디어');
      return;
    }
    var spPr = kid(pic, 'spPr');
    var xf = xfrmOf(spPr);
    if (!xf) {
      report(ctx, 'skipped', '그림의 위치(xfrm)를 찾지 못해 건너뛰었습니다', 'xfrm 없음', shapeName(pic, ''));
      return;
    }
    var blip = first(pic, 'blip');
    var src = blip ? picSrc(blip, readRels(ctx.zip, slidePath, ctx), slidePath, ctx) : null;
    if (!src) {
      report(ctx, 'skipped', '그림 파일을 읽지 못해 건너뛰었습니다 (연결된 외부 이미지이거나 14MB 초과)',
        blip ? (rid(blip) || 'blip') : 'blip 없음', shapeName(pic, ''));
      return;
    }
    var abs = applyTx(tx, xf.x, xf.y);
    var el = buildElement('image', {
      name: undefined,
      x: px(abs.x, ctx),
      y: px(abs.y, ctx),
      w: Math.max(1, px(xf.cx * tx.sx, ctx)),
      h: Math.max(1, px(xf.cy * tx.sy, ctx)),
      rotation: xf.rot || 0,
      src: src
    });
    var rect = kid(kid(pic, 'blipFill'), 'srcRect'), crop = {};
    ['l','t','r','b'].forEach(function(k) {crop[k] = num(at(rect,k));});
    if (Object.keys(crop).some(function(k) {return crop[k];}) &&
        crop.l + crop.r < 100000 && crop.t + crop.b < 100000) el.pptxCrop = crop;
    var mask = kid(spPr,'prstGeom');
    if (at(mask,'prst') === 'ellipse') el.pptxEllipse = true;
    else if (kid(spPr,'custGeom') && !(el.pptxMask = numericMask(kid(spPr,'custGeom')))) report(ctx,'approximated','그림의 자유형 마스크는 사각형으로 표시합니다',
      '원본 보존 PPTX에는 원래 마스크가 남습니다',shapeName(pic,''));
    el.flipX = !!xf.flipH; el.flipY = !!xf.flipV;
    el.name = shapeName(pic, '') || '이미지';
    out.push(el);
  }

  function parseTableFrame(frame, tx, ctx, slidePath, out) {
    var tbl = first(frame, 'tbl');
    if (!tbl) return;
    var xf = xfrmOf(frame);
    if (!xf) return;
    var abs = applyTx(tx, xf.x, xf.y);
    var grid = kid(tbl, 'tblGrid');
    var trs = kids(tbl, 'tr');
    var rows = trs.length;
    var cols = Math.max.apply(null, [0].concat(trs.map(function (tr) { return kids(tr, 'tc').length; })));
    if (!rows || !cols) return;

    var cells = [];
    var firstFill = null, firstBold = false, firstSize = 0, merged = false;
    trs.forEach(function (tr, r) {
      var row = [];
      var tcs = kids(tr, 'tc');
      for (var c = 0; c < cols; c++) {
        var tc = tcs[c];
        var cell = { text: '', fill: null, color: null, bold: null, align: null };
        if (tc) {
          var body = kid(tc, 'txBody');
          if (body) {
            var st = parseTextBody(body, ctx);
            cell.text = st.text;
            if (st.color) cell.color = st.color;
            if (st.bold != null) cell.bold = !!st.bold;
            if (st.align) cell.align = st.align;
            if (!firstSize && st.fontSize) firstSize = st.fontSize;
            if (!cell.bold && r === 0 && st.bold) firstBold = true;
          }
          var tcPr = kid(tc, 'tcPr');
          if (tcPr) {
            var sf = kid(tcPr, 'solidFill');
            if (sf) {
              cell.fill = colorOf(sf, ctx);
              if (r === 0 && !firstFill) firstFill = cell.fill;
            }
          }
          /* 병합 셀: a:tc 의 gridSpan/rowSpan/hMerge/vMerge 속성 (또는 tcPr 안) */
          if (at(tc, 'gridSpan') || at(tc, 'rowSpan') || at(tc, 'hMerge') || at(tc, 'vMerge') ||
              first(tcPr || tc, 'gridSpan') || first(tcPr || tc, 'rowSpan') ||
              first(tcPr || tc, 'hMerge') || first(tcPr || tc, 'vMerge')) {
            merged = true;
          }
        }
        row.push(cell);
      }
      cells.push(row);
    });

    var el = buildElement('table', {
      x: px(abs.x, ctx),
      y: px(abs.y, ctx),
      w: Math.max(20, px(xf.cx * tx.sx, ctx)),
      h: Math.max(20, px(xf.cy * tx.sy, ctx)),
      rotation: xf.rot || 0,
      rows: rows, cols: cols, cells: cells,
      fontSize: firstSize || 18,
      headerRow: !!(firstFill || firstBold),
      headerFill: firstFill || '#F1F3F9',
      headerColor: cells[0] && cells[0][0] && cells[0][0].color ? cells[0][0].color : '#101828',
      valign: 'middle'
    });
    el.name = shapeName(frame, '') || ('표 ' + rows + '×' + cols);
    out.push(el);
    if (merged) {
      report(ctx, 'approximated', '병합된 셀을 같은 크기의 일반 셀로 근사했습니다', 'gridSpan/rowSpan', el.name, el.id);
    }
    return el;
  }

  function chartSeries(chartRoot) {
    var kinds = { barChart: 'bar', bar3DChart: 'bar', lineChart: 'line', line3DChart: 'line', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'pie', areaChart: 'line', radarChart: 'line', scatterChart: 'line' };
    var found = null;
    Object.keys(kinds).forEach(function (k) {
      if (!found && first(chartRoot, k)) found = { node: first(chartRoot, k), kind: kinds[k] };
    });
    if (!found) return null;
    var sers = kids(found.node, 'ser');
    if (!sers.length) return null;
    var ser = sers[0];
    var nameNode = kid(ser, 'tx');
    var seriesName = '';
    if (nameNode) {
      var v = first(nameNode, 'v');
      if (v && v.textContent) seriesName = v.textContent;
    }
    function pts(container) {
      var out = [];
      if (!container) return out;
      var cache = first(container, 'strCache') || first(container, 'numCache');
      if (!cache) return out;
      var list = kids(cache, 'pt');
      list.forEach(function (pt) {
        var v = kid(pt, 'v');
        out.push(v && v.textContent != null ? v.textContent : '');
      });
      return out;
    }
    var labels = pts(kid(ser, 'cat'));
    var values = pts(kid(ser, 'val')).map(function (v) { return parseFloat(v) || 0; });
    var title = '';
    var titleNode = kid(found.node, 'title') || kid(first(chartRoot, 'chart') || chartRoot, 'title');
    if (titleNode) {
      title = desc(titleNode, 't').map(function (t) { return t.textContent || ''; }).join('');
    }
    return {
      kind: found.kind, labels: labels, values: values, seriesName: seriesName, title: title,
      seriesCount: sers.length
    };
  }

  function parseChartFrame(frame, tx, ctx, slidePath, out) {
    var xf = xfrmOf(frame);
    if (!xf) return;
    var ref = first(frame, 'chart');
    var relId = ref ? rid(ref) : null;
    if (!relId) return;
    var rels = readRels(ctx.zip, slidePath, ctx);
    var rel = rels[relId];
    if (!rel || rel.external) return;
    var path = resolveTarget(slidePath, rel.target);
    var text = ctx.raw[path];
    if (!text) return;
    var root;
    try { root = parseXml(text); } catch (e) { return; }
    var series = chartSeries(root);
    if (!series || !series.values.length) {
      report(ctx, 'skipped', '차트 종류·데이터를 읽지 못해 건너뛰었습니다',
        series ? '값 캐시 없음' : '지원하지 않는 차트 종류', shapeName(frame, '') || '차트');
      return;
    }
    var abs = applyTx(tx, xf.x, xf.y);
    var el = buildElement('chart', {
      x: px(abs.x, ctx),
      y: px(abs.y, ctx),
      w: Math.max(40, px(xf.cx * tx.sx, ctx)),
      h: Math.max(40, px(xf.cy * tx.sy, ctx)),
      rotation: xf.rot || 0,
      chartType: series.kind,
      labels: series.labels.length ? series.labels : series.values.map(function (_, i) { return String(i + 1); }),
      values: series.values,
      seriesName: series.seriesName || '시리즈 1',
      chartTitle: series.title || ''
    });
    el.name = shapeName(frame, '') || FD.defaultName(el);
    out.push(el);
    if (series.seriesCount > 1) {
      report(ctx, 'approximated', '여러 시리즈 중 첫 시리즈만 가져왔습니다', series.seriesCount + '개 시리즈 → 1개', el.name, el.id);
    }
  }

  function parseGroup(grp, tx, ctx, slidePath, out) {
    var grpSpPr = kid(grp, 'grpSpPr');
    var xf = xfrmOf(grpSpPr);
    if (!xf) return;
    var abs = applyTx(tx, xf.x, xf.y);
    var xPx = px(abs.x, ctx);
    var yPx = px(abs.y, ctx);
    var wPx = Math.max(1, px(xf.cx * tx.sx, ctx));
    var hPx = Math.max(1, px(xf.cy * tx.sy, ctx));

    var chOff = first(grpSpPr, 'chOff');
    var chExt = first(grpSpPr, 'chExt');
    var off = { x: num(at(chOff, 'x')), y: num(at(chOff, 'y')) };
    var ext = { cx: num(at(chExt, 'cx'), xf.cx), cy: num(at(chExt, 'cy'), xf.cy) };
    var inner = childTx(tx, xf, off, ext);

    var children = [];
    kids(grp).forEach(function (node) {
      walkNode(node, inner, ctx, slidePath, children);
    });
    /* children carry absolute px coords → make them local to the group box */
    children.forEach(function (c) {
      c.x = FD.round(c.x - xPx, 1);
      c.y = FD.round(c.y - yPx, 1);
    });

    var el = buildElement('group', {
      x: xPx, y: yPx, w: wPx, h: hPx,
      rotation: xf.rot || 0,
      children: children,
      name: shapeName(grp, '') || ('그룹 (' + children.length + ')')
    });
    if (!el.name) el.name = FD.defaultName(el);
    out.push(el);
  }

  function parseConnector(cxn, tx, ctx, slidePath, out) {
    var spPr = kid(cxn, 'spPr');
    var xf = xfrmOf(spPr);
    if (!xf) return;
    var line = parseLine(spPr, ctx);
    var abs = applyTx(tx, xf.x, xf.y);
    var el = buildElement('line', {
      x: px(abs.x, ctx),
      y: px(abs.y, ctx),
      w: Math.max(1, px(xf.cx * tx.sx, ctx)),
      h: Math.max(1, px(xf.cy * tx.sy, ctx)),
      rotation: xf.rot || 0,
      flipX: !!xf.flipH, flipY: !!xf.flipV,
      stroke: line.stroke || '#101828',
      strokeWidth: line.strokeWidth || 2,
      arrow: !!line.arrow
    });
    el.name = shapeName(cxn, '') || '선';
    out.push(el);
  }

  /* spTree 의 메타 노드 — 개체가 아니므로 조용히 지나간다 */
  var SILENT_NODES = { nvGrpSpPr: 1, grpSpPr: 1, extLst: 1, txBody: 1, style: 1 };

  function walkNode(node, tx, ctx, slidePath, out) {
    var name = ln(node);
    if (name === 'sp') parseShape(node, tx, ctx, slidePath, out);
    else if (name === 'pic') parsePic(node, tx, ctx, slidePath, out);
    else if (name === 'graphicFrame') {
      if (first(node, 'tbl')) parseTableFrame(node, tx, ctx, slidePath, out);
      else if (first(node, 'chart')) parseChartFrame(node, tx, ctx, slidePath, out);
      else if (first(node, 'relIds') || first(node, 'dgm')) {
        report(ctx, 'skipped', 'SmartArt 다이어그램은 지원하지 않아 건너뛰었습니다', 'dgm/SmartArt', shapeName(node, '') || 'SmartArt');
      } else {
        report(ctx, 'skipped', '지원하지 않는 개체를 건너뛰었습니다', name + (first(node, 'oleObj') ? ' (OLE 개체)' : ''), shapeName(node, ''));
      }
    } else if (name === 'grpSp') parseGroup(node, tx, ctx, slidePath, out);
    else if (name === 'cxnSp') parseConnector(node, tx, ctx, slidePath, out);
    else if (name === 'AlternateContent') {
      report(ctx, 'skipped', '호환 개체(AlternateContent)는 가져오지 않습니다', 'mc:AlternateContent');
    } else if (!SILENT_NODES[name]) {
      report(ctx, 'skipped', '지원하지 않는 개체를 건너뛰었습니다', name);
    }
  }

  // Resolve this slide's own relationship chain, never a layout/master borrowed
  // from another slide. Cache parsed resources but keep color maps slide-local.
  function relatedPart(ctx, part, type) {
    var rel = relOfType(readRels(ctx.zip, part, ctx), '/' + type).find(function (r) { return !r.external; });
    if (!rel) return null;
    var path = resolveTarget(part, rel.target);
    if (!ctx.raw[path]) return null;
    if (!(path in ctx.partTrees)) ctx.partTrees[path] = parseXml(ctx.raw[path]);
    return { path: path, doc: ctx.partTrees[path] };
  }

  function slideAppearance(base, path, root) {
    var ctx = Object.create(base);
    var layout = relatedPart(ctx, path, 'slideLayout');
    var master = layout && relatedPart(ctx, layout.path, 'slideMaster');
    var theme = master && relatedPart(ctx, master.path, 'theme');
    if (theme) {
      if (!base.paletteCache[theme.path]) base.paletteCache[theme.path] =
        {colors: themeColors(theme.doc), fonts: themeFonts(theme.doc)};
      ctx.theme = base.paletteCache[theme.path].colors;
      ctx.themeFonts = base.paletteCache[theme.path].fonts;
    }
    var masterMap = master && kid(master.doc.documentElement, 'clrMap');
    var override = function (doc) { return doc && kid(doc.documentElement, 'clrMapOvr'); };
    var layerMap = function (ov, inherited) {
      return ov ? (kid(ov, 'overrideClrMapping') || masterMap) : inherited;
    };
    var mapping = layerMap(override(root), layerMap(override(layout && layout.doc), masterMap));
    ctx.colorMap = Object.create(null);
    if (mapping) Array.from(mapping.attributes).forEach(function (a) {ctx.colorMap[a.localName] = a.value;});
    ctx.backgroundNodes = [root, layout && layout.doc, master && master.doc];
    return ctx;
  }

  function parseBackground(root, ctx) {
    var bg = (ctx.backgroundNodes || [root]).map(function (d) {
      return d && kid(kid(d.documentElement, 'cSld'), 'bg');
    }).find(Boolean);
    if (!bg) return '#FFFFFF';
    var bgPr = kid(bg, 'bgPr');
    if (bgPr) {
      var sf = kid(bgPr, 'solidFill');
      if (sf) return colorOf(sf, ctx) || '#FFFFFF';
      var gf = kid(bgPr, 'gradFill');
      if (gf) {
        var gs = kids(kid(gf, 'gsLst'), 'gs');
        if (gs.length) return colorOf(gs[0], ctx) || '#FFFFFF';
      }
    }
    var bgRef = kid(bg, 'bgRef');
    if (bgRef) {
      var c = solidColor(bgRef, ctx);
      if (c) return c.color;
    }
    return '#FFFFFF';
  }

  function notesText(root) {
    var sps = desc(root, 'sp');
    var bodies = [];
    sps.forEach(function (sp) {
      var ph = placeholderOf(sp);
      if (ph && ['sldNum', 'dt', 'ftr', 'hdr'].indexOf(ph.type) >= 0) return;
      var body = kid(sp, 'txBody');
      if (!body) return;
      var isBody = ph && (ph.type === 'body' || ph.type === 'obj');
      if (!isBody) return;
      var lines = kids(body, 'p').map(paragraphText);
      var text = lines.join('\n').replace(/\s+$/, '');
      if (text.trim()) bodies.push(text);
    });
    return bodies.join('\n\n');
  }

  function themeFonts(root) {
    var out = {};
    var scheme = first(root, 'fontScheme');
    if (!scheme) return out;
    var minor = kid(scheme, 'minorFont');
    var major = kid(scheme, 'majorFont');
    var ml = minor && kid(minor, 'latin');
    var jl = major && kid(major, 'latin');
    if (ml && at(ml, 'typeface')) out.minor = at(ml, 'typeface');
    if (jl && at(jl, 'typeface')) out.major = at(jl, 'typeface');
    return out;
  }

  function themeColors(root) {
    var out = {};
    var scheme = first(root, 'clrScheme');
    if (!scheme) return out;
    ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']
      .forEach(function (slot) {
        var node = kid(scheme, slot);
        if (!node) return;
        var c = solidColor(node, { theme: null });
        if (c) out[slot] = c.color;
      });
    return out;
  }

  /* ─────────────────────────── presentation ─────────────────────────── */

  function slideOrder(ctx, pres, presRels) {
    var list = first(pres, 'sldIdLst');
    var ids = kids(list, 'sldId');
    var paths = [];
    ids.forEach(function (idNode) {
      var relId = rid(idNode);
      var target = relTarget(presRels, relId);
      if (target) paths.push(resolveTarget('ppt/presentation.xml', target));
    });
    if (paths.length) return paths;
    return Object.keys(ctx.zip.files).filter(function (p) {
      return /^ppt\/slides\/slide\d+\.xml$/.test(p);
    }).sort(function (a, b) {
      return num((a.match(/(\d+)\.xml$/) || [])[1], 0) - num((b.match(/(\d+)\.xml$/) || [])[1], 0);
    });
  }

  function countsOf(doc) {
    var stats = { slides: doc.slides.length, elements: 0, text: 0, shapes: 0, images: 0, tables: 0, charts: 0, groups: 0, notes: 0 };
    var walk = function (els) {
      els.forEach(function (e) {
        stats.elements++;
        if (e.type === 'text') stats.text++;
        else if (e.type === 'image') stats.images++;
        else if (e.type === 'table') stats.tables++;
        else if (e.type === 'chart') stats.charts++;
        else if (e.type === 'group') { stats.groups++; walk(e.children || []); }
        else stats.shapes++;
      });
    };
    doc.slides.forEach(function (s) {
      walk(s.elements);
      if (s.notes && s.notes.trim()) stats.notes++;
    });
    return stats;
  }

  function statsLine(stats) {
    var parts = [stats.slides + '장'];
    if (stats.text) parts.push('텍스트 ' + stats.text);
    if (stats.shapes) parts.push('도형 ' + stats.shapes);
    if (stats.images) parts.push('이미지 ' + stats.images);
    if (stats.tables) parts.push('표 ' + stats.tables);
    if (stats.charts) parts.push('차트 ' + stats.charts);
    if (stats.groups) parts.push('그룹 ' + stats.groups);
    if (stats.notes) parts.push('노트 ' + stats.notes);
    return parts.join(' · ');
  }

  function buildDoc(ctx, pres, presRels, name) {
    var sldSz = first(pres, 'sldSz');
    var cx = num(at(sldSz, 'cx'), 12192000);
    var cy = num(at(sldSz, 'cy'), 6858000);
    var wide = (cx / cy) >= 1.4;
    var doc = {
      app: 'figdeck', version: 2,
      title: ctx.title || baseName(name),
      aspect: wide ? '16:9' : '4:3',
      slideW: wide ? 1280 : 960,
      slideH: 720,
      slides: []
    };
    var scale = (wide ? 1280 : 960) / cx;         /* px per EMU for this file */
    ctx.pxPerEmu = scale;

    var baseCtx = ctx;
    slideOrder(ctx, pres, presRels).forEach(function (path, index) {
      var ctx = baseCtx;
      if (ctx.onlyPath && path !== ctx.onlyPath) return;
      var text = ctx.raw[path];
      if (!text) return;
      var root;
      try { root = parseXml(text); } catch (e) { return; }
      ctx = slideAppearance(ctx, path, root);
      var cSld = first(root, 'cSld');
      var nameAttr = cSld ? at(cSld, 'name') : null;
      var slide = {
        id: FD.uid('sl_'),
        name: (nameAttr || '').trim() || ('슬라이드 ' + (index + 1)),
        background: parseBackground(root, ctx),
        elements: [],
        notes: '',
        transition: 'none',
        /* 원본 출처 — 내보낼 때 이 슬라이드를 원본 XML 그대로 다시 쓸 수 있게 */
        pptxSourceRequired: true,
        passthrough: ctx.archiveId ? { archiveId: ctx.archiveId, slidePath: path } : null
      };
      /* 이 슬라이드에서 보고할 것들 */
      ctx.repCur = { index: doc.slides.length, slideId: slide.id, slideName: slide.name, items: [] };
      ctx.rep.slides.push(ctx.repCur);
      var bgNode = first(root, 'bg');
      if (bgNode && first(bgNode, 'gradFill')) {
        report(ctx, 'approximated', '배경 그라데이션을 첫 색으로 근사했습니다', 'bg gradFill');
      }
      var spTree = first(root, 'spTree');
      if (spTree) {
        kids(spTree).forEach(function (node) {
          walkNode(node, { dx: 0, dy: 0, sx: 1, sy: 1 }, ctx, path, slide.elements);
        });
      }
      var rels = readRels(ctx.zip, path, ctx);
      var notesRel = relOfType(rels, '/notesSlide')[0];
      if (notesRel && !notesRel.external) {
        var npath = resolveTarget(path, notesRel.target);
        var ntext = ctx.raw[npath];
        if (ntext) {
          try { slide.notes = notesText(parseXml(ntext)); } catch (e) { slide.notes = ''; }
        }
      }
      doc.slides.push(slide);
    });

    /* a group with a single child is noise — flatten it */
    doc.slides.forEach(function (s) {
      s.elements = s.elements.map(function (e) {
        if (e.type === 'group' && (e.children || []).length === 1 && !e.rotation) {
          var only = e.children[0];
          only.x = FD.round(only.x + e.x, 1);
          only.y = FD.round(only.y + e.y, 1);
          return only;
        }
        return e;
      });
    });

    return doc;
  }

  /* ─────────────────────────── public API ─────────────────────────── */

  function baseName(name) {
    return String(name || '가져온 프레젠테이션').replace(/\.(pptx|json)$/i, '').replace(/[-_]+/g, ' ').trim() || '가져온 프레젠테이션';
  }

  function prepare(zip, name, opts) {
    opts = opts || {};
    /* pre-read the small XML parts so the parser can stay synchronous */
    var wanted = Object.keys(zip.files).filter(function (p) {
      if (opts.onlyPath && /^ppt\/slides\/slide[^/]+\.xml$/.test(p) && p !== opts.onlyPath) return false;
      return /\.rels$/.test(p) ||
        /^ppt\/(presentation|presProps|viewProps)\.xml$/.test(p) ||
        /^ppt\/slides\/slide\d+\.xml$/.test(p) ||
        /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(p) ||
        /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(p) ||
        /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(p) ||
        /^ppt\/charts\/chart\d+\.xml$/.test(p) ||
        /^docProps\/core\.xml$/.test(p) ||
        /^ppt\/theme\/theme\d+\.xml$/.test(p);
    });
    var raw = {};
    var jobs = wanted.map(function (p) {
      return zip.file(p).async('string').then(function (t) { raw[p] = t; }, function () {});
    });
    return Promise.all(jobs).then(function () {
      var ctx = { zip: zip, raw: raw, partTrees: Object.create(null), paletteCache: Object.create(null), relsCache: {}, media: {}, theme: {}, themeFonts: {}, title: '', rep: newReport(name), repCur: null };
      if (opts.onlyPath) {
        ctx.onlyPath = opts.onlyPath; ctx.onlyMedia = {};
        Object.keys(raw).filter(function (p) {
          return p === relsPathFor(opts.onlyPath) || /^ppt\/(slideLayouts|slideMasters)\/_rels\//.test(p);
        }).forEach(function (p) {
          var part = p.replace(/\/_rels\//, '/').replace(/\.rels$/, '');
          var refs = readRels(zip, part, ctx);
          Object.keys(refs).forEach(function (id) {
            if (!refs[id].external) ctx.onlyMedia[resolveTarget(part, refs[id].target)] = true;
          });
        });
      }
      var themePath = Object.keys(raw).filter(function (p) { return /^ppt\/theme\/theme\d+\.xml$/.test(p); }).sort()[0];
      if (themePath) {
        try {
          var themeRoot = parseXml(raw[themePath]);
          ctx.theme = themeColors(themeRoot);
          ctx.themeFonts = themeFonts(themeRoot);
        } catch (e) { ctx.theme = {}; ctx.themeFonts = {}; }
      }
      var core = raw['docProps/core.xml'];
      if (core) {
        try {
          var t = first(parseXml(core), 'title');
          if (t && t.textContent && t.textContent.trim()) ctx.title = t.textContent.trim();
        } catch (e) { /* ignore */ }
      }
      return loadMedia(zip, ctx).then(function (media) {
        ctx.media = media;
        return ctx;
      });
    });
  }

  function importArrayBuffer(buffer, name, opts) {
    opts = opts || {};
    if (typeof JSZip === 'undefined') {
      return Promise.reject(new Error('JSZip을 불러오지 못했습니다 (vendor/jszip.min.js)'));
    }
    if (!buffer) return Promise.reject(new Error('파일을 읽을 수 없습니다'));
    return JSZip.loadAsync(buffer).then(function (zip) {
      if (!zip.file('ppt/presentation.xml')) {
        throw new Error('.pptx 파일이 아닙니다 — ppt/presentation.xml이 없어요');
      }
      if (FD.store.hasNativeWorkspace && !opts.onlyPath) XynxPptxEnvelope.checkImages(zip);
      return (opts.archiveId ? Promise.resolve({ id: opts.archiveId }) : storeArchive(buffer, name)).then(function (arc) {
        return prepare(zip, name, opts).then(function (ctx) {
          ctx.archiveId = arc.id;
          ctx.archiveError = arc.reason || '';
          var pres = parseXml(ctx.raw['ppt/presentation.xml']);
          var presRels = readRels(zip, 'ppt/presentation.xml', ctx);
          var doc = buildDoc(ctx, pres, presRels, name);
          if (!doc.slides.length) throw new Error('슬라이드를 찾지 못했습니다');
          var normalized = FD.model.normalize(doc);
          attachSources(normalized, arc.id);
          if (arc.id && /^native_/.test(arc.id) && !opts.onlyPath) {
            normalized.nativeSource = arc.id;
            normalized.nativeSlidePaths = slideOrder(ctx, pres, presRels);
            normalized.nativeSlideSize = {w:normalized.slideW,h:normalized.slideH};
            if (normalized.nativeSlidePaths.length !== normalized.slides.length) throw new Error('원본 슬라이드를 모두 읽을 수 없어 열기를 중단했습니다');
          }
          var report = finalizeReport(ctx, doc);
          return {
            doc: normalized, stats: countsOf(doc), report: report,
            archive: { id: arc.id || null, error: arc.reason || '' }
          };
        });
      });
    }, function () {
      throw new Error('.pptx(zip) 파일을 열 수 없습니다 — 파일이 손상되었을 수 있어요');
    });
  }

  /* 원본 .pptx 바이트를 IndexedDB 에 보관하고 그 id 를 돌려준다 (실패해도 불러오기는 계속) */
  function storeArchive(buffer, name) {
    if (!FD.store || !FD.store.ptPut) return Promise.resolve({ id: null, reason: '' });
    if (FD.store.hasNativeWorkspace) return FD.store.saveNativeArchive(buffer, name).then(function (row) { return { id: row.id, reason: '' }; });
    var limit = FD.store.PTX_MAX_BYTES || 0;
    var bytes = (buffer instanceof Uint8Array) ? buffer : null;
    var size = bytes ? bytes.length : (buffer && buffer.byteLength) || 0;
    if (limit && size > limit) {
      return Promise.resolve({ id: null, reason: '파일이 ' + Math.round(limit / 1048576) + 'MB 를 넘어 원본을 보관하지 않았습니다' });
    }
    if (!bytes) bytes = new Uint8Array(buffer);
    var id = FD.uid('arc_');
    return FD.store.ptPut(id, bytes, { name: name || '' }).then(function (res) {
      if (res && res.status === 'ok') return { id: id, reason: '' };
      return { id: null, reason: (res && res.error) || '원본을 보관하지 못했습니다' };
    }, function (err) {
      return { id: null, reason: String((err && err.message) || err) };
    });
  }

  /* 슬라이드마다 출처(보관 id·슬라이드 경로·내용 해시)를 붙인다 */
  function attachSources(doc, archiveId) {
    (doc.slides || []).forEach(function (s) {
      var p = s.passthrough;
      if (!archiveId || !p || !p.slidePath || !FD.passthrough) { delete s.passthrough; return; }
      p.archiveId = archiveId;
      p.digest = FD.passthrough.digestSlide(s);
    });
  }

  function readFileBuffer(file) {
    if (file.arrayBuffer) return file.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      r.readAsArrayBuffer(file);
    });
  }

  function base64ToBuffer(b64) {
    var clean = String(b64 || '').replace(/^data:[^,]*,/, '');
    var bin = atob(clean);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /* ─────────────────────────── 한 장 교체 (PowerPoint 왕복) ───────────────────────────
   * 수정된 .pptx(1장)를 받아 그 덱의 지정한 슬라이드를 통째로 갈아 끼운다.
   *   · 모델(개체·배경·노트·전환)을 새 내용으로 바꾸고
   *   · 새 파일의 원본 OOXML 아카이브를 그 슬라이드의 passthrough 로 묶어 '미수정' 상태로 둔다
   *     → 이후 전체 덱을 내보낼 때도 PowerPoint 에서 고친 SmartArt·서식·애니메이션이 원본 XML 그대로 나간다.
   *   · 한 번의 tx() 라서 Ctrl+Z 로 통째로 되돌아간다(되돌리면 예전 passthrough 도 함께 돌아온다).
   */
  function replaceSlideFromPptx(index, arrayBuffer, name, opts) {
    opts = opts || {};
    var doc = FD.model.doc;
    var at = (typeof index === 'number' && index >= 0) ? index : FD.model.indexOfSlide(FD.state.currentSlideId);
    var target = doc && doc.slides[at];
    if (!target) return Promise.reject(new Error('교체할 슬라이드를 찾을 수 없습니다'));
    if (!arrayBuffer) return Promise.reject(new Error('파일을 읽을 수 없습니다'));
    return importArrayBuffer(arrayBuffer, name || 'slide.pptx', opts).then(function (res) {
      var incoming = res.doc.slides[0];
      if (!incoming) throw new Error('이 .pptx에서 슬라이드를 찾지 못했습니다');
      /* 슬라이드 크기(비율)가 다르면 좌표가 어긋난다 — 그대로 넣지 않고 알린다 */
      var docRatio = (doc.slideW || 1280) / (doc.slideH || 720);
      var inRatio = (res.doc.slideW || 1280) / (res.doc.slideH || 720);
      if (Math.abs(inRatio - docRatio) > 0.02) {
        throw new Error('이 파일은 ' + (res.doc.aspect || '다른 비율') + ' 슬라이드예요 — 이 덱(' +
          (doc.aspect || '16:9') + ')과 비율이 달라 그대로 넣을 수 없습니다');
      }
      var src = incoming.passthrough || null;
      if ((opts.archiveId || target.pptxSourceRequired || target.passthrough) && !src) throw new Error('원본 자료를 읽지 못해 슬라이드를 바꾸지 않았습니다.');
      return Promise.resolve(opts.beforeApply ? opts.beforeApply() : null).then(function () {
      if (FD.model.doc !== doc || FD.model.slide(target.id) !== target || (opts.digest && FD.passthrough.digestSlide(target) !== opts.digest)) {
        throw new Error('이 슬라이드나 덱이 편집 중 변경되었습니다. 자동 반영하지 않았습니다.');
      }
      var slideId = target.id;
      FD.model.tx(function () {
        var live = FD.model.slide(slideId);
        if (!live) return;
        live.background = incoming.background || live.background;
        live.elements = FD.clone(incoming.elements || []);
        live.notes = incoming.notes || '';
        live.transition = incoming.transition || 'none';
        if (src && src.archiveId && src.slidePath) {
          live.passthrough = { archiveId: src.archiveId, slidePath: src.slidePath };
          live.pptxSourceRequired = true;
          if (opts.baseArchiveId && doc.nativeSource === opts.baseArchiveId) {
            doc.nativeSource = opts.archiveId;
            doc.slides.forEach(function (slide) {
              if (slide.passthrough && slide.passthrough.archiveId === opts.baseArchiveId) slide.passthrough.archiveId = opts.archiveId;
            });
          }
        } else {
          delete live.passthrough;
        }
      });
      /* commit 의 컴포넌트 동기화까지 끝난 상태에서 해시를 남긴다 (내보내기 판정과 같은 기준) */
      var live = FD.model.slide(slideId) || target;
      if (live.passthrough && FD.passthrough) live.passthrough.digest = FD.passthrough.digestSlide(live);
      var durable = FD.model.saveNow();
      FD.state.currentSlideId = slideId;
      FD.state.selection = [];
      FD.state.slideSelection = [slideId];
      FD.state.cellSel = null;
      FD.bus.emit('doc');
      FD.bus.emit('slide');
      /* 불러오기 보고서 대상은 아니다 — 이 파일에서 단순화·근사한 것만 요약해 돌려준다 */
      var rep = res.report || null;
      return {
        slideId: slideId, index: FD.model.indexOfSlide(slideId),
        slidesInFile: res.doc.slides.length,
        elements: (live.elements || []).length, notes: live.notes || '',
        passthrough: !!live.passthrough, archiveError: (res.archive && res.archive.error) || '',
        report: rep,
        simplified: rep ? rep.counts.simplified : 0,
        approximated: rep ? rep.counts.approximated : 0,
        skipped: rep ? rep.counts.skipped : 0, durable: opts.archiveId ? durable : undefined
      };
      });
    });
  }

  function applyDoc(doc, mode) {
    FD.model.clearReadError();
    if (mode === 'merge') {
      var last = FD.model.doc.slides[FD.model.doc.slides.length - 1];
      var made = FD.model.pasteSlides({
        kind: 'slides', slideW: doc.slideW, slideH: doc.slideH,
        components: doc.components || [], slides: doc.slides
      }, last ? last.id : null);
      FD.model.saveNow();
      FD.view.render();
      return { doc: FD.model.doc, added: made.length, made: made };
    }
    FD.model.tx(function () {
      FD.model.doc = doc;
    });
    FD.state.currentSlideId = doc.slides[0].id;
    FD.state.selection = [];
    FD.state.slideSelection = [];
    FD.state.cellSel = null;
    if (!FD.model.doc.components) FD.model.doc.components = doc.components || [];
    FD.model.saveNow();
    FD.bus.emit('doc');
    FD.bus.emit('slide');
    /* 새 보고서는 publishReport 가 띄운다 — 지난 배너만 먼저 내린다 */
    if (FD.report) FD.report.hideBanner();
    return { doc: doc, added: doc.slides.length, made: doc.slides.map(function (s) { return s.id; }) };
  }

  /* 보고서의 슬라이드 번호를 이 덱 안의 실제 위치·id 로 바꿔 준다 */
  function attachReportTargets(report, applied, mode) {
    if (!report) return null;
    var out = FD.clone(report);
    (out.slides || []).forEach(function (entry) {
      var target = null;
      if (mode === 'merge' && applied && applied.made) target = applied.made[entry.index] || null;
      else if (applied && applied.doc && applied.doc.slides) target = (applied.doc.slides[entry.index] || {}).id || null;
      entry.targetSlideId = target;
      var at = target ? FD.model.indexOfSlide(target) : -1;
      entry.deckIndex = at >= 0 ? at : entry.index;
      var slide = target ? FD.model.slide(target) : null;
      if (slide && slide.name) entry.slideName = slide.name;
    });
    out.mode = mode;
    out.at = new Date().toISOString();
    return out;
  }

  var importer = {
    importArrayBuffer: importArrayBuffer,
    importBase64: function (b64, name) {
      return importArrayBuffer(base64ToBuffer(b64), name || '가져온 프레젠테이션.pptx');
    },
    importFile: function (file, opts) {
      var self = this;
      return readFileBuffer(file).then(function (buf) {
        return self.importArrayBuffer(buf, file.name, opts);
      });
    },
    readFileBuffer: readFileBuffer,
    replaceSlideFromPptx: replaceSlideFromPptx,
    replaceSlideFromFile: function (index, file) {
      var self = this;
      if (!file) return Promise.reject(new Error('파일이 없습니다'));
      if (!/\.pptx$/i.test(String(file.name || ''))) {
        return Promise.reject(new Error('.pptx 파일을 선택하세요'));
      }
      return readFileBuffer(file).then(function (buf) {
        return self.replaceSlideFromPptx(index, buf, file.name);
      });
    },

    /* open either a .pptx or a .figdeck.json file — what the toolbar / drop zone uses */
    openFile: function (file, opts) {
      opts = opts || {};
      var mode = opts.mode === 'merge' ? 'merge' : 'replace';
      if (!file) return Promise.reject(new Error('파일이 없습니다'));
      var name = String(file.name || '').toLowerCase();
      if (/\.json$/.test(name)) {
        return FD.exporter.loadJsonFile(file).then(function (doc) {
          FD.toast('JSON을 불러왔어요 · ' + doc.slides.length + '장');
          return { kind: 'json', doc: doc, stats: countsOf(doc) };
        });
      }
      if (!/\.pptx$/.test(name)) {
        return Promise.reject(new Error('.pptx 또는 .json 파일을 선택하세요'));
      }
      /* 병합·열기 직전 상태를 복구 기록에 남긴다 */
      FD.model.snapshotBefore(mode === 'merge' ? 'PPTX 병합 전 · ' + file.name : 'PPTX 열기 전 · ' + file.name,
        mode === 'merge' ? '슬라이드를 합치기 직전' : '연 문서로 교체하기 직전');
      return this.importFile(file, opts).then(function (res) {
        if (FD.store.hasNativeWorkspace) {
          // Existing data can also consume the slot. Leave a small margin for new IDs and save metadata.
          var json = JSON.stringify(mode === 'merge' ? {current:FD.model.doc,incoming:res.doc} : res.doc);
          XynxPptxEnvelope.checkJson(json,65536);
        }
        var applied = applyDoc(res.doc, mode);
        var warn = (res.archive && res.archive.error) ? ' · ' + res.archive.error : '';
        if (mode === 'merge') {
          FD.toast(file.name + ' · ' + applied.added + '장을 현재 덱에 추가했어요' + warn, !!warn);
        } else {
          FD.toast(file.name + ' · ' + statsLine(res.stats) + warn, !!warn);
        }
        var report = publishReport(res, applied, mode, file.name);
        return { kind: 'pptx', mode: mode, doc: res.doc, stats: res.stats, added: applied.added, report: report };
      });
    },

    /* used by tests / automation */
    importBase64AndApply: function (b64, name) {
      return this.importBase64(b64, name).then(function (res) {
        var applied = applyDoc(res.doc);
        res.report = publishReport(res, applied, 'replace', name) || res.report;
        return res;
      });
    },
    applyDoc: applyDoc,
    statsLine: statsLine,
    countsOf: countsOf,
    lastReport: null
  };

  /* 보고서를 앱에 알리고(배너) 마지막 보고서로 보관한다 */
  function publishReport(res, applied, mode, name) {
    if (!res || !res.report) return null;
    var report = attachReportTargets(res.report, applied, mode);
    if (name) report.name = name;
    importer.lastReport = report;
    if (FD.report) FD.report.show(report);
    return report;
  }

  FD.importer = importer;
})(window.FD);
