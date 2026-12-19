/* figdeck — raster export: slide → canvas (PNG) and a real multi-page PDF (JPEG pages) */
(function (FD) {
  'use strict';

  var FONT = '"Noto Sans KR", "Inter", sans-serif';

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r || 0, Math.min(w, h) / 2);
    ctx.beginPath();
    if (!r) { ctx.rect(x, y, w, h); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function shapePath(ctx, shape, x, y, w, h, adj) {
    if (shape === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      return;
    }
    var pts = FD.shapePoints(shape || 'rect', w, h, adj);
    ctx.beginPath();
    pointsToPath(ctx, pts, x, y, w, h);
    ctx.closePath();
  }

  function pointsToPath(ctx, pts, x, y, w, h) {
    pts.forEach(function (p, i) {
      var px = x + p[0] * w, py = y + p[1] * h;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
  }

  function gradientFor(ctx, el, x, y, w, h) {
    var g = el.gradient || {};
    var angle = (g.angle == null ? 90 : g.angle) * Math.PI / 180;
    var dirX = Math.sin(angle), dirY = -Math.cos(angle);
    var cx = x + w / 2, cy = y + h / 2;
    var len = Math.abs(w / 2 * dirX) + Math.abs(h / 2 * dirY);
    if (!len) len = Math.max(w, h) / 2;
    var grad = ctx.createLinearGradient(cx - dirX * len, cy - dirY * len, cx + dirX * len, cy + dirY * len);
    grad.addColorStop(0, FD.normHex(g.from) || '#6E5BFF');
    grad.addColorStop(1, FD.normHex(g.to) || '#2FBF8F');
    return grad;
  }

  function applyShadow(ctx, el) {
    var s = el.shadow;
    if (!s || !s.on) { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; return; }
    ctx.shadowColor = FD.withAlpha(s.color || '#000000', s.opacity == null ? 0.35 : s.opacity);
    ctx.shadowBlur = s.blur == null ? 18 : s.blur;
    ctx.shadowOffsetX = s.dx || 0;
    ctx.shadowOffsetY = s.dy || 0;
  }

  function clearShadow(ctx) {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  function wrapLines(ctx, text, maxW) {
    var out = [];
    String(text == null ? '' : text).split('\n').forEach(function (paragraph) {
      if (!paragraph) { out.push(''); return; }
      var line = '';
      var chars = Array.from(paragraph);
      for (var i = 0; i < chars.length; i++) {
        var test = line + chars[i];
        if (ctx.measureText(test).width > maxW && line) {
          out.push(line);
          line = chars[i];
        } else {
          line = test;
        }
      }
      out.push(line);
    });
    return out;
  }

  function textBox(ctx, el, x, y, w, h) {
    if (!el.text) return;
    var fs = el.fontSize || 32;
    var lh = (el.lineHeight || 1.25) * fs;
    var pad = el.type === 'text' ? 0 : (el.textPad == null ? 8 : el.textPad);
    var innerW = Math.max(4, w - pad * 2);
    var weight = (el.fontWeight || 400) >= 600 ? 700 : 400;
    ctx.save();
    ctx.font = weight + ' ' + fs + 'px ' + FONT;
    if ('letterSpacing' in ctx) ctx.letterSpacing = (el.letterSpacing || 0) + 'px';
    ctx.fillStyle = FD.normHex(el.color) || '#101828';
    ctx.textBaseline = 'top';
    ctx.textAlign = el.align === 'center' ? 'center' : (el.align === 'right' ? 'right' : 'left');

    var bulletIndent = el.bullet ? fs * 0.95 : 0;
    var lines = wrapLines(ctx, el.text, innerW - bulletIndent);
    var total = lines.length * lh;
    var startY = y + pad;
    if (el.valign === 'middle') startY = y + (h - total) / 2;
    else if (el.valign === 'bottom') startY = y + h - total - pad;

    var tx = x + pad + (el.align === 'center' ? innerW / 2 : (el.align === 'right' ? innerW : 0));
    lines.forEach(function (line, i) {
      var ly = startY + i * lh;
      if (el.bullet) {
        ctx.textAlign = 'left';
        ctx.fillText('•', x + pad, ly);
        ctx.textAlign = el.align === 'center' ? 'center' : (el.align === 'right' ? 'right' : 'left');
        ctx.fillText(line, tx + (el.align === 'left' ? bulletIndent : 0), ly);
      } else {
        ctx.fillText(line, tx, ly);
      }
    });
    ctx.restore();
  }

  function drawLine(ctx, el, ox, oy) {
    var x = el.x + ox, y = el.y + oy;
    var w = Math.max(1, el.w), h = Math.max(1, el.h);
    var p1 = { x: x + (el.flipX ? w : 0), y: y + (el.flipY ? h : 0) };
    var p2 = { x: x + (el.flipX ? 0 : w), y: y + (el.flipY ? 0 : h) };
    ctx.save();
    ctx.strokeStyle = FD.normHex(el.stroke) || '#101828';
    ctx.lineWidth = Math.max(1, el.strokeWidth || 2);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    if (el.arrow) {
      var ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      var size = Math.max(9, (el.strokeWidth || 2) * 4.2);
      ctx.fillStyle = FD.normHex(el.stroke) || '#101828';
      ctx.beginPath();
      ctx.moveTo(p2.x, p2.y);
      ctx.lineTo(p2.x - Math.cos(ang - 0.42) * size, p2.y - Math.sin(ang - 0.42) * size);
      ctx.lineTo(p2.x - Math.cos(ang + 0.42) * size, p2.y - Math.sin(ang + 0.42) * size);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTable(ctx, el, ox, oy) {
    var x = el.x + ox, y = el.y + oy;
    var cw = el.w / Math.max(1, el.cols), rh = el.h / Math.max(1, el.rows);
    ctx.save();
    if (el.fill) { ctx.fillStyle = FD.withAlpha(el.fill, 1); ctx.fillRect(x, y, el.w, el.h); }
    for (var r = 0; r < el.rows; r++) {
      for (var c = 0; c < el.cols; c++) {
        var cell = (el.cells[r] && el.cells[r][c]) || { text: '' };
        var isHeader = el.headerRow && r === 0;
        var bg = cell.fill || (isHeader ? (el.headerFill || '#F1F3F9') : null);
        if (bg) { ctx.fillStyle = FD.withAlpha(bg, 1); ctx.fillRect(x + c * cw, y + r * rh, cw, rh); }
      }
    }
    /* text */
    for (var r2 = 0; r2 < el.rows; r2++) {
      for (var c2 = 0; c2 < el.cols; c2++) {
        var cell2 = (el.cells[r2] && el.cells[r2][c2]) || { text: '' };
        if (!cell2.text) continue;
        var isH = el.headerRow && r2 === 0;
        var fs = el.fontSize || 16;
        ctx.font = ((cell2.bold == null ? isH : cell2.bold) ? 700 : 400) + ' ' + fs + 'px ' + FONT;
        ctx.fillStyle = FD.normHex(cell2.color) || (isH ? (el.headerColor || '#101828') : '#28313F');
        ctx.textBaseline = 'middle';
        var pad = el.cellPad || 8;
        var align = cell2.align || 'left';
        ctx.textAlign = align === 'center' ? 'center' : (align === 'right' ? 'right' : 'left');
        var tx = x + c2 * cw + (align === 'center' ? cw / 2 : (align === 'right' ? cw - pad : pad));
        var lines = wrapLines(ctx, cell2.text, cw - pad * 2);
        var lh = fs * 1.25;
        var startY = y + r2 * rh + rh / 2 - (lines.length * lh) / 2 + lh / 2;
        lines.forEach(function (ln, i) { ctx.fillText(ln, tx, startY + i * lh); });
      }
    }
    /* borders */
    if (el.borderWidth > 0) {
      ctx.strokeStyle = FD.normHex(el.borderColor) || '#D8DEE9';
      ctx.lineWidth = el.borderWidth;
      for (var c3 = 0; c3 <= el.cols; c3++) {
        ctx.beginPath();
        ctx.moveTo(x + c3 * cw, y);
        ctx.lineTo(x + c3 * cw, y + el.h);
        ctx.stroke();
      }
      for (var r3 = 0; r3 <= el.rows; r3++) {
        ctx.beginPath();
        ctx.moveTo(x, y + r3 * rh);
        ctx.lineTo(x + el.w, y + r3 * rh);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawElement(ctx, el, theme, images, ox, oy) {
    if (el.visible === false) return;
    ox = ox || 0; oy = oy || 0;
    var x = el.x + ox, y = el.y + oy;

    if (FD.isContainer(el)) {
      ctx.save();
      if (el.rotation) {
        var gcx = x + el.w / 2, gcy = y + el.h / 2;
        ctx.translate(gcx, gcy);
        ctx.rotate(el.rotation * Math.PI / 180);
        ctx.translate(-gcx, -gcy);
      }
      if (el.opacity != null && el.opacity !== 1) ctx.globalAlpha = el.opacity;
      var vis = el.type === 'instance' ? el.self : (el.type === 'frame' ? el : null);
      var radius = (vis && vis.radius) || 0;
      if (vis && (vis.fill || vis.fillType === 'gradient' || (vis.stroke && vis.strokeWidth > 0))) {
        applyShadow(ctx, vis);
        roundRectPath(ctx, x, y, el.w, el.h, radius);
        ctx.fillStyle = vis.fillType === 'gradient'
          ? gradientFor(ctx, vis, x, y, el.w, el.h)
          : (FD.normHex(vis.fill) || 'rgba(0,0,0,0)');
        if (vis.fillType === 'gradient' || vis.fill) ctx.fill();
        clearShadow(ctx);
        if (vis.stroke && vis.strokeWidth > 0) {
          ctx.strokeStyle = FD.normHex(vis.stroke);
          ctx.lineWidth = vis.strokeWidth;
          ctx.stroke();
        }
      }
      var clipOn = el.type === 'frame' ? el.clipContent !== false
        : (el.type === 'instance' ? !!(el.self && el.self.clipContent) : false);
      if (clipOn) {
        ctx.save();
        roundRectPath(ctx, x, y, el.w, el.h, radius);
        ctx.clip();
      }
      (el.children || []).forEach(function (child) { drawElement(ctx, child, theme, images, x, y); });
      if (clipOn) ctx.restore();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = el.opacity == null ? 1 : el.opacity;
    if (el.rotation) {
      var cx = x + el.w / 2, cy = y + el.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate(el.rotation * Math.PI / 180);
      ctx.translate(-cx, -cy);
    }

    if (el.type === 'rect' || el.type === 'ellipse') {
      var shape = el.type === 'ellipse' ? 'ellipse' : (el.shape || 'rect');
      var radius = el.type === 'ellipse' ? 0 : (el.radius || 0);
      if (shape === 'rect' && radius) {
        applyShadow(ctx, el);
        roundRectPath(ctx, x, y, el.w, el.h, radius);
        ctx.fillStyle = el.fillType === 'gradient' ? gradientFor(ctx, el, x, y, el.w, el.h) : (FD.normHex(el.fill) || 'rgba(0,0,0,0)');
        if (el.fillType === 'gradient' || el.fill) ctx.fill();
        clearShadow(ctx);
        if (el.stroke && el.strokeWidth > 0) {
          ctx.strokeStyle = FD.normHex(el.stroke); ctx.lineWidth = el.strokeWidth; ctx.stroke();
        }
      } else {
        applyShadow(ctx, el);
        shapePath(ctx, shape, x, y, el.w, el.h, el.arrowAdjust);
        ctx.fillStyle = el.fillType === 'gradient' ? gradientFor(ctx, el, x, y, el.w, el.h) : (FD.normHex(el.fill) || 'rgba(0,0,0,0)');
        if (el.fillType === 'gradient' || el.fill) ctx.fill();
        clearShadow(ctx);
        if (el.stroke && el.strokeWidth > 0) {
          ctx.strokeStyle = FD.normHex(el.stroke); ctx.lineWidth = el.strokeWidth; ctx.stroke();
        }
      }
      textBox(ctx, el, x, y, el.w, el.h);
    } else if (el.type === 'text') {
      if (el.fill || el.fillType === 'gradient') {
        roundRectPath(ctx, x, y, el.w, el.h, el.radius ? 0 : 0);
        ctx.fillStyle = el.fillType === 'gradient' ? gradientFor(ctx, el, x, y, el.w, el.h) : FD.normHex(el.fill);
        ctx.fill();
        if (el.stroke && el.strokeWidth > 0) { ctx.strokeStyle = FD.normHex(el.stroke); ctx.lineWidth = el.strokeWidth; ctx.stroke(); }
      }
      textBox(ctx, el, x, y, el.w, el.h);
    } else if (el.type === 'line') {
      ctx.restore();
      drawLine(ctx, el, ox, oy);
      return;
    } else if (el.type === 'image' && el.src) {
      var img = images && images[el.src];
      if (img) {
        ctx.beginPath();
        var mask=FD.pictureMask(el);
        if (mask) mask.forEach(function(op){
          if (op[0]==='Z') {ctx.closePath();return;}
          var args=op.slice(1).map(function(n,i){return i%2 ? y+el.h*(el.flipY?1-n:n) : x+el.w*(el.flipX?1-n:n);});
          ctx[({M:'moveTo',L:'lineTo',C:'bezierCurveTo',Q:'quadraticCurveTo'})[op[0]]].apply(ctx,args);
        });
        else if (el.pptxEllipse) ctx.ellipse(x+el.w/2,y+el.h/2,el.w/2,el.h/2,0,0,Math.PI*2);
        else roundRectPath(ctx,x,y,el.w,el.h,el.radius || 0);
        ctx.clip();
        ctx.translate(x+(el.flipX?el.w:0),y+(el.flipY?el.h:0));
        ctx.scale(el.flipX?-1:1,el.flipY?-1:1);
        var box=FD.cropRect(el);
        ctx.drawImage(img,box.x*el.w,box.y*el.h,box.w*el.w,box.h*el.h);
      }
    } else if (el.type === 'table') {
      ctx.restore();
      drawTable(ctx, el, ox, oy);
      return;
    } else if (el.type === 'chart') {
      ctx.save();
      ctx.translate(x, y);
      FD.chart.draw(ctx, el, el.w, el.h, theme);
      ctx.restore();
    }
    ctx.restore();
  }

  function radiusOf(el) { return el.radius > 0; }

  function collectImages(el, out, list) {
    if (!el || el.visible === false) return;
    if (el.type === 'image' && el.src) list.push(el.src);
    if (el.children) el.children.forEach(function (c) { collectImages(c, out, list); });
  }

  var raster = {
    renderSlide: function (slide, scale) {
      scale = scale || 2;
      var W = FD.model.doc.slideW, H = FD.model.doc.slideH;
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(W * scale);
      canvas.height = Math.round(H * scale);
      var ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.fillStyle = FD.normHex(slide.background) || '#FFFFFF';
      ctx.fillRect(0, 0, W, H);

      var srcs = [];
      slide.elements.forEach(function (el) { collectImages(el, {}, srcs); });
      var theme = FD.view.themeFor(slide);

      var jobs = srcs.map(function (src) { return FD.imageSize(src).then(function (r) { return { src: src, img: r.img }; }); });
      return Promise.all(jobs).then(function (loaded) {
        var images = {};
        loaded.forEach(function (l) { if (l.img) images[l.src] = l.img; });
        slide.elements.forEach(function (el) { drawElement(ctx, el, theme, images, 0, 0); });
        return canvas;
      });
    },

    pngBlob: function (slide, scale) {
      return this.renderSlide(slide, scale).then(function (canvas) {
        return new Promise(function (resolve) { canvas.toBlob(function (b) { resolve({ blob: b, canvas: canvas }); }, 'image/png'); });
      });
    },

    exportPng: function (which) {
      var self = this;
      var doc = FD.model.doc;
      var base = FD.exporter.safeName(doc.title);
      if (which === 'all') {
        var jobs = doc.slides.map(function (slide, i) {
          return self.pngBlob(slide, 2).then(function (r) {
            return { name: base + '-slide-' + (i + 1) + '.png', blob: r.blob };
          });
        });
        return Promise.all(jobs).then(function (files) {
          if (typeof JSZip === 'undefined') {
            files.forEach(function (f, i) { setTimeout(function () { FD.downloadBlob(f.blob, f.name); }, i * 120); });
            FD.toast(files.length + '장 PNG 다운로드');
            return files.length;
          }
          var zip = new JSZip();
          files.forEach(function (f) { zip.file(f.name, f.blob); });
          return zip.generateAsync({ type: 'blob' }).then(function (blob) {
            FD.downloadBlob(blob, base + '-png-' + new Date().toISOString().slice(0, 10) + '.zip');
            FD.toast(files.length + '장 PNG (zip) 다운로드');
            return files.length;
          });
        });
      }
      var slide = FD.model.current();
      return this.pngBlob(slide, 2).then(function (r) {
        var idx = FD.model.indexOfSlide(slide.id) + 1;
        var name = base + '-slide-' + idx + '.png';
        FD.downloadBlob(r.blob, name);
        FD.toast('PNG 저장 완료 · ' + name + ' (' + r.canvas.width + '×' + r.canvas.height + ')');
        return { name: name, width: r.canvas.width, height: r.canvas.height };
      });
    },

    /* ───────────── PDF ───────────── */
    buildPdf: function (pages) {
      /* pages: [{jpeg: Uint8Array, pxW, pxH, ptW, ptH}] */
      var chunks = [];
      var length = 0;
      var offsets = [];
      function push(data) {
        var bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
        chunks.push(bytes);
        length += bytes.length;
      }
      function obj(n, body, stream) {
        offsets[n] = length;
        push(n + ' 0 obj\n' + body + '\n');
        if (stream) {
          push('stream\n');
          push(stream);
          push('\nendstream\n');
        }
        push('endobj\n');
      }

      push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
      var pageCount = pages.length;
      var pageObjIds = pages.map(function (_, i) { return 4 + i * 3; });

      obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      obj(2, '<< /Type /Pages /Kids [' + pageObjIds.map(function (id) { return id + ' 0 R'; }).join(' ') +
        '] /Count ' + pageCount + ' >>');

      pages.forEach(function (page, i) {
        var pageId = pageObjIds[i];
        var contentId = pageId + 1;
        var imageId = pageId + 2;
        obj(pageId, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + page.ptW + ' ' + page.ptH +
          '] /Resources << /XObject << /Im0 ' + imageId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>');
        var content = 'q\n' + page.ptW + ' 0 0 ' + page.ptH + ' 0 0 cm\n/Im0 Do\nQ\n';
        obj(contentId, '<< /Length ' + new TextEncoder().encode(content).length + ' >>', content);
        obj(imageId, '<< /Type /XObject /Subtype /Image /Width ' + page.pxW + ' /Height ' + page.pxH +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + page.jpeg.length + ' >>', page.jpeg);
      });

      var xrefPos = length;
      var count = 2 + pageCount * 3;
      var xref = 'xref\n0 ' + (count + 1) + '\n0000000000 65535 f \n';
      for (var i = 1; i <= count; i++) {
        xref += String(offsets[i] || 0).padStart(10, '0') + ' 00000 n \n';
      }
      push(xref);
      push('trailer\n<< /Size ' + (count + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF\n');

      var total = chunks.reduce(function (a, c) { return a + c.length; }, 0);
      var out = new Uint8Array(total);
      var at = 0;
      chunks.forEach(function (c) { out.set(c, at); at += c.length; });
      return out;
    },

    exportPdf: function () {
      var self = this;
      var doc = FD.model.doc;
      var scale = 2;
      var ratioW = doc.slideW / 96 * 72, ratioH = doc.slideH / 96 * 72;
      var jobs = doc.slides.map(function (slide) {
        return self.renderSlide(slide, scale).then(function (canvas) {
          var dataUrl = canvas.toDataURL('image/jpeg', 0.92);
          var b64 = dataUrl.split(',')[1];
          var bin = atob(b64);
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return { jpeg: bytes, pxW: canvas.width, pxH: canvas.height, ptW: Math.round(ratioW), ptH: Math.round(ratioH) };
        });
      });
      return Promise.all(jobs).then(function (pages) {
        var pdf = self.buildPdf(pages);
        var name = FD.exporter.safeName(doc.title) + '-' + new Date().toISOString().slice(0, 10) + '.pdf';
        FD.downloadBlob(new Blob([pdf], { type: 'application/pdf' }), name);
        FD.toast('PDF 저장 완료 · ' + pages.length + '페이지 · ' + name);
        return { name: name, pages: pages.length, bytes: pdf.length };
      });
    }
  };

  FD.raster = raster;
})(window.FD);
