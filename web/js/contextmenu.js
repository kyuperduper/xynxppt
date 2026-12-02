/* figdeck — Figma-style right-click menus for canvas, elements, layers, slides, components */
(function (FD) {
  'use strict';

  var I = {
    cut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="17.5" r="2.6"/><circle cx="17.5" cy="17.5" r="2.6"/><path d="M8.4 15.4 17 4M15.6 15.4 7 4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5h-9a2 2 0 0 0-2 2v9"/></svg>',
    paste: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M9 4.5h6v2.5H9z"/><path d="M8 5.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 20.5h12a1.5 1.5 0 0 0 1.5-1.5V7A1.5 1.5 0 0 0 18 5.5h-2"/><path d="M12 11v6M9.5 14.5 12 17l2.5-2.5"/></svg>',
    style: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M14.5 3.8 20.2 9.5 11 18.7H5.3v-5.4z"/><path d="M4 21h16"/></svg>',
    styleIn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M14.5 3.8 20.2 9.5 11 18.7H5.3v-5.4z"/><path d="M4 21h9"/></svg>',
    dup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="3.5" width="9" height="9" rx="1.6"/><rect x="11" y="11" width="9.5" height="9.5" rx="1.8"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5 7.5 20h9l1-13.5"/></svg>',
    front: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="3.5" width="11" height="11" rx="1.6"/><path d="M15.5 9.5h5v11h-11v-5" opacity=".55"/></svg>',
    forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5M12 5l-5 5M12 5l5 5"/></svg>',
    backward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v15M12 19l-5-5M12 19l5-5"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="9.5" y="9.5" width="11" height="11" rx="1.6"/><path d="M3.5 14.5v-11h11" opacity=".55"/></svg>',
    group: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.2"/><rect x="13" y="13" width="7.5" height="7.5" rx="1.2"/><path d="M3.5 14v6.5H10M20.5 10V3.5H14" stroke-dasharray="2 2"/></svg>',
    ungroup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2.5" y="3.5" width="8" height="6.5" rx="1.2"/><rect x="12.5" y="13.5" width="9" height="7" rx="1.2"/><path d="M15 7.5h4v4M9 16.5H5v-4"/></svg>',
    frame: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M7 3v18M17 3v18M3 7h18M3 17h18" stroke-dasharray="2.4 2.2"/></svg>',
    component: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 2.6 15 7l-3 4.4L9 7z"/><path d="M12 21.4 9 17l3-4.4 3 4.4z"/><path d="M2.6 12 7 9l4.4 3-4.4 3z"/><path d="M21.4 12 17 15l-4.4-3L17 9z"/></svg>',
    instance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 3.4 20.6 12 12 20.6 3.4 12z"/><path d="M12 7.6 16.4 12 12 16.4 7.6 12z" opacity=".55"/></svg>',
    detach: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 15 4.5 19.5M14.5 9.5 19 5M8 4.5l2 2M16 20.5l-1.5-2M4.5 9l2 .7M20.5 16l-2 .7"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" stroke-linecap="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
    unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M2.8 12S6.2 6.5 12 6.5 21.2 12 21.2 12 17.8 17.5 12 17.5 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.4"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 5l16 14"/><path d="M9.2 7.1A9.6 9.6 0 0 1 12 6.5c5.8 0 9.2 5.5 9.2 5.5a16 16 0 0 1-3 3.5M6.4 9.2A15.7 15.7 0 0 0 2.8 12S6.2 17.5 12 17.5c1 0 1.9-.2 2.7-.4"/></svg>',
    clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 3v18M17 3v18M3 7h18M3 17h18"/><path d="M9.5 9.5h5v5h-5z" opacity=".6"/></svg>',
    alignLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4v16"/><rect x="7.5" y="7" width="10" height="4" rx="1"/><rect x="7.5" y="14" width="6" height="4" rx="1"/></svg>',
    alignCenterH: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 4v16"/><rect x="6" y="6.5" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/></svg>',
    alignRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M20 4v16"/><rect x="6.5" y="7" width="10" height="4" rx="1"/><rect x="10.5" y="14" width="6" height="4" rx="1"/></svg>',
    alignTop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4h16"/><rect x="7" y="7.5" width="4" height="10" rx="1"/><rect x="14" y="7.5" width="4" height="6" rx="1"/></svg>',
    alignCenterV: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 12h16"/><rect x="6.5" y="6" width="4" height="12" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/></svg>',
    alignBottom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 20h16"/><rect x="7" y="6.5" width="4" height="10" rx="1"/><rect x="14" y="10.5" width="4" height="6" rx="1"/></svg>',
    distH: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3.5 4v16M20.5 4v16"/><rect x="8" y="6.5" width="3" height="11" rx="1"/><rect x="14" y="6.5" width="3" height="11" rx="1"/></svg>',
    distV: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 3.5h16M4 20.5h16"/><rect x="6.5" y="8" width="11" height="3" rx="1"/><rect x="6.5" y="14" width="11" height="3" rx="1"/></svg>',
    align: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 12h16"/><rect x="6" y="4.5" width="4" height="5" rx="1"/><rect x="13.5" y="14.5" width="4" height="5" rx="1"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4.4 4 3.2 2.6-2.1L20 17"/></svg>',
    slide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="12" rx="1.8"/><path d="M12 16.5V21M8.5 21h7"/></svg>',
    slidePlus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4.5" width="15" height="12" rx="1.8"/><path d="M10 16.5V21M7 21h6"/><path d="M20 8v6M17 11h6" stroke-linecap="round"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7.5" height="7" rx="1.3"/><rect x="13" y="3.5" width="7.5" height="7" rx="1.3"/><rect x="3.5" y="13.5" width="7.5" height="7" rx="1.3"/><rect x="13" y="13.5" width="7.5" height="7" rx="1.3"/></svg>',
    focus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="13" rx="1.6"/></svg>',
    fit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4.5h5M20 9V4.5h-5M4 15v4.5h5M20 15v4.5h-5"/></svg>',
    selectAll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V4.5h4M16 4.5h4V8M20 16v3.5h-4M8 19.5H4V16"/><path d="M9 9.5h6v5H9z" opacity=".6"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h9a5 5 0 0 1 0 10H8"/><path d="M7.5 5.5 4 9l3.5 3.5"/></svg>',
    redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 9h-9a5 5 0 0 0 0 10h5"/><path d="M16.5 5.5 20 9l-3.5 3.5"/></svg>',
    layout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="4.5" width="17" height="15" rx="1.8"/><path d="M3.5 9h17M11 9v10.5"/></svg>',
    rename: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M13.5 6.5 17.5 10.5"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    pptx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="12.5" rx="1.8"/><path d="M9.6 7.2v5.6M9.6 7.2h2.1a1.9 1.9 0 0 1 0 3.8H9.6"/><path d="M8 20h8M12 16.5V20"/></svg>',
    pptxSave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M6 3.5h7.5L18 8v5"/><path d="M13.5 3.5V8H18"/><path d="M6 3.5v17h5"/><path d="M15.5 13.5v7M12.8 17.8 15.5 20.5l2.7-2.7"/></svg>',
    pptxIn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="M6 3.5h7.5L18 8v5"/><path d="M13.5 3.5V8H18"/><path d="M6 3.5v17h5"/><path d="M15.5 20.5v-7M12.8 16.2 15.5 13.5l2.7 2.7"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17.5 19 7"/></svg>'
  };

  var menuEl = null;
  var subEl = null;
  var state = { open: false, point: null, slideId: null, items: [], focus: -1 };

  function clamped(v, a, b) { return Math.min(b, Math.max(a, v)); }

  function place(box, x, y) {
    var pad = 8;
    var vw = window.innerWidth, vh = window.innerHeight;
    box.style.visibility = 'hidden';
    box.style.left = '0px';
    box.style.top = '0px';
    var w = box.offsetWidth, h = box.offsetHeight;
    var left = x, top = y;
    var flippedX = false, flippedY = false;
    if (left + w + pad > vw) { left = x - w; flippedX = true; }
    if (top + h + pad > vh) { top = y - h; flippedY = true; }
    left = clamped(left, pad, Math.max(pad, vw - w - pad));
    top = clamped(top, pad, Math.max(pad, vh - h - pad));
    box.style.left = left + 'px';
    box.style.top = top + 'px';
    box.style.visibility = 'visible';
    return { left: left, top: top, w: w, h: h, flippedX: flippedX, flippedY: flippedY };
  }

  function buildRow(item, index, inSub) {
    if (item.sep) {
      var sep = document.createElement('div');
      sep.className = 'ctx-sep';
      return sep;
    }
    if (item.header) {
      var hd = document.createElement('div');
      hd.className = 'ctx-header';
      hd.textContent = item.header;
      return hd;
    }
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctx-item' + (item.danger ? ' danger' : '') + (item.disabled ? ' disabled' : '');
    b.dataset.ctxIndex = String(index);
    if (item.id) b.dataset.testid = 'ctx-' + item.id;
    b.setAttribute('role', 'menuitem');
    if (item.disabled) b.setAttribute('aria-disabled', 'true');

    var ico = document.createElement('span');
    ico.className = 'c-ico';
    ico.innerHTML = item.icon && I[item.icon] ? I[item.icon] : (item.checked ? I.check : '');
    b.appendChild(ico);

    var label = document.createElement('span');
    label.className = 'c-label';
    label.textContent = item.label;
    b.appendChild(label);

    if (item.submenu) {
      var arrow = document.createElement('span');
      arrow.className = 'c-arrow';
      arrow.innerHTML = I.arrowRight;
      b.appendChild(arrow);
    } else if (item.shortcut) {
      var kbd = document.createElement('span');
      kbd.className = 'kbd';
      kbd.textContent = item.shortcut;
      b.appendChild(kbd);
    }

    if (item.submenu) {
      b.addEventListener('mouseenter', function () { openSub(b, item.submenu); });
      b.addEventListener('click', function (e) { e.preventDefault(); openSub(b, item.submenu); });
    } else {
      if (!inSub) b.addEventListener('mouseenter', function () { closeSub(); });
      b.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (item.disabled) return;
        var run = item.run;
        window.FD.contextMenu.close();
        if (typeof run === 'function') run();
      });
    }
    return b;
  }

  function render(items) {
    if (!menuEl) {
      menuEl = document.createElement('div');
      menuEl.id = 'context-menu';
      menuEl.className = 'ctx-menu';
      menuEl.dataset.testid = 'context-menu';
      menuEl.setAttribute('role', 'menu');
      document.body.appendChild(menuEl);
    }
    menuEl.innerHTML = '';
    var runnable = [];
    items.forEach(function (item, i) {
      menuEl.appendChild(buildRow(item, i));
      if (!item.sep && !item.header && !item.disabled) runnable.push(i);
    });
    state.focus = -1;
    state.runnable = runnable;
    return menuEl;
  }

  function openSub(anchor, items) {
    closeSub();
    subEl = document.createElement('div');
    subEl.className = 'ctx-menu ctx-sub';
    subEl.dataset.testid = 'context-submenu';
    subEl.setAttribute('role', 'menu');
    document.body.appendChild(subEl);
    items.forEach(function (item, i) { subEl.appendChild(buildRow(item, i, true)); });
    var r = anchor.getBoundingClientRect();
    var box = place(subEl, r.right + 4, r.top - 4);
    if (box.flippedX) {
      subEl.style.left = clamped(r.left - box.w - 4, 8, window.innerWidth - box.w - 8) + 'px';
    }
    /* keep the submenu within the vertical viewport */
    var top = parseFloat(subEl.style.top);
    if (top + box.h + 8 > window.innerHeight) {
      subEl.style.top = clamped(window.innerHeight - box.h - 8, 8, window.innerHeight) + 'px';
    }
    anchor.classList.add('sub-open');
  }

  function closeSub() {
    if (subEl && subEl.parentNode) subEl.parentNode.removeChild(subEl);
    subEl = null;
    if (menuEl) menuEl.querySelectorAll('.sub-open').forEach(function (n) { n.classList.remove('sub-open'); });
  }

  function focusItem(dir) {
    if (!menuEl) return;
    var rows = Array.prototype.slice.call(menuEl.querySelectorAll('.ctx-item:not(.disabled)'));
    if (!rows.length) return;
    var at = rows.indexOf(document.activeElement);
    at = at < 0 ? (dir > 0 ? -1 : 0) : at;
    var next = clamped(at + dir, 0, rows.length - 1);
    rows[next].focus();
  }

  var api = {
    open: function (x, y, items, opts) {
      opts = opts || {};
      this.close();
      state.point = opts.point || null;
      state.slideId = opts.slideId || FD.state.currentSlideId;
      state.items = items;
      var box = render(items);
      place(box, x, y);
      state.open = true;
      document.body.classList.add('ctx-open');
      return box;
    },
    close: function () {
      closeSub();
      if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
      menuEl = null;
      state.open = false;
      state.items = [];
      state.point = null;
      document.body.classList.remove('ctx-open');
    },
    isOpen: function () { return !!(state.open && menuEl); },
    point: function () { return state.point; },
    box: function () { return menuEl ? menuEl.getBoundingClientRect() : null; },
    items: function () { return state.items; },
    labels: function () {
      return state.items.filter(function (i) { return !i.sep && !i.header && !i.submenu; })
        .map(function (i) { return i.label; });
    },
    findItem: function (id) {
      return state.items.filter(function (i) { return i.id === id; })[0] || null;
    },

    /* ───────────── canvas: element(s) or empty area ───────────── */
    openForCanvas: function (x, y, point) {
      if (FD.state.selection.length) return this.openForSelection(x, y, point);
      var clip = FD.actions.hasElementClipboard();
      var mode = FD.state.mode;
      this.open(x, y, [
        { id: 'paste', label: '여기에 붙여넣기', shortcut: 'Ctrl+V', icon: 'paste', disabled: !clip && !FD.actions.parseSlidePayload(FD.actions.readSlideBuffer()), run: function () { FD.actions.paste(point); } },
        { id: 'select-all', label: '모두 선택', shortcut: 'Ctrl+A', icon: 'selectAll', run: function () { FD.actions.selectAll(); } },
        { sep: true },
        { id: 'copy-image', label: '슬라이드 이미지로 복사', shortcut: 'Ctrl+Shift+C', icon: 'image', run: function () { FD.actions.copySlideImage(); } },
        { id: 'copy-slides', label: '이 슬라이드 복사', shortcut: 'Ctrl+C', icon: 'copy', run: function () { FD.actions.copySlides([state.slideId]); } },
        { sep: true },
        { id: 'toggle-view', label: mode === 'focus' ? '그리드 뷰로 전환' : '포커스 뷰로 전환', shortcut: 'G', icon: mode === 'focus' ? 'grid' : 'focus', run: function () { FD.view.setMode(mode === 'focus' ? 'grid' : 'focus'); } },
        { id: 'fit', label: '화면에 맞춤', shortcut: 'Ctrl+0', icon: 'fit', run: function () { FD.view.fit(); } },
        { id: 'zoom-100', label: '100%로 보기', run: function () { FD.view.setZoom(1); } },
        { sep: true },
        { id: 'add-slide', label: '새 슬라이드 추가', icon: 'slidePlus', run: function () { FD.model.addSlide(FD.state.currentSlideId); FD.view.render(); FD.view.fit(); } },
        { id: 'layouts', label: '레이아웃으로 추가', icon: 'layout', submenu: FD.layoutPresets.map(function (p) {
          return { id: 'layout-' + p.id, label: p.label, run: function () { FD.model.addSlide(FD.state.currentSlideId, p.id); FD.view.render(); FD.view.fit(); } };
        }) },
        { sep: true },
        { id: 'undo', label: '실행 취소', shortcut: 'Ctrl+Z', icon: 'undo', run: function () { FD.model.undo(); FD.view.render(); } },
        { id: 'redo', label: '다시 실행', shortcut: 'Ctrl+Shift+Z', icon: 'redo', run: function () { FD.model.redo(); FD.view.render(); } }
      ], { point: point, slideId: FD.state.currentSlideId });
    },

    openForSelection: function (x, y, point) {
      var sel = FD.model.selectedEls();
      if (!sel.length) return this.openForCanvas(x, y, point);
      var one = sel.length === 1 ? sel[0] : null;
      var clip = FD.actions.hasElementClipboard();
      var allLocked = sel.every(function (e) { return e.locked; });
      var allHidden = sel.every(function (e) { return e.visible === false; });
      var items = [];
      var push = function (o) { items.push(o); };

      push({ id: 'cut', label: '잘라내기', shortcut: 'Ctrl+X', icon: 'cut', run: function () { FD.actions.cut(); } });
      push({ id: 'copy', label: sel.length > 1 ? '복사 (' + sel.length + '개)' : '복사', shortcut: 'Ctrl+C', icon: 'copy', run: function () { FD.actions.copy(); } });
      push({ id: 'paste', label: '붙여넣기', shortcut: 'Ctrl+V', icon: 'paste', disabled: !clip, run: function () { FD.actions.paste(point); } });
      push({ id: 'style-copy', label: '스타일 복사', shortcut: 'Ctrl+Alt+C', icon: 'style', run: function () { FD.actions.styleCopy(); } });
      push({ id: 'style-paste', label: '스타일 붙여넣기', shortcut: 'Ctrl+Alt+V', icon: 'styleIn', disabled: !FD.styles.copied, run: function () { FD.actions.stylePaste(); } });
      push({ id: 'duplicate', label: '복제', shortcut: 'Ctrl+D', icon: 'dup', run: function () { FD.actions.duplicate(); } });
      push({ id: 'delete', label: '삭제', shortcut: 'Delete', icon: 'trash', danger: true, run: function () { FD.actions.remove(); } });

      push({ sep: true });
      push({ id: 'front', label: '맨 앞으로', shortcut: ']', icon: 'front', run: function () { FD.actions.arrange('front'); } });
      push({ id: 'forward', label: '한 단계 앞으로', shortcut: 'Ctrl+]', icon: 'forward', run: function () { FD.actions.arrange('forward'); } });
      push({ id: 'backward', label: '한 단계 뒤로', shortcut: 'Ctrl+[', icon: 'backward', run: function () { FD.actions.arrange('backward'); } });
      push({ id: 'back', label: '맨 뒤로', shortcut: '[', icon: 'back', run: function () { FD.actions.arrange('back'); } });

      push({ sep: true });
      if (sel.length > 1) {
        push({ id: 'group', label: '그룹화', shortcut: 'Ctrl+G', icon: 'group', run: function () { FD.actions.group(); } });
      }
      if (one && (one.type === 'group' || one.type === 'frame')) {
        push({ id: 'ungroup', label: one.type === 'frame' ? '프레임 해제' : '그룹 해제', shortcut: 'Ctrl+Shift+G', icon: 'ungroup', run: function () { FD.actions.ungroup(); } });
      }
      if (!(one && one.type === 'frame')) {
        push({ id: 'frame', label: '프레임으로 감싸기', shortcut: 'Ctrl+Alt+G', icon: 'frame', run: function () { FD.actions.frame(); } });
      }
      if (one && one.type === 'frame') {
        push({ id: 'clip', label: one.clipContent === false ? '내용 자르기 켜기' : '내용 자르기 끄기', icon: 'clip', run: function () {
          FD.model.tx(function () { one.clipContent = one.clipContent === false; });
          FD.view.render();
        } });
      }
      if (one && !one.isMaster && one.type !== 'instance') {
        push({ id: 'component', label: '컴포넌트로 등록', shortcut: 'Ctrl+Alt+K', icon: 'component', run: function () { FD.actions.component(); } });
      }
      if (one && one.isMaster && one.componentId) {
        push({ id: 'add-instance', label: '인스턴스 추가', icon: 'instance', run: function () { FD.actions.instance(one.componentId); } });
        push({ id: 'go-master', label: '마스터로 이동', icon: 'target', run: function () { FD.components.goToMaster(one.componentId); } });
      } else if (one && one.type === 'instance' && one.componentId) {
        push({ id: 'detach', label: '인스턴스 분리', icon: 'detach', run: function () { FD.actions.detach(); } });
        push({ id: 'go-master', label: '마스터로 이동', icon: 'target', run: function () { FD.components.goToMaster(one.componentId); } });
      } else if (one && one.componentId) {
        push({ id: 'go-master', label: '마스터로 이동', icon: 'target', run: function () { FD.components.goToMaster(one.componentId); } });
      }

      if (sel.length > 1) {
        push({ sep: true });
        push({ id: 'align', label: '정렬', icon: 'align', submenu: [
          { id: 'align-left', label: '왼쪽 정렬', icon: 'alignLeft', run: function () { FD.actions.align('left'); } },
          { id: 'align-hcenter', label: '가운데 정렬', icon: 'alignCenterH', run: function () { FD.actions.align('hcenter'); } },
          { id: 'align-right', label: '오른쪽 정렬', icon: 'alignRight', run: function () { FD.actions.align('right'); } },
          { sep: true },
          { id: 'align-top', label: '위쪽 정렬', icon: 'alignTop', run: function () { FD.actions.align('top'); } },
          { id: 'align-vcenter', label: '중간 정렬', icon: 'alignCenterV', run: function () { FD.actions.align('vcenter'); } },
          { id: 'align-bottom', label: '아래쪽 정렬', icon: 'alignBottom', run: function () { FD.actions.align('bottom'); } },
          { sep: true },
          { id: 'dist-h', label: '가로 간격 균등', icon: 'distH', run: function () { FD.actions.align('distribute-h'); } },
          { id: 'dist-v', label: '세로 간격 균등', icon: 'distV', run: function () { FD.actions.align('distribute-v'); } }
        ] });
      }

      push({ sep: true });
      push({ id: 'lock', label: allLocked ? '잠금 해제' : '잠금', shortcut: 'Ctrl+Shift+L', icon: allLocked ? 'unlock' : 'lock', run: function () { FD.actions.toggleLock(); } });
      push({ id: 'hide', label: allHidden ? '표시' : '숨기기', shortcut: 'Ctrl+Shift+H', icon: allHidden ? 'eye' : 'eyeOff', run: function () { FD.actions.toggleHidden(); } });

      return this.open(x, y, items, { point: point, slideId: FD.state.currentSlideId });
    },

    /* ───────────── layer row ───────────── */
    openForLayer: function (elId, x, y) {
      var loc = FD.model.locate(elId);
      if (!loc) return null;
      var inSel = FD.state.selection.indexOf(elId) >= 0;
      if (!inSel) FD.model.select([elId], loc.slide.id);
      else if (loc.slide.id !== FD.state.currentSlideId) FD.model.select(FD.state.selection.slice(), loc.slide.id);
      return this.openForSelection(x, y);
    },

    /* ───────────── slide thumbnail / grid cell ───────────── */
    openForSlide: function (slideId, x, y) {
      var ids = FD.state.slideSelection.slice();
      if (ids.indexOf(slideId) < 0) {
        FD.model.setSlideSelection([slideId], slideId);
        ids = [slideId];
      } else if (FD.state.currentSlideId !== slideId) {
        FD.state.currentSlideId = slideId;
        FD.bus.emit('slide');
      }
      var n = ids.length;
      var idx = FD.model.indexOfSlide(slideId);
      var slide = FD.model.slide(slideId);
      var items = [
        { header: n > 1 ? n + '장 선택됨' : (slide ? (slide.name || '슬라이드') : '') },
        { id: 'new-slide', label: '새 슬라이드 추가', icon: 'slidePlus', run: function () { FD.model.addSlide(slideId); FD.view.render(); FD.view.fit(); } },
        { id: 'dup', label: n > 1 ? n + '장 복제' : '슬라이드 복제', shortcut: 'Ctrl+D', icon: 'dup', run: function () { FD.actions.duplicateSlides(ids); } },
        { id: 'del', label: n > 1 ? n + '장 삭제' : '슬라이드 삭제', shortcut: 'Delete', icon: 'trash', danger: true, run: function () { FD.actions.deleteSlides(ids); } },
        { sep: true },
        { id: 'copy-slides', label: n > 1 ? '선택 슬라이드 복사' : '슬라이드 복사', shortcut: 'Ctrl+C', icon: 'copy', run: function () { FD.actions.copySlides(ids); } },
        { id: 'paste-slides', label: '슬라이드 붙여넣기', shortcut: 'Ctrl+V', icon: 'paste', run: function () { FD.actions.pasteSlides(); } },
        { sep: true },
        { id: 'copy-image', label: '이미지로 복사 (PNG)', shortcut: 'Ctrl+Shift+C', icon: 'image', run: function () { FD.actions.copySlideImage(slideId); } },
        { id: 'export-png', label: 'PNG 파일로 저장', run: function () {
          FD.raster.pngBlob(slide, 2).then(function (r) {
            FD.downloadBlob(r.blob, FD.exporter.safeName(FD.model.doc.title) + '-slide-' + (idx + 1) + '.png');
            FD.toast('PNG 저장 완료');
          });
        } },
        { sep: true }
      ];
      /* 한 장만 PowerPoint 왕복 — 원본 패스스루가 살아 있는 장은 SmartArt·서식까지 그대로 나갑니다 */
      if (n === 1 && slide) {
        var io = function (name) {
          return function () {
            if (FD.slideActions && FD.slideActions[name]) FD.slideActions[name](slideId);
            else FD.toast('이 브라우저에서는 슬라이드 PowerPoint 기능을 쓸 수 없습니다', true);
          };
        };
        items.push({ id: 'pptx-edit', label: 'PowerPoint에서 이 슬라이드 편집', icon: 'pptx', run: io('editInPowerPoint') });
        items.push({ id: 'pptx-export', label: '이 슬라이드만 .pptx 내보내기', icon: 'pptxSave', run: io('exportOne') });
        items.push({ id: 'pptx-replace', label: '이 슬라이드 교체 (.pptx)', icon: 'pptxIn', run: io('pickReplace') });
        items.push({ sep: true });
      }
      items.push(
        { id: 'up', label: '위로 이동', disabled: idx <= 0, run: function () { FD.actions.moveSlides(ids, -1); } },
        { id: 'down', label: '아래로 이동', disabled: idx >= FD.model.doc.slides.length - n, run: function () { FD.actions.moveSlides(ids, 1); } },
        { sep: true }
      );
      if (n === 1 && slide) {
        items.push({ id: 'select-all', label: '이 슬라이드 요소 모두 선택', icon: 'selectAll', run: function () {
          FD.model.setCurrentSlide(slideId);
          FD.actions.selectAll();
          FD.view.render();
        } });
        items.push({ id: 'wrap-frame', label: '모든 요소를 프레임으로', icon: 'frame', run: function () {
          FD.model.setCurrentSlide(slideId);
          FD.actions.selectAll();
          FD.actions.frame();
        } });
        items.push({ id: 'group-all', label: '모든 요소 그룹화', icon: 'group', run: function () {
          FD.model.setCurrentSlide(slideId);
          FD.actions.selectAll();
          FD.actions.group();
        } });
        items.push({ sep: true });
        var locked = (slide.elements || []).length > 0 && slide.elements.every(function (e) { return e.locked; });
        var hidden = (slide.elements || []).length > 0 && slide.elements.every(function (e) { return e.visible === false; });
        items.push({ id: 'lock-all', label: locked ? '모든 요소 잠금 해제' : '모든 요소 잠금', icon: locked ? 'unlock' : 'lock', run: function () {
          FD.model.setCurrentSlide(slideId);
          FD.actions.selectAll();
          FD.actions.toggleLock();
        } });
        items.push({ id: 'hide-all', label: hidden ? '모든 요소 표시' : '모든 요소 숨김', icon: hidden ? 'eye' : 'eyeOff', run: function () {
          FD.model.setCurrentSlide(slideId);
          FD.actions.selectAll();
          FD.actions.toggleHidden();
        } });
      }
      return this.open(x, y, items, { slideId: slideId });
    },

    /* ───────────── component row ───────────── */
    openForComponent: function (compId, x, y) {
      var comp = FD.components.byId(compId);
      if (!comp) return null;
      var used = FD.components.instancesOf(compId).length;
      return this.open(x, y, [
        { header: comp.name + (used ? ' · 인스턴스 ' + used + '개' : '') },
        { id: 'instance', label: '인스턴스 배치', icon: 'instance', run: function () { FD.actions.instance(compId); } },
        { id: 'go-master', label: '마스터로 이동', icon: 'target', run: function () { FD.components.goToMaster(compId); } },
        { sep: true },
        { id: 'rename', label: '이름 바꾸기', icon: 'rename', run: function () {
          var name = window.prompt('컴포넌트 이름', comp.name);
          if (name) FD.components.rename(compId, name);
        } },
        { id: 'remove', label: '컴포넌트 삭제', icon: 'trash', danger: true, run: function () { FD.components.remove(compId); } }
      ]);
    }
  };

  FD.contextMenu = api;
  FD.menuIcons = I;

  /* ───────────── global wiring ───────────── */
  function outerNode(target) {
    var node = target && target.closest ? target.closest('.el') : null;
    while (node && node.parentElement) {
      var parent = node.parentElement.closest ? node.parentElement.closest('.el') : null;
      if (!parent) break;
      node = parent;
    }
    return node && node.dataset && node.dataset.el ? node : null;
  }

  function onContextMenu(e) {
    if (e.target.closest && e.target.closest('#context-menu, .ctx-sub')) return;
    var t = e.target;

    var slideItem = t.closest ? t.closest('.slide-item') : null;
    if (slideItem) {
      e.preventDefault();
      api.openForSlide(slideItem.dataset.slide, e.clientX, e.clientY);
      return;
    }
    var cell = t.closest ? t.closest('.slide-cell') : null;
    if (cell) {
      e.preventDefault();
      api.openForSlide(cell.dataset.slide, e.clientX, e.clientY);
      return;
    }
    var layerRow = t.closest ? t.closest('.layer-row') : null;
    if (layerRow && layerRow.dataset.el) {
      e.preventDefault();
      api.openForLayer(layerRow.dataset.el, e.clientX, e.clientY);
      return;
    }
    var compRow = t.closest ? t.closest('.component-row') : null;
    if (compRow && compRow.dataset.comp) {
      e.preventDefault();
      api.openForComponent(compRow.dataset.comp, e.clientX, e.clientY);
      return;
    }
    var canvas = t.closest ? t.closest('.slide-canvas') : null;
    if (canvas && !canvas.classList.contains('thumb-canvas')) {
      e.preventDefault();
      var node = outerNode(t);
      var point = FD.view.toSlide(canvas.dataset.slide, e.clientX, e.clientY);
      var local = point ? { x: point.x, y: point.y } : null;
      if (node && node.dataset.el) {
        var inSel = FD.state.selection.indexOf(node.dataset.el) >= 0;
        if (!inSel) FD.model.select([node.dataset.el], canvas.dataset.slide);
        api.openForSelection(e.clientX, e.clientY, local);
      } else {
        FD.model.clearSelection();
        api.openForCanvas(e.clientX, e.clientY, local);
      }
    }
  }

  function onKey(e) {
    if (!api.isOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      api.close();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      focusItem(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      var focused = document.activeElement;
      if (focused && focused.classList && focused.classList.contains('ctx-item')) {
        e.preventDefault();
        e.stopPropagation();
        focused.click();
        return;
      }
    }
    /* any other key dismisses the menu, as in Figma */
    if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') api.close();
  }

  document.addEventListener('contextmenu', onContextMenu);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', function () { api.close(); });
  window.addEventListener('resize', function () { api.close(); });
  document.addEventListener('pointerdown', function (e) {
    if (!api.isOpen()) return;
    if (e.target.closest && e.target.closest('#context-menu, .ctx-sub')) return;
    if (e.button === 2) return;   /* the contextmenu listener decides */
    api.close();
  }, true);
  document.addEventListener('scroll', function () { api.close(); }, true);
})(window.FD);
