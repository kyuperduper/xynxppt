/* figdeck — chart element: geometry, SVG preview (editor), canvas painting (PNG/PDF), pptx data */
(function (FD) {
  'use strict';

  var PALETTE = ['#6E5BFF', '#2FBF8F', '#FF8A3D', '#4F8CFF', '#FF4D8D', '#8F7DFF', '#21B6C7', '#F5B700'];

  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  function data(el) {
    var labels = (el.labels || []).slice();
    var values = (el.values || []).map(num);
    var n = Math.max(labels.length, values.length);
    while (labels.length < n) labels.push('항목 ' + (labels.length + 1));
    while (values.length < n) values.push(0);
    return { labels: labels, values: values };
  }

  function luminance(hex) {
    var h = FD.normHex(hex) || '#ffffff';
    var n = parseInt(h.slice(1), 16);
    var r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function prettyMax(v) {
    if (!isFinite(v) || v <= 0) return 10;
    var exp = Math.floor(Math.log10(v));
    var base = Math.pow(10, exp);
    var f = v / base;
    var step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return step * base;
  }

  var chart = {
    PALETTE: PALETTE,
    data: data,
    isDark: function (hex) { return luminance(hex) < 0.5; },

    colors: function (el) {
      var p = (el.palette && el.palette.length) ? el.palette : PALETTE;
      return p;
    },

    layout: function (el, w, h, theme) {
      var d = data(el);
      var dark = theme && theme.dark;
      var ink = theme && theme.ink ? theme.ink : (dark ? '#C9D2E3' : '#4A5468');
      var grid = theme && theme.grid ? theme.grid : (dark ? 'rgba(255,255,255,0.12)' : 'rgba(16,24,40,0.10)');
      var type = el.chartType || 'bar';
      var hasLegend = el.showLegend !== false && d.labels.length > 1;
      var hasTitle = !!(el.chartTitle || '').trim();
      var padL = type === 'pie' ? 24 : 54;
      var padR = 24;
      var padT = 22 + (hasTitle ? 26 : 0) + (hasLegend ? 22 : 0);
      var padB = type === 'pie' ? 44 : 42;
      var plot = {
        x: padL, y: padT,
        w: Math.max(10, w - padL - padR),
        h: Math.max(10, h - padT - padB)
      };
      var g = {
        type: type, w: w, h: h, plot: plot, ink: ink, grid: grid,
        dark: dark, labels: d.labels, values: d.values, colors: chart.colors(el),
        hasLegend: hasLegend, title: (el.chartTitle || '').trim(),
        fontSize: Math.max(9, Math.min(20, Math.round(Math.min(w, h) * 0.045)))
      };

      if (type === 'pie') {
        var total = d.values.reduce(function (a, b) { return a + Math.abs(b); }, 0) || 1;
        var cx = w / 2, cy = plot.y + plot.h / 2;
        var r = Math.max(12, Math.min(plot.w, plot.h) / 2 - 6);
        g.pie = { cx: cx, cy: cy, r: r, total: total, slices: [] };
        var a0 = -Math.PI / 2;
        d.values.forEach(function (v, i) {
          var frac = Math.abs(v) / total;
          var a1 = a0 + frac * Math.PI * 2;
          g.pie.slices.push({
            a0: a0, a1: a1, color: g.colors[i % g.colors.length],
            label: d.labels[i], value: v, pct: frac * 100
          });
          a0 = a1;
        });
        return g;
      }

      var max = prettyMax(Math.max.apply(null, d.values.concat([0])));
      var ticks = [];
      for (var i = 0; i <= 4; i++) {
        var v = max * i / 4;
        ticks.push({ v: v, y: plot.y + plot.h - (v / max) * plot.h });
      }
      g.max = max;
      g.ticks = ticks;
      var slot = plot.w / Math.max(1, d.values.length);
      g.slot = slot;
      g.cats = d.values.map(function (v, i) {
        return { x: plot.x + slot * (i + 0.5), label: d.labels[i], value: v };
      });
      if (type === 'bar') {
        var bw = Math.min(slot * 0.58, 90);
        g.bars = g.cats.map(function (c, i) {
          var bh = Math.max(0, (Math.abs(c.value) / max) * plot.h);
          return {
            x: c.x - bw / 2, y: plot.y + plot.h - bh, w: bw, h: bh,
            color: el.singleColor ? g.colors[0] : g.colors[i % g.colors.length]
          };
        });
      } else {
        g.points = g.cats.map(function (c, i) {
          return { x: c.x, y: plot.y + plot.h - (Math.abs(c.value) / max) * plot.h, color: g.colors[i % g.colors.length], value: c.value };
        });
      }
      return g;
    },

    /* ───────────── SVG preview for the editor canvas ───────────── */
    svg: function (el, w, h, theme) {
      var g = chart.layout(el, w, h, theme);
      var fs = g.fontSize;
      var out = [];
      out.push('<svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" ' +
        'preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" font-family="Noto Sans KR, sans-serif">');

      if (g.title) {
        out.push('<text x="' + (w / 2) + '" y="' + (fs + 8) + '" text-anchor="middle" font-size="' + (fs + 3) +
          '" font-weight="700" fill="' + g.ink + '">' + FD.esc(g.title) + '</text>');
      }
      var legendY = (g.title ? fs + 8 + 18 : fs + 6);
      if (g.hasLegend) {
        var lx = g.plot.x;
        g.labels.slice(0, 6).forEach(function (label, i) {
          var color = g.colors[i % g.colors.length];
          out.push('<rect x="' + lx + '" y="' + (legendY - fs * 0.8) + '" width="' + (fs * 0.8) + '" height="' + (fs * 0.8) +
            '" rx="2" fill="' + color + '"/>');
          out.push('<text x="' + (lx + fs * 1.1) + '" y="' + legendY + '" font-size="' + fs + '" fill="' + g.ink + '">' +
            FD.esc(label) + '</text>');
          lx += fs * 1.1 + label.length * fs * 0.62 + fs;
        });
      }

      if (g.type === 'pie') {
        var p = g.pie;
        if (p.slices.length === 1) {
          out.push('<circle cx="' + p.cx + '" cy="' + p.cy + '" r="' + p.r + '" fill="' + p.slices[0].color + '"/>');
        }
        p.slices.forEach(function (s) {
          var x0 = p.cx + Math.cos(s.a0) * p.r, y0 = p.cy + Math.sin(s.a0) * p.r;
          var x1 = p.cx + Math.cos(s.a1) * p.r, y1 = p.cy + Math.sin(s.a1) * p.r;
          var large = (s.a1 - s.a0) > Math.PI ? 1 : 0;
          out.push('<path d="M' + p.cx + ' ' + p.cy + ' L' + FD.round(x0, 2) + ' ' + FD.round(y0, 2) +
            ' A' + p.r + ' ' + p.r + ' 0 ' + large + ' 1 ' + FD.round(x1, 2) + ' ' + FD.round(y1, 2) + ' Z" fill="' +
            s.color + '" stroke="rgba(255,255,255,0.6)" stroke-width="1.5"/>');
          if (s.pct >= 6) {
            var mid = (s.a0 + s.a1) / 2;
            var lx2 = p.cx + Math.cos(mid) * p.r * 0.62, ly2 = p.cy + Math.sin(mid) * p.r * 0.62;
            out.push('<text x="' + FD.round(lx2, 1) + '" y="' + FD.round(ly2 + fs * 0.35, 1) + '" text-anchor="middle" font-size="' +
              (fs + 1) + '" font-weight="700" fill="#FFFFFF">' + Math.round(s.pct) + '%</text>');
          }
        });
        return out.join('') + '</svg>';
      }

      /* grid + y ticks */
      g.ticks.forEach(function (t) {
        out.push('<line x1="' + g.plot.x + '" y1="' + FD.round(t.y, 1) + '" x2="' + (g.plot.x + g.plot.w) +
          '" y2="' + FD.round(t.y, 1) + '" stroke="' + g.grid + '" stroke-width="1"/>');
        out.push('<text x="' + (g.plot.x - 8) + '" y="' + FD.round(t.y + fs * 0.35, 1) + '" text-anchor="end" font-size="' +
          (fs - 1) + '" fill="' + g.ink + '" opacity="0.75">' + formatTick(t.v) + '</text>');
      });

      if (g.type === 'bar') {
        g.bars.forEach(function (b) {
          out.push('<rect x="' + FD.round(b.x, 1) + '" y="' + FD.round(b.y, 1) + '" width="' + FD.round(b.w, 1) +
            '" height="' + FD.round(Math.max(1, b.h), 1) + '" rx="' + Math.min(6, b.w / 6) + '" fill="' + b.color + '"/>');
        });
      } else {
        var pts = g.points.map(function (p) { return FD.round(p.x, 1) + ',' + FD.round(p.y, 1); }).join(' ');
        out.push('<polyline points="' + pts + '" fill="none" stroke="' + g.colors[0] + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>');
        g.points.forEach(function (p) {
          out.push('<circle cx="' + FD.round(p.x, 1) + '" cy="' + FD.round(p.y, 1) + '" r="4.5" fill="#FFFFFF" stroke="' +
            p.color + '" stroke-width="3"/>');
        });
      }

      /* x labels */
      g.cats.forEach(function (c) {
        out.push('<text x="' + FD.round(c.x, 1) + '" y="' + (g.plot.y + g.plot.h + fs + 10) + '" text-anchor="middle" font-size="' +
          (fs - 1) + '" fill="' + g.ink + '" opacity="0.85">' + FD.esc(String(c.label).slice(0, 10)) + '</text>');
      });
      /* baseline */
      out.push('<line x1="' + g.plot.x + '" y1="' + (g.plot.y + g.plot.h) + '" x2="' + (g.plot.x + g.plot.w) + '" y2="' +
        (g.plot.y + g.plot.h) + '" stroke="' + g.ink + '" stroke-opacity="0.35" stroke-width="1.5"/>');

      return out.join('') + '</svg>';
    },

    /* ───────────── canvas painting (PNG / PDF) ───────────── */
    draw: function (ctx, el, w, h, theme) {
      var g = chart.layout(el, w, h, theme);
      var fs = g.fontSize;
      ctx.save();
      ctx.textBaseline = 'alphabetic';
      ctx.font = '400 ' + fs + 'px "Noto Sans KR", sans-serif';

      if (g.title) {
        ctx.fillStyle = g.ink;
        ctx.textAlign = 'center';
        ctx.font = '700 ' + (fs + 3) + 'px "Noto Sans KR", sans-serif';
        ctx.fillText(g.title, w / 2, fs + 8);
        ctx.font = '400 ' + fs + 'px "Noto Sans KR", sans-serif';
      }
      if (g.hasLegend) {
        var legendY = (g.title ? fs + 26 : fs + 6);
        var lx = g.plot.x;
        ctx.textAlign = 'left';
        g.labels.slice(0, 6).forEach(function (label, i) {
          ctx.fillStyle = g.colors[i % g.colors.length];
          ctx.fillRect(lx, legendY - fs * 0.75, fs * 0.8, fs * 0.8);
          ctx.fillStyle = g.ink;
          ctx.font = '400 ' + fs + 'px "Noto Sans KR", sans-serif';
          ctx.fillText(label, lx + fs * 1.1, legendY);
          lx += fs * 1.1 + ctx.measureText(label).width + fs;
        });
      }

      if (g.type === 'pie') {
        var p = g.pie;
        p.slices.forEach(function (s) {
          ctx.beginPath();
          ctx.moveTo(p.cx, p.cy);
          ctx.arc(p.cx, p.cy, p.r, s.a0, s.a1);
          ctx.closePath();
          ctx.fillStyle = s.color;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.6)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          if (s.pct >= 6) {
            var mid = (s.a0 + s.a1) / 2;
            ctx.fillStyle = '#FFFFFF';
            ctx.textAlign = 'center';
            ctx.font = '700 ' + (fs + 1) + 'px "Noto Sans KR", sans-serif';
            ctx.fillText(Math.round(s.pct) + '%', p.cx + Math.cos(mid) * p.r * 0.62,
              p.cy + Math.sin(mid) * p.r * 0.62 + fs * 0.35);
          }
        });
        ctx.restore();
        return;
      }

      ctx.textAlign = 'right';
      ctx.font = '400 ' + (fs - 1) + 'px "Noto Sans KR", sans-serif';
      g.ticks.forEach(function (t) {
        ctx.strokeStyle = g.grid;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(g.plot.x, t.y); ctx.lineTo(g.plot.x + g.plot.w, t.y); ctx.stroke();
        ctx.fillStyle = g.ink;
        ctx.globalAlpha = 0.75;
        ctx.fillText(formatTick(t.v), g.plot.x - 8, t.y + fs * 0.35);
        ctx.globalAlpha = 1;
      });

      if (g.type === 'bar') {
        g.bars.forEach(function (b) {
          ctx.fillStyle = b.color;
          var r = Math.min(6, b.w / 6);
          roundRect(ctx, b.x, b.y, b.w, Math.max(1, b.h), r);
          ctx.fill();
        });
      } else {
        ctx.strokeStyle = g.colors[0];
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        g.points.forEach(function (p, i) { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
        ctx.stroke();
        g.points.forEach(function (p) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 3;
          ctx.stroke();
        });
      }

      ctx.textAlign = 'center';
      ctx.font = '400 ' + (fs - 1) + 'px "Noto Sans KR", sans-serif';
      g.cats.forEach(function (c) {
        ctx.fillStyle = g.ink;
        ctx.globalAlpha = 0.85;
        ctx.fillText(String(c.label).slice(0, 10), c.x, g.plot.y + g.plot.h + fs + 10);
        ctx.globalAlpha = 1;
      });
      ctx.strokeStyle = g.ink;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(g.plot.x, g.plot.y + g.plot.h);
      ctx.lineTo(g.plot.x + g.plot.w, g.plot.y + g.plot.h);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    /* chart kind key for PptxGenJS */
    pptxType: function (el) {
      var t = el.chartType || 'bar';
      if (t === 'line') return 'line';
      if (t === 'pie') return 'pie';
      return 'bar';
    }
  };

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function formatTick(v) {
    if (Math.abs(v) >= 1000) return (Math.round(v / 100) / 10) + 'k';
    if (Math.abs(v) >= 10) return String(Math.round(v));
    return String(Math.round(v * 10) / 10);
  }

  FD.chart = chart;
})(window.FD);
