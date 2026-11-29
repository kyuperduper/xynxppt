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

  /* ---------- files ---------- */
  FD.downloadBlob = function (blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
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
    toastTimer = setTimeout(function () { el.hidden = true; }, 2400);
  };

  /* ---------- icons (custom svg, no emoji) ---------- */
  FD.icon = {
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 5.5h14M12 5.5V19M9 19h6"/></svg>',
    rect: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="5" width="17" height="14" rx="2"/></svg>',
    ellipse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.2"/></svg>',
    line: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 19 18 6"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4.4 4 3.2 2.6-2.1L20 17"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.8 12S6.2 6.5 12 6.5 21.2 12 21.2 12 17.8 17.5 12 17.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.4"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 5l16 14"/><path d="M9.2 7.1A9.6 9.6 0 0 1 12 6.5c5.8 0 9.2 5.5 9.2 5.5a16 16 0 0 1-3 3.5M6.4 9.2A15.7 15.7 0 0 0 2.8 12S6.2 17.5 12 17.5c1 0 1.9-.2 2.7-.4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
    unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6"/></svg>'
  };
  FD.iconFor = function (el) {
    if (!el) return '';
    if (el.type === 'text') return FD.icon.text;
    if (el.type === 'image') return FD.icon.image;
    if (el.type === 'line') return FD.icon.line;
    if (el.type === 'ellipse') return FD.icon.ellipse;
    return FD.icon.rect;
  };
})(window.FD);
