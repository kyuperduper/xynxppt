/* figdeck — small helpers, icons, toast */
window.FD = window.FD || {};
(function (FD) {
  'use strict';

  FD.uid = function (p) {
    return (p || '') + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
  };
  FD.clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  FD.round = function (v, p) { var m = Math.pow(10, p == null ? 2 : p); return Math.round(v * m) / m; };
  FD.clone = function (o) { return JSON.parse(JSON.stringify(o)); };
  FD.esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  FD.debounce = function (fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  };
  FD.lines = function (s) { return String(s == null ? '' : s).split('\n'); };

  /* ---------- colors ---------- */
  FD.normHex = function (c) {
    if (!c) return null;
    c = String(c).trim();
    if (c === 'none' || c === 'transparent') return null;
    if (/^#?[0-9a-f]{3}$/i.test(c)) {
      c = c.replace('#', '');
      return '#' + c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    }
    if (/^#?[0-9a-f]{6}$/i.test(c)) return '#' + c.replace('#', '');
    return c;
  };
  FD.hex6 = function (c) { var h = FD.normHex(c) || '#000000'; return h.slice(1).toUpperCase(); };
  FD.withAlpha = function (hex, opacity) {
    var h = FD.normHex(hex); if (!h) return 'transparent';
    var n = parseInt(h.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + opacity + ')';
  };
  FD.rgbaArray = function (hex, opacity) {
    var h = FD.normHex(hex) || '#000000';
    var n = parseInt(h.slice(1), 16);
    return [((n >> 16) & 255), ((n >> 8) & 255), (n & 255), opacity == null ? 1 : opacity];
  };

  /* css linear-gradient corner points for an angle (deg, 0 = to top, 90 = to right) */
  FD.gradientCss = function (el) {
    var g = el.gradient || {};
    return 'linear-gradient(' + (g.angle == null ? 90 : g.angle) + 'deg, ' +
      (FD.normHex(g.from) || '#6E5BFF') + ' 0%, ' + (FD.normHex(g.to) || '#2FBF8F') + ' 100%)';
  };
  FD.shadowCss = function (el) {
    var s = el.shadow || {};
    if (!s.on) return 'none';
    return (s.dx || 0) + 'px ' + (s.dy || 0) + 'px ' + (s.blur == null ? 18 : s.blur) + 'px ' +
      FD.withAlpha(s.color || '#000000', s.opacity == null ? 0.35 : s.opacity);
  };

  /* ---------- shape geometry (unit box 0..1) ---------- */
  FD.shapePoints = function (shape, w, h, adj) {
    switch (shape) {
      case 'rightArrow': {
        var headUnit = Number.isFinite(adj?.adj2) ? adj.adj2/100000 : .5;
        var head = FD.clamp(headUnit*(w && h ? Math.min(w,h)/w : 1),0,1);
        var shaft = FD.clamp(Number.isFinite(adj?.adj1) ? adj.adj1/100000 : .5,0,1);
        var top = (1-shaft)/2, bottom = 1-top;
        return [[0,top],[1-head,top],[1-head,0],[1,.5],[1-head,1],[1-head,bottom],[0,bottom]];
      }
      case 'triangle': return [[0.5, 0], [1, 1], [0, 1]];
      case 'diamond': return [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
      case 'pentagon': return [[0.5, 0], [0.98, 0.37], [0.81, 1], [0.19, 1], [0.02, 0.37]];
      case 'hexagon': return [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]];
      case 'star': {
        var pts = [];
        for (var i = 0; i < 10; i++) {
          var r = i % 2 === 0 ? 0.5 : 0.21;
          var a = -Math.PI / 2 + i * Math.PI / 5;
          pts.push([0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r]);
        }
        return pts;
      }
      default: return [[0, 0], [1, 0], [1, 1], [0, 1]];
    }
  };
  FD.clipPath = function (shape, w, h, adj) {
    if (!shape || shape === 'rect') return '';
    return 'polygon(' + FD.shapePoints(shape, w, h, adj).map(function (p) {
      return (FD.round(p[0] * 100, 2) + '% ' + FD.round(p[1] * 100, 2) + '%');
    }).join(',') + ')';
  };
  FD.isPolygon = function (el) {
    return el && el.type === 'rect' && el.shape && el.shape !== 'rect';
  };
  // Use the saved formatting only while its text matches. A global formatting
  // change must supersede the imported run's override of that property.
  FD.pptxRuns = function (el) {
    var rich = el.pptxRich;
    if (!rich || !rich.base || !Array.isArray(rich.runs) || el.bullet) return null;
    if (rich.runs.some(function(r){return !r || typeof r.text !== 'string' || !r.style;})) return null;
    if (rich.runs.map(function(r){return r.text;}).join('') !== el.text) return null;
    return rich.runs.map(function (r) {
      var style = {};
      ['color','fontFamily','fontSize','fontWeight','italic','letterSpacing'].forEach(function(k) {
        if (r.style[k] != null && (el[k] == null ? null : el[k]) === rich.base[k]) style[k] = r.style[k];
      });
      return {text:r.text, style:style};
    });
  };
  FD.pictureMask = function (el) {
    var m=el.pptxMask, sizes={M:3,L:3,C:7,Q:5,Z:1};
    return Array.isArray(m) && m.length>1 && m.length<=256 && m.every(function(op){
      return Array.isArray(op) && Object.hasOwn(sizes,op[0]) && op.length===sizes[op[0]] &&
        op.slice(1).every(function(n){return Number.isFinite(n) && Math.abs(n)<=8;});
    }) && m[0][0]==='M' && m[m.length-1][0]==='Z' ? m : null;
  };
  FD.cropRect = function(el) {
    var s = el.pptxCrop || {}, unit = 100000;
    function side(k) {var n = Number(s[k]); return Number.isFinite(n) ? n / unit : 0;}
    var l=side('l'), t=side('t'), w=1-l-side('r'), h=1-t-side('b');
    if (w <= 0 || h <= 0) return {x:0,y:0,w:1,h:1};
    return {x:-l/w,y:-t/h,w:1/w,h:1/h};
  };
  FD.hasText = function (el) {
    if (!el) return false;
    return el.type === 'text' || el.type === 'rect' || el.type === 'ellipse' || el.type === 'group';
  };
  /* containers hold children in local coordinates and move/resize as one */
  FD.isContainer = function (el) {
    if (!el) return false;
    return el.type === 'group' || el.type === 'frame' || el.type === 'instance';
  };
  FD.walk = function (el, fn, parent) {
    if (!el) return;
    fn(el, parent || null);
    (el.children || []).forEach(function (c) { FD.walk(c, fn, el); });
  };
  FD.walkSlide = function (slide, fn) {
    (slide.elements || []).forEach(function (e) { FD.walk(e, fn, null); });
  };

  /* ---------- files ---------- */
  FD.downloadBlob = function (blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
  };

  FD.readFileAsDataUrl = function (file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      r.readAsDataURL(file);
    });
  };

  FD.imageSize = function (src) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve({ w: img.width, h: img.height, img: img }); };
      img.onerror = function () { resolve({ w: 640, h: 360, img: null }); };
      img.src = src;
    });
  };

  /* ---------- toast ---------- */
  var toastTimer = null;
  FD.toast = function (msg, isErr) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast' + (isErr ? ' err' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  };

  /* ---------- icons (custom svg, no emoji) ---------- */
  var I = FD.icon = {
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 5.5h14M12 5.5V19M9 19h6"/></svg>',
    rect: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="14" rx="2"/></svg>',
    ellipse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.2"/></svg>',
    line: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 19 18 6"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4.4 4 3.2 2.6-2.1L20 17"/></svg>',
    triangle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M12 4.5 20.5 19.5H3.5z"/></svg>',
    diamond: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M12 3.5 20.5 12 12 20.5 3.5 12z"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.6l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.9l6-.8z"/></svg>',
    table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="5" width="17" height="14" rx="1.8"/><path d="M3.5 9.6h17M3.5 14.5h17M9.5 9.6V19M15 9.6V19"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 19.5V13M9.3 19.5V7.5M14.6 19.5v-5M20 19.5V4.5"/></svg>',
    group: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3" y="4" width="9" height="7" rx="1.2"/><rect x="9" y="12" width="12" height="8" rx="1.2"/><path d="M3 14.5v5h4M21 9.5v-4h-4" stroke-dasharray="2 2"/></svg>',
    ungroup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2.5" y="3.5" width="8" height="6.5" rx="1.2"/><rect x="12.5" y="13.5" width="9" height="7" rx="1.2"/><path d="M15 7.5h4v4M9 16.5H5v-4"/></svg>',
    png: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="12" rx="2"/><circle cx="8.5" cy="8.5" r="1.3"/><path d="M4 13.5l4.6-3.8 3.4 2.7 2.4-2L20 13"/><path d="M12 17v4M9.6 19.4 12 21.8l2.4-2.4"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M6 3.5h7.5L18 8v12.5H6z"/><path d="M13.5 3.5V8H18"/><path d="M8.8 12h6.4M8.8 15h6.4M8.8 18h4"/></svg>',
    frame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M7 3v18M17 3v18M3 7h18M3 17h18" stroke-dasharray="2.4 2.2"/></svg>',
    instance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.4 20.6 12 12 20.6 3.4 12z"/><path d="M12 7.6 16.4 12 12 16.4 7.6 12z" opacity=".55"/></svg>',
    notes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M7 9h6M7 12.5h10M7 16h7"/></svg>',
    layout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="4.5" width="17" height="15" rx="1.8"/><path d="M3.5 9h17M11 9v10.5"/></svg>',
    bullet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 7h11M9 12h11M9 17h11"/><circle cx="4.8" cy="7" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="17" r="1.1" fill="currentColor" stroke="none"/></svg>',
    shadow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="3.5" width="12" height="12" rx="1.6"/><path d="M8 20.5h11.5V9" stroke-dasharray="2.5 2.5"/></svg>',
    gradient: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="4.5" width="17" height="15" rx="1.8"/><path d="M3.5 16.5 20.5 6.5"/></svg>',
    drive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M9.6 4h4.8l5.1 8.9H14.7z"/><path d="M9.6 4 4.5 12.9 7 17.3l5.1-8.9z"/><path d="M7 17.3h10.2L19.5 12.9H9.3z"/></svg>',
    slides: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="11" rx="1.8"/><path d="M12 15.5V20M8.5 20h7"/><path d="M7 8.4h5.4M7 11.4h3.2"/></svg>',
    powerpoint: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="12.5" rx="1.8"/><path d="M10.4 7.4v5.4M10.4 7.4h2a1.8 1.8 0 0 1 0 3.6h-2"/><path d="M9 20h6M12 16.5V20"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.8 12S6.2 6.5 12 6.5 21.2 12 21.2 12 17.8 17.5 12 17.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.4"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 5l16 14"/><path d="M9.2 7.1A9.6 9.6 0 0 1 12 6.5c5.8 0 9.2 5.5 9.2 5.5a16 16 0 0 1-3 3.5M6.4 9.2A15.7 15.7 0 0 0 2.8 12S6.2 17.5 12 17.5c1 0 1.9-.2 2.7-.4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
    unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6"/></svg>',
    caret: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    cloudUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 18.5a4 4 0 0 1-.4-8A5.5 5.5 0 0 1 17.3 9a3.8 3.8 0 0 1 .7 7.5"/><path d="M12 13v7M9.6 15.4 12 13l2.4 2.4"/></svg>',
    cloudDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 14.5a4 4 0 0 1-.4-8A5.5 5.5 0 0 1 17.3 5a3.8 3.8 0 0 1 .7 7.5"/><path d="M12 11v8M9.6 16.6 12 19l2.4-2.4"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  FD.iconFor = function (el) {
    if (!el) return '';
    if (el.type === 'group') return I.group;
    if (el.type === 'frame') return I.frame;
    if (el.type === 'instance') return I.instance;
    if (el.type === 'table') return I.table;
    if (el.type === 'chart') return I.chart;
    if (el.type === 'text') return I.text;
    if (el.type === 'image') return I.image;
    if (el.type === 'line') return I.line;
    if (el.type === 'ellipse') return I.ellipse;
    if (el.type === 'rect' && el.shape && I[el.shape]) return I[el.shape];
    return I.rect;
  };
})(window.FD);
