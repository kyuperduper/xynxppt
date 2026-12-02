/* figdeck — 덱 전체 찾기 · 바꾸기 (Ctrl+H)
 *
 * 모든 슬라이드의 텍스트·도형 글자·표 셀·차트 라벨/제목·발표자 노트를 검색하고,
 * 선택한 항목만 또는 전체를 한 번에 바꿉니다.
 *  · 전체 바꾸기 전에 복구 스냅샷을 남기고, 바꾸기는 한 번의 tx 라 Ctrl+Z 한 번으로 돌아갑니다.
 */
(function (FD) {
  'use strict';

  var MAX_MATCHES = 500;
  var state = {
    query: '', replace: '', caseSensitive: false,
    results: [], checked: {}, open: false, timer: null
  };

  function $(id) { return document.getElementById(id); }

  function normText(s) {
    var t = String(s == null ? '' : s);
    return t.normalize ? t.normalize('NFC') : t;
  }

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function regexFor(query, caseSensitive, flags) {
    return new RegExp(escapeRe(normText(query)), (flags || 'g') + (caseSensitive ? '' : 'i'));
  }

  function alphabet(n) { return String.fromCharCode(65 + (n % 26)); }

  /* ── 검색 대상 텍스트 노드 ── */
  function textNodes(slide) {
    var out = [];
    function push(info) {
      if (info.text == null) return;
      var text = String(info.text);
      if (!text) return;
      info.nodeId = info.label + '::' + info.field + '::' + info.path.join('.') +
        '::' + (info.r != null ? info.r + ':' + info.c : (info.index != null ? info.index : ''));
      out.push(info);
    }
    function walk(el, path, rootId, prefix) {
      if (!el || el.visible === false) return;
      var name = el.name || FD.defaultName(el);
      var label = prefix ? prefix + ' › ' + name : name;
      if (el.type === 'table' && el.cells) {
        el.cells.forEach(function (row, r) {
          (row || []).forEach(function (cell, c) {
            if (cell && cell.text) {
              push({ kind: 'table', field: 'cell', rootId: rootId, path: path, r: r, c: c, text: cell.text,
                label: label + ' · ' + alphabet(c) + (r + 1) });
            }
          });
        });
      } else if (el.type === 'chart') {
        if (el.chartTitle) push({ kind: 'chart', field: 'chartTitle', rootId: rootId, path: path, text: el.chartTitle, label: label + ' · 제목' });
        if (el.seriesName) push({ kind: 'chart', field: 'seriesName', rootId: rootId, path: path, text: el.seriesName, label: label + ' · 시리즈' });
        (el.labels || []).forEach(function (v, i) {
          if (v != null && String(v)) push({ kind: 'chart', field: 'label', rootId: rootId, path: path, index: i, text: v, label: label + ' · 라벨 ' + (i + 1) });
        });
      } else if (el.type !== 'group' && FD.hasText(el)) {
        if (el.text) push({ kind: 'text', field: 'text', rootId: rootId, path: path, text: el.text, label: label });
      }
      (el.children || []).forEach(function (c, i) { walk(c, path.concat([i]), rootId, label); });
    }
    (slide.elements || []).forEach(function (el) { walk(el, [], el.id, ''); });
    if (slide.notes && String(slide.notes).trim()) {
      push({ kind: 'notes', field: 'notes', rootId: null, path: [], text: slide.notes, label: '발표자 노트' });
    }
    return out;
  }

  /* 노드 → 실제로 값을 읽고 쓸 대상 */
  function resolve(slide, node) {
    if (!slide) return null;
    if (node.field === 'notes') return { holder: slide, key: 'notes', slide: slide };
    var el = (slide.elements || []).filter(function (e) { return e.id === node.rootId; })[0];
    if (!el) return null;
    for (var i = 0; i < node.path.length; i++) {
      el = (el.children || [])[node.path[i]];
      if (!el) return null;
    }
    if (node.field === 'cell') {
      var cell = el.cells && el.cells[node.r] && el.cells[node.r][node.c];
      return cell ? { holder: cell, key: 'text', el: el, slide: slide } : null;
    }
    if (node.field === 'label') return { holder: el, key: 'labels', index: node.index, el: el, slide: slide };
    if (node.field === 'chartTitle') return { holder: el, key: 'chartTitle', el: el, slide: slide };
    if (node.field === 'seriesName') return { holder: el, key: 'seriesName', el: el, slide: slide };
    return { holder: el, key: 'text', el: el, slide: slide };
  }

  function getText(t) {
    if (!t) return null;
    if (t.key === 'labels') return t.holder.labels ? t.holder.labels[t.index] : null;
    return t.holder[t.key];
  }

  function setText(t, value) {
    if (!t) return;
    if (t.key === 'labels') {
      if (!Array.isArray(t.holder.labels)) t.holder.labels = [];
      t.holder.labels[t.index] = value;
      return;
    }
    t.holder[t.key] = value;
  }

  /* ── 검색 ── */
  function search() {
    var q = state.query;
    var list = [];
    var slideHits = 0;
    if (q) {
      var re = regexFor(q, state.caseSensitive);
      FD.model.doc.slides.forEach(function (slide, si) {
        var nodes = textNodes(slide);
        var hits = 0;
        nodes.forEach(function (node) {
          var text = normText(node.text);
          re.lastIndex = 0;
          var m;
          while ((m = re.exec(text)) && list.length < MAX_MATCHES) {
            if (m[0] === '') { re.lastIndex++; continue; }
            list.push({
              slideId: slide.id, slideIndex: si, slideName: slide.name || ('슬라이드 ' + (si + 1)),
              node: node, nodeId: node.nodeId, start: m.index, len: m[0].length,
              matchText: String(node.text).substr(m.index, m[0].length),
              id: slide.id + '::' + node.nodeId + '::' + m.index
            });
            hits++;
            if (re.lastIndex <= m.index) re.lastIndex = m.index + 1;
          }
        });
        if (hits) slideHits++;
      });
    }
    state.results = list;
    var checked = {};
    list.forEach(function (r) { checked[r.id] = state.checked[r.id] !== false; });
    state.checked = checked;
    renderSummary(slideHits);
    renderResults();
    var one = $('find-replace-one'); if (one) one.disabled = !list.length;
    var all = $('find-replace-all'); if (all) all.disabled = !list.length;
    return list;
  }

  function checkedResults() {
    return state.results.filter(function (r) { return state.checked[r.id]; });
  }

  function renderSummary(slideHits) {
    var box = $('find-summary');
    if (!box) return;
    if (!state.query) { box.textContent = '찾을 내용을 입력하세요'; return; }
    box.innerHTML = '';
    var b = document.createElement('b');
    b.textContent = state.results.length + '개 일치';
    var rest = document.createElement('span');
    rest.textContent = ' · 슬라이드 ' + slideHits + '장';
    box.appendChild(b);
    box.appendChild(rest);
    if (state.results.length >= MAX_MATCHES) {
      var more = document.createElement('i');
      more.textContent = ' · 앞에서 ' + MAX_MATCHES + '개만 표시합니다';
      box.appendChild(more);
    }
  }

  function contextOf(text, start, len) {
    var s = String(text);
    var from = Math.max(0, start - 22);
    var to = Math.min(s.length, start + len + 26);
    var clip = function (t) { return t.replace(/\n/g, ' ⏎ '); };
    return {
      pre: (from > 0 ? '… ' : '') + clip(s.slice(from, start)),
      hit: clip(s.substr(start, len)),
      post: clip(s.slice(start + len, to)) + (to < s.length ? ' …' : '')
    };
  }

  function renderResults() {
    var box = $('find-results');
    if (!box) return;
    box.innerHTML = '';
    if (!state.results.length) {
      var empty = document.createElement('div');
      empty.className = 'drive-empty';
      empty.dataset.testid = 'find-empty';
      empty.textContent = state.query ? '일치하는 곳이 없습니다.' : '찾을 내용을 입력하면 슬라이드별로 보여 줍니다.';
      box.appendChild(empty);
      return;
    }
    var groups = {};
    var order = [];
    state.results.forEach(function (r) {
      if (!groups[r.slideId]) { groups[r.slideId] = []; order.push(r.slideId); }
      groups[r.slideId].push(r);
    });
    order.forEach(function (slideId) {
      var items = groups[slideId];
      var group = document.createElement('div');
      group.className = 'find-group';
      group.dataset.testid = 'find-group-' + (items[0].slideIndex + 1);
      var head = document.createElement('div');
      head.className = 'find-slide-head';
      head.innerHTML = '';
      var num = document.createElement('b');
      num.textContent = '슬라이드 ' + (items[0].slideIndex + 1);
      var nm = document.createElement('span');
      nm.textContent = items[0].slideName + ' · ' + items.length + '곳';
      head.appendChild(num);
      head.appendChild(nm);
      group.appendChild(head);

      items.forEach(function (r) {
        var row = document.createElement('div');
        row.className = 'find-row';
        row.dataset.testid = 'find-result-' + r.id;
        row.dataset.slide = r.slideId;

        var chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = !!state.checked[r.id];
        chk.dataset.testid = 'find-check-' + r.id;
        chk.addEventListener('change', function () { state.checked[r.id] = chk.checked; });
        chk.addEventListener('click', function (e) { e.stopPropagation(); });

        var main = document.createElement('button');
        main.className = 'find-row-main';
        var label = document.createElement('span');
        label.className = 'find-row-label';
        label.textContent = r.node.label;
        var ctx = contextOf(r.node.text, r.start, r.len);
        var ctxEl = document.createElement('span');
        ctxEl.className = 'find-row-ctx';
        ctxEl.appendChild(document.createTextNode(ctx.pre));
        var mark = document.createElement('mark');
        mark.textContent = ctx.hit;
        ctxEl.appendChild(mark);
        ctxEl.appendChild(document.createTextNode(ctx.post));
        main.appendChild(label);
        main.appendChild(ctxEl);
        main.addEventListener('click', function () { jumpTo(r); });

        var one = document.createElement('button');
        one.className = 'find-row-replace';
        one.dataset.testid = 'find-row-replace-' + r.id;
        one.textContent = '바꾸기';
        one.title = '이 항목만 바꾸기';
        one.addEventListener('click', function (e) {
          e.stopPropagation();
          replaceOneResult(r);
        });

        row.appendChild(chk);
        row.appendChild(main);
        row.appendChild(one);
        group.appendChild(row);
      });
      box.appendChild(group);
    });
  }

  /* 결과 클릭 → 그 슬라이드로 이동하고 (가능하면) 개체 선택 */
  function jumpTo(r) {
    FD.model.setCurrentSlide(r.slideId);
    var node = r.node;
    if (node.rootId) FD.model.select([node.rootId], r.slideId);
    else FD.model.select([], r.slideId);
    FD.view.render();
    FD.view.fit();
  }

  /* ── 바꾸기 ── */
  function applyResults(list) {
    var groups = {};
    list.forEach(function (r) {
      var key = r.slideId + '::' + r.nodeId;
      (groups[key] = groups[key] || { slideId: r.slideId, node: r.node, items: [] }).items.push(r);
    });
    var changed = 0;
    FD.model.tx(function () {
      Object.keys(groups).forEach(function (key) {
        var g = groups[key];
        var slide = FD.model.slide(g.slideId);
        var tgt = resolve(slide, g.node);
        if (!tgt) return;
        var value = getText(tgt);
        if (value == null) return;
        var s = String(value);
        g.items.sort(function (a, b) { return b.start - a.start; }).forEach(function (r) {
          if (s.substr(r.start, r.len) !== r.matchText) return;   /* 그새 바뀌었으면 건너뜀 */
          s = s.slice(0, r.start) + state.replace + s.slice(r.start + r.len);
          changed++;
        });
        setText(tgt, s);
      });
    });
    return changed;
  }

  function afterReplace(changed) {
    FD.view.render();
    if (FD.inspector) FD.inspector.update();
    search();
    FD.toast(changed ? (changed + '곳을 바꿨어요 · Ctrl+Z로 되돌릴 수 있습니다') : '바꾼 곳이 없어요', !changed);
  }

  /* 체크한 항목만 바꾸기 */
  function replaceSelected() {
    if (!state.query) return;
    var list = checkedResults();
    if (!list.length) { FD.toast('바꿀 항목을 체크하세요', true); return; }
    var n = applyResults(list);
    afterReplace(n);
  }

  /* 결과 한 곳만 바꾸기 */
  function replaceOneResult(r) {
    if (!r || !state.query) return;
    var n = applyResults([r]);
    afterReplace(n);
  }

  /* 전체 바꾸기 — 체크와 상관없이 덱의 모든 일치를 바꾸고, 직전 복구 스냅샷을 남긴다 */
  function replaceAll() {
    if (!state.query) return;
    var list = state.results.slice();
    if (!list.length) { FD.toast('바꿀 항목이 없어요', true); return; }
    var all = $('find-replace-all');
    if (all) all.disabled = true;
    /* 전체 바꾸기 직전 복구 스냅샷 — 실패해도 바꾸기는 진행한다 */
    Promise.resolve(FD.model.snapshot({
      kind: 'auto',
      label: '찾기·바꾸기 전 · ' + state.query,
      reason: '전체 바꾸기 직전 (' + list.length + '곳)'
    })).catch(function () { return null; }).then(function () {
      var n = applyResults(list);
      afterReplace(n);
      if (all) all.disabled = false;
    });
  }

  /* ── UI ── */
  function open() {
    var modal = $('find-modal');
    if (!modal) return;
    modal.hidden = false;
    state.open = true;
    var q = $('find-q');
    if (q) {
      if (!q.value) {
        var el = FD.model.selectedEl();
        if (el && el.text && String(el.text).trim().length <= 60) q.value = String(el.text).trim();
      }
      q.focus();
      q.select();
      state.query = q.value;
    }
    var r = $('find-r'); if (r) state.replace = r.value;
    search();
  }

  function close() {
    var modal = $('find-modal');
    if (modal) modal.hidden = true;
    state.open = false;
  }

  function init() {
    var q = $('find-q');
    var r = $('find-r');
    if (q) {
      q.addEventListener('input', function () {
        state.query = q.value;
        clearTimeout(state.timer);
        state.timer = setTimeout(search, 120);
      });
      q.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); state.query = q.value; search(); }
        if (e.key === 'Escape') { e.preventDefault(); close(); }
      });
    }
    if (r) {
      r.addEventListener('input', function () { state.replace = r.value; });
      r.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); replaceAll(); }
        if (e.key === 'Escape') { e.preventDefault(); close(); }
      });
    }
    var cs = $('find-case');
    if (cs) cs.addEventListener('change', function () { state.caseSensitive = cs.checked; search(); });
    var one = $('find-replace-one'); if (one) one.addEventListener('click', replaceSelected);
    var all = $('find-replace-all'); if (all) all.addEventListener('click', replaceAll);
    var x = $('find-close'); if (x) x.addEventListener('click', close);
    var modal = $('find-modal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    var btn = $('btn-find'); if (btn) btn.addEventListener('click', open);
    var menuBtn = document.querySelector('[data-open-find]');
    if (menuBtn) menuBtn.addEventListener('click', function () { open(); });
  }

  FD.findReplace = {
    init: init,
    open: open,
    close: close,
    isOpen: function () { return state.open; },
    replaceOne: function (index) {
      if (typeof index === 'number' && state.results[index]) return replaceOneResult(state.results[index]);
      return replaceSelected();
    },
    replaceSelected: replaceSelected,
    search: function (query, opts) {
      if (query != null) { state.query = String(query); var q = $('find-q'); if (q) q.value = state.query; }
      if (opts && opts.replace != null) { state.replace = String(opts.replace); var r = $('find-r'); if (r) r.value = state.replace; }
      return search();
    },
    results: function () { return state.results.map(function (r) { return { slideIndex: r.slideIndex, label: r.node.label, text: r.matchText, kind: r.node.kind }; }); },
    checked: function (on) { state.results.forEach(function (r) { state.checked[r.id] = on !== false; }); renderResults(); },
    replaceAll: replaceAll,
    summary: function () { return $('find-summary') ? $('find-summary').textContent : ''; }
  };
})(window.FD);
