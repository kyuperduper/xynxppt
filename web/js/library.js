/* figdeck — 슬라이드 자료함 (Slide Library)
 *
 * 폴더(Chrome/Edge 의 showDirectoryPicker) 또는 파일 선택으로 .pptx 를 스캔해
 * 슬라이드 단위 색인을 IndexedDB 의 별도 스토어(library)에 쌓습니다.
 *  · 검색: 제목·본문·표 셀·차트 제목/계열·발표자 노트 (한글 공백 무시 매칭)
 *  · 필터: 태그(초안/승인/전달) · 표 · 차트 · 버전 2개 이상
 *  · 삽입: 원본 출처 메타를 남긴 사본을 현재 덱에 넣습니다
 *  · 버전: 같은/비슷한 슬라이드를 groupKey 로 묶고, 새 승인본이 생기면 배지로 알립니다
 *  · 로컬 브리지(local/server.py --library-dir)의 폴더 색인도 함께 검색합니다
 */
(function (FD) {
  'use strict';

  var TAG_LABEL = { draft: '초안', approved: '승인', delivered: '전달' };
  var THUMB_W = 320;

  var state = {
    query: '', tag: 'all', table: false, chart: false, versionsOnly: false,
    entries: [], groups: [], bridge: { on: false, items: [], error: '' },
    scanning: false, status: '', updates: [], pendingBlob: {}, busy: false
  };

  function $(id) { return document.getElementById(id); }

  /* 한글 공백 무시 매칭을 위한 정규화 — NFC + 소문자 + 공백 제거 */
  function keyOf(s) {
    var t = String(s == null ? '' : s);
    if (t.normalize) t = t.normalize('NFC');
    return t.toLowerCase().replace(/\s+/g, '');
  }

  function hashOf(s) {
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'g' + (h >>> 0).toString(36);
  }

  function groupKeyFor(title, slideName, searchKey) {
    var base = keyOf(title || '').slice(0, 80);
    if (!base) base = keyOf(slideName || '').slice(0, 80);
    if (!base) base = keyOf(searchKey || '').slice(0, 80);
    return hashOf(base || 'slide');
  }

  function textOfSlide(slide) {
    var parts = [];
    var info = { hasTable: false, hasChart: false, title: '' };
    function walk(el, depth) {
      if (!el || el.visible === false) return;
      if (el.type === 'table') {
        info.hasTable = true;
        (el.cells || []).forEach(function (row) {
          (row || []).forEach(function (cell) { if (cell && cell.text) parts.push(cell.text); });
        });
      }
      if (el.type === 'chart') {
        info.hasChart = true;
        if (el.chartTitle) parts.push(el.chartTitle);
        if (el.seriesName) parts.push(el.seriesName);
        (el.labels || []).forEach(function (l) { if (l != null) parts.push(String(l)); });
        (el.values || []).forEach(function (v) { if (v != null) parts.push(String(v)); });
      }
      if (el.type !== 'group' && FD.hasText(el) && el.text) {
        parts.push(el.text);
        if (!info.title && depth === 0 && el.type === 'text') {
          info.title = String(el.text).split('\n')[0].trim().slice(0, 60);
        }
      }
      (el.children || []).forEach(function (c) { walk(c, depth + 1); });
    }
    (slide.elements || []).forEach(function (el) { walk(el, 0); });
    if (slide.notes) parts.push(slide.notes);
    info.searchText = parts.join('\n');
    info.title = info.title || slide.name || '';
    return info;
  }

  function thumbFor(slide, doc) {
    if (!FD.raster || !FD.raster.renderSlide) return Promise.resolve('');
    var scale = THUMB_W / (doc.slideW || 1280);
    return Promise.resolve(FD.raster.renderSlide(slide, scale)).then(function (canvas) {
      try { return canvas.toDataURL('image/jpeg', 0.72); } catch (e) { return ''; }
    }).catch(function () { return ''; });
  }

  /* ── 스캔 ── */
  function walkDirectory(dir, prefix, out, depth) {
    if (depth > 6) return Promise.resolve(out);
    var iterator = null;
    try {
      if (typeof dir.values === 'function') iterator = dir.values();
      else if (typeof dir.entries === 'function') iterator = dir.entries();
    } catch (e) { iterator = null; }
    if (!iterator || typeof iterator.next !== 'function') return Promise.resolve(out);
    return (function step() {
      return iterator.next().then(function (res) {
        if (res.done) return out;
        var handle = res.value;
        if (!handle) return step();
        var name = handle.name || '';
        if (handle.kind === 'directory') {
          return walkDirectory(handle, prefix + name + '/', out, depth + 1).then(step);
        }
        if (/\.pptx$/i.test(name)) out.push({ handle: handle, path: prefix + name });
        return step();
      });
    })();
  }

  function importBuffer(buf, name) {
    return FD.importer.importArrayBuffer(buf, name);
  }

  function indexDeck(res, meta, existing) {
    var doc = res.doc;
    var jobs = [];
    (doc.slides || []).forEach(function (slide, i) {
      var info = textOfSlide(slide);
      var prev = existing[meta.path + '#' + i] || null;
      var entry = {
        id: prev ? prev.id : FD.uid('lib_'),
        sourceFile: meta.path,
        fileName: meta.name,
        sourceKind: meta.handle ? 'directory' : (meta.file ? 'file' : 'bridge'),
        slideIndex: i,
        title: info.title || slide.name || ('슬라이드 ' + (i + 1)),
        searchText: info.searchText,
        searchKey: keyOf(info.searchText + '\n' + info.title),
        hasTable: !!info.hasTable,
        hasChart: !!info.hasChart,
        modifiedAt: meta.modifiedAt || new Date().toISOString(),
        tag: prev ? (prev.tag || 'draft') : 'draft',
        groupKey: prev && prev.groupKey ? prev.groupKey : groupKeyFor(info.title, slide.name, info.searchText),
        slideW: doc.slideW,
        slideH: doc.slideH,
        deckTitle: doc.title || meta.name,
        slide: FD.clone(slide),
        indexedAt: new Date().toISOString()
      };
      if (prev && prev.sourceDeckBlob) entry.sourceDeckBlob = prev.sourceDeckBlob;
      if (prev && prev.handle) entry.handle = prev.handle;
      if (!entry.handle && meta.handle) entry.handle = meta.handle;
      jobs.push(thumbFor(slide, doc).then(function (thumb) {
        entry.thumbDataUrl = thumb || (prev && prev.thumbDataUrl) || '';
        return entry;
      }));
    });
    return Promise.all(jobs).then(function (entries) {
      if (meta.buf && meta.buf.byteLength <= 24 * 1024 * 1024) {
        entries.forEach(function (e) { state.pendingBlob[e.id] = meta.buf; });
      }
      if (meta.handle) entries.forEach(function (e) { e.handle = meta.handle; });
      return entries;
    });
  }

  function storeEntries(entries, sourcePath) {
    var old = state.entries.filter(function (e) { return e.sourceFile === sourcePath; });
    var fresh = {};
    entries.forEach(function (e) { fresh[e.slideIndex] = true; });
    var stale = old.filter(function (e) { return !fresh[e.slideIndex]; });
    var work = Promise.resolve();
    stale.forEach(function (e) { work = work.then(function () { return FD.store.libDelete(e.id); }); });
    return work.then(function () { return FD.store.libPut(entries); }).then(function () {
      return loadEntries();
    });
  }

  function loadEntries() {
    return FD.store.libAll().then(function (list) {
      state.entries = (list || []).filter(function (e) { return e && e.id; });
      state.groups = buildGroups(state.entries);
      return state.entries;
    });
  }

  function buildGroups(entries) {
    var by = {};
    (entries || []).forEach(function (e) {
      var g = by[e.groupKey] || (by[e.groupKey] = { groupKey: e.groupKey, versions: [] });
      g.versions.push(e);
    });
    return Object.keys(by).map(function (k) {
      var g = by[k];
      g.versions.sort(function (a, b) {
        var am = String(a.modifiedAt || ''), bm = String(b.modifiedAt || '');
        if (am === bm) return String(a.sourceFile).localeCompare(String(b.sourceFile));
        return bm.localeCompare(am);
      });
      g.primary = g.versions[0];
      return g;
    });
  }

  function scanFiles(files, opts) {
    opts = opts || {};
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return f && /\.pptx$/i.test(f.name || '');
    });
    if (!list.length) return Promise.reject(new Error('.pptx 파일을 선택하세요'));
    state.scanning = true;
    state.status = list.length + '개 파일을 읽는 중…';
    renderStatus();
    var existing = {};
    state.entries.forEach(function (e) { existing[e.sourceFile + '#' + e.slideIndex] = e; });
    var index = 0;
    var total = 0;
    function next() {
      if (index >= list.length) return Promise.resolve(total);
      var file = list[index++];
      state.status = '(' + index + '/' + list.length + ') ' + file.name + ' 색인 중…';
      renderStatus();
      return FD.importer.readFileBuffer(file).then(function (buf) {
        return importBuffer(buf, file.name).then(function (res) {
          return indexDeck(res, {
            path: file.webkitRelativePath || file.name,
            name: file.name,
            modifiedAt: file.lastModified ? new Date(file.lastModified).toISOString() : new Date().toISOString(),
            buf: buf
          }, existing);
        });
      }).then(function (entries) {
        total += entries.length;
        return storeEntries(entries, file.webkitRelativePath || file.name);
      }).catch(function (err) {
        total += 0;
        console.warn('library scan skipped', file.name, err);
        state.status = file.name + ' — 읽지 못했습니다 (' + ((err && err.message) || err) + ')';
        renderStatus();
      }).then(next);
    }
    return next().then(function () {
      state.scanning = false;
      state.status = '색인 완료 · ' + (state.entries.length) + '장 · ' + countFiles() + '개 파일';
      return checkUpdates().then(function () {
        renderStatus();
        render();
        return { slides: total, files: list.length, indexed: state.entries.length };
      });
    });
  }

  function scanDirectory(handle) {
    if (!handle) {
      if (!window.showDirectoryPicker) {
        return Promise.reject(new Error('이 브라우저는 폴더 선택을 지원하지 않습니다 — “파일 선택”을 쓰거나 Chrome/Edge를 권장합니다'));
      }
      return window.showDirectoryPicker({ mode: 'read' }).then(scanDirectory);
    }
    state.scanning = true;
    state.status = '폴더를 살펴보는 중…';
    renderStatus();
    var found = [];
    return walkDirectory(handle, '', found, 0).then(function () {
      if (!found.length) throw new Error('폴더에 .pptx 파일이 없습니다');
      state.status = found.length + '개 .pptx를 찾았습니다 — 색인 중…';
      renderStatus();
      var existing = {};
      state.entries.forEach(function (e) { existing[e.sourceFile + '#' + e.slideIndex] = e; });
      var i = 0, total = 0;
      function next() {
        if (i >= found.length) return Promise.resolve(total);
        var item = found[i++];
        state.status = '(' + i + '/' + found.length + ') ' + item.path;
        renderStatus();
        return item.handle.getFile().then(function (file) {
          return FD.importer.readFileBuffer(file).then(function (buf) {
            return importBuffer(buf, file.name).then(function (res) {
              return indexDeck(res, {
                path: item.path, name: file.name, handle: item.handle,
                modifiedAt: file.lastModified ? new Date(file.lastModified).toISOString() : new Date().toISOString(),
                buf: buf
              }, existing);
            });
          }).then(function (entries) {
            total += entries.length;
            return storeEntries(entries, item.path);
          });
        }).catch(function (err) {
          console.warn('library scan skipped', item.path, err);
          state.status = item.path + ' — 읽지 못했습니다';
          renderStatus();
        }).then(next);
      }
      return next().then(function () {
        state.scanning = false;
        state.status = '색인 완료 · ' + state.entries.length + '장 · ' + found.length + '개 파일';
        return checkUpdates().then(function () {
          renderStatus();
          render();
          return { slides: total, files: found.length, indexed: state.entries.length };
        });
      });
    });
  }

  function countFiles() {
    var set = {};
    state.entries.forEach(function (e) { set[e.sourceFile] = true; });
    return Object.keys(set).length;
  }

  /* ── 검색 ── */
  function filterEntries(query, filters) {
    var q = keyOf(query || '');
    var out = state.entries.filter(function (e) {
      if (filters.tag && filters.tag !== 'all' && (e.tag || 'draft') !== filters.tag) return false;
      if (filters.table && !e.hasTable) return false;
      if (filters.chart && !e.hasChart) return false;
      if (q && String(e.searchKey || '').indexOf(q) < 0) return false;
      return true;
    });
    return out;
  }

  function groupResults(entries, filters) {
    var by = {};
    entries.forEach(function (e) {
      var g = by[e.groupKey] || (by[e.groupKey] = { groupKey: e.groupKey, versions: [] });
      g.versions.push(e);
    });
    var groups = Object.keys(by).map(function (k) {
      var g = by[k];
      g.versions.sort(function (a, b) { return String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')); });
      g.primary = g.versions[0];
      return g;
    });
    if (filters.versionsOnly) groups = groups.filter(function (g) { return g.versions.length > 1; });
    groups.sort(function (a, b) {
      return String(b.primary.modifiedAt || '').localeCompare(String(a.primary.modifiedAt || ''));
    });
    return groups;
  }

  function search(query, filters) {
    filters = Object.assign({ tag: state.tag, table: state.table, chart: state.chart, versionsOnly: state.versionsOnly }, filters || {});
    var local = filterEntries(query, filters);
    var groups = groupResults(local, filters);
    var bridgeItems = (state.bridge.on ? state.bridge.items : []).filter(function (item) {
      if (filters.tag && filters.tag !== 'all' && (item.tag || 'draft') !== filters.tag) return false;
      if (filters.table && !item.hasTable) return false;
      if (filters.chart && !item.hasChart) return false;
      if (query && String(item.searchKey || keyOf(item.searchText)).indexOf(keyOf(query)) < 0) return false;
      return true;
    });
    var result = groups.map(function (g) { return { groupKey: g.groupKey, versions: g.versions, primary: g.primary, bridge: false }; });
    bridgeItems.forEach(function (item) {
      result.push({ groupKey: item.groupKey || ('b_' + item.id), versions: [item], primary: item, bridge: true });
    });
    return Promise.resolve(result);
  }

  /* ── 삽입 ── */
  function insert(id, opts) {
    opts = opts || {};
    return Promise.resolve().then(function () {
      var entry = null;
      state.entries.forEach(function (e) { if (e.id === id) entry = e; });
      if (!entry) {
        var bitem = null;
        state.bridge.items.forEach(function (i) { if (i.id === id) bitem = i; });
        if (bitem) return insertBridge(bitem, opts);
        throw new Error('슬라이드를 찾을 수 없습니다 — 자료함을 다시 스캔해 주세요');
      }
      return insertEntry(entry, opts);
    });
  }

  function insertEntry(entry, opts) {
    if (!entry.slide) throw new Error('색인에 슬라이드 원본이 없습니다 — 다시 스캔해 주세요');
    var afterId = opts.afterId || (opts.atStart ? null : FD.state.currentSlideId);
    var made = FD.model.pasteSlides({
      app: 'figdeck', kind: 'slides', version: 2,
      slideW: entry.slideW || FD.model.doc.slideW, slideH: entry.slideH || FD.model.doc.slideH,
      aspect: null, components: [], slides: [entry.slide]
    }, afterId, opts.atStart === true);
    var slideId = made[0];
    var slide = slideId ? FD.model.slide(slideId) : null;
    if (slide) {
      slide.library = {
        id: entry.id, sourceFile: entry.sourceFile, fileName: entry.fileName,
        slideIndex: entry.slideIndex, title: entry.title, groupKey: entry.groupKey,
        modifiedAt: entry.modifiedAt, tag: entry.tag || 'draft',
        insertedAt: new Date().toISOString(), version: entry.modifiedAt
      };
      slide.name = entry.title || slide.name;
    }
    FD.model.saveNow();
    FD.view.render();
    rememberUse(entry);
    FD.toast('“' + (entry.title || '슬라이드') + '”을(를) 이 덱에 넣었어요 · 출처: ' + entry.sourceFile);
    return { slideId: slideId, entry: entry.id };
  }

  function insertBridge(item, opts) {
    var base = FD.localBridge.base;
    var headers = FD.localBridge.headers({ 'Content-Type': 'application/json' });
    return fetch(base + '/library/slide', {
      method: 'POST', headers: headers,
      body: JSON.stringify({ file: item.sourceFile, index: item.slideIndex })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || ('브리지 오류 ' + res.status));
        /* 데스크톱 내장 브리지는 원본 .pptx 바이트를 주고, 슬라이드 해석은 웹 importer 가 한다 */
        if (body.raw && body.data) return pasteBridgeRaw(item, body, opts);
        return pasteBridgeSlide(item, body, opts);
      });
    });
  }

  function pasteBridgeSlide(item, body, opts) {
    var made = FD.model.pasteSlides({
      app: 'figdeck', kind: 'slides', version: 2,
      slideW: body.slideW || FD.model.doc.slideW, slideH: body.slideH || FD.model.doc.slideH,
      components: [], slides: [body.slide]
    }, opts.afterId || FD.state.currentSlideId, opts.atStart === true);
    var sid = made[0];
    var s = sid ? FD.model.slide(sid) : null;
    if (s) {
      s.library = {
        id: item.id, sourceFile: item.sourceFile, slideIndex: item.slideIndex,
        title: item.title, groupKey: item.groupKey, modifiedAt: item.modifiedAt,
        tag: item.tag || 'draft', insertedAt: new Date().toISOString(), bridge: true
      };
    }
    FD.model.saveNow();
    FD.view.render();
    FD.toast('브리지 폴더에서 “' + (item.title || '슬라이드') + '”을(를) 넣었어요');
    return { slideId: sid, entry: item.id };
  }

  /* 데스크톱: 브리지가 준 .pptx 바이트를 그 자리에서 읽어 그 슬라이드만 넣는다 */
  function pasteBridgeRaw(item, body, opts) {
    var buf = base64ToBuffer(body.data);
    return FD.importer.importArrayBuffer(buf, body.name || item.fileName || 'library.pptx').then(function (res) {
      var index = (typeof item.slideIndex === 'number' && item.slideIndex >= 0) ? item.slideIndex : (body.index || 0);
      var slide = (res.doc.slides || [])[index];
      if (!slide) throw new Error('슬라이드를 찾지 못했습니다 — 자료함을 다시 스캔해 주세요');
      var made = FD.model.pasteSlides({
        app: 'figdeck', kind: 'slides', version: 2,
        slideW: res.doc.slideW || body.slideW || FD.model.doc.slideW,
        slideH: res.doc.slideH || body.slideH || FD.model.doc.slideH,
        components: [], slides: [slide]
      }, opts.afterId || FD.state.currentSlideId, opts.atStart === true);
      var sid = made[0];
      var s = sid ? FD.model.slide(sid) : null;
      if (s) {
        s.library = {
          id: item.id, sourceFile: item.sourceFile, fileName: item.fileName, slideIndex: index,
          title: item.title, groupKey: item.groupKey, modifiedAt: item.modifiedAt,
          tag: item.tag || 'draft', insertedAt: new Date().toISOString(), bridge: true
        };
        s.name = item.title || s.name;
      }
      FD.model.saveNow();
      FD.view.render();
      FD.toast('자료함 폴더에서 “' + (item.title || '슬라이드') + '”을(를) 넣었어요 · 출처: ' + item.sourceFile);
      return { slideId: sid, entry: item.id };
    });
  }

  function base64ToBuffer(b64) {
    var text = String(b64 || '').replace(/^data:[^,]*,/, '');
    var bin = atob(text);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /* ── 버전 · 태그 ── */
  function rememberUse(entry) {
    return FD.store.getSetting('library.usedGroups', {}).then(function (used) {
      used = used || {};
      used[entry.groupKey] = { id: entry.id, modifiedAt: entry.modifiedAt, title: entry.title, at: new Date().toISOString() };
      return FD.store.setSetting('library.usedGroups', used);
    }).then(function () { return checkUpdates(); });
  }

  function checkUpdates() {
    return FD.store.getSetting('library.usedGroups', {}).then(function (used) {
      used = used || {};
      var out = [];
      buildGroups(state.entries).forEach(function (g) {
        var u = used[g.groupKey];
        if (!u) return;
        var fresh = g.versions.filter(function (v) {
          return (v.tag === 'approved' || v.tag === 'delivered') &&
            String(v.modifiedAt || '') > String(u.modifiedAt || '');
        });
        if (fresh.length) {
          out.push({ groupKey: g.groupKey, title: fresh[0].title, count: fresh.length, entry: fresh[0], used: u });
        }
      });
      state.updates = out;
      var badge = $('library-badge');
      if (badge) {
        badge.textContent = String(out.length);
        badge.hidden = !out.length;
      }
      var box = $('library-updates');
      if (box) {
        box.hidden = !out.length;
        box.innerHTML = '';
        if (out.length) {
          var b = document.createElement('b');
          b.textContent = '새 승인본 ' + out.length + '개';
          box.appendChild(b);
          box.appendChild(document.createTextNode(' — 이 덱에 넣은 슬라이드의 최신 버전이 자료함에 있습니다: ' +
            out.map(function (o) { return o.title; }).join(', ')));
        }
      }
      return out;
    });
  }

  function setTag(id, tag) {
    var entry = null;
    state.entries.forEach(function (e) { if (e.id === id) entry = e; });
    if (!entry) return Promise.reject(new Error('슬라이드를 찾을 수 없습니다'));
    entry.tag = tag;
    var keep = function () { return FD.store.libPut(entry).then(loadEntries).then(function () { render(); return entry; }); };
    if (tag === 'approved' || tag === 'delivered') {
      if (!entry.sourceDeckBlob) {
        var blob = state.pendingBlob[entry.id];
        var job = blob ? Promise.resolve(blob) : (entry.handle && entry.handle.getFile
          ? entry.handle.getFile().then(function (f) { return f.arrayBuffer(); })
          : Promise.resolve(null));
        return job.then(function (buf) {
          if (buf) entry.sourceDeckBlob = buf;
          return keep();
        }, keep);
      }
    }
    return keep();
  }

  /* ── 브리지 폴더 색인 ── */
  function bridgeStatus(info) {
    var el = $('library-status');
    if (!el) return;
    if (!state.bridge.on) return;
    el.textContent = state.bridge.error
      ? ('브리지: ' + state.bridge.error)
      : ('브리지 폴더를 함께 검색합니다 · ' + state.bridge.items.length + '장' +
         (info && info.dir ? (' · ' + info.dir) : ''));
  }

  function bridgeConnect(opts) {
    opts = opts || {};
    var lb = FD.localBridge;
    return lb.probe().then(function () {
      return fetch(lb.base + '/library/scan', { method: 'POST', headers: lb.headers({ 'Content-Type': 'application/json' }), body: '{}' });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok || body.ok === false) throw new Error((body && body.error) || ('브리지 오류 ' + res.status));
        state.bridge.on = true;
        state.bridge.error = '';
        return fetch(lb.base + '/library/search?q=', { method: 'GET', headers: lb.headers() });
      }).then(function (res) { return res.json(); });
    }).then(function (body) {
      state.bridge.items = (body.items || []).map(decorateBridge);
      bridgeStatus(body);
      render();
      if (!opts.quiet) FD.toast('브리지 폴더 색인을 불러왔어요 · ' + state.bridge.items.length + '장');
      return state.bridge.items;
    }).catch(function (e) {
      state.bridge.on = false;
      state.bridge.error = String((e && e.message) || e);
      renderStatus();
      if (!opts.quiet) FD.toast('브리지 폴더에 연결하지 못했어요 — 자료함 폴더를 선택했는지 확인하세요', true);
      throw e;
    });
  }

  function decorateBridge(item) {
    var out = Object.assign({}, item);
    out.bridge = true;
    out.searchKey = item.searchKey || keyOf((item.title || '') + '\n' + (item.searchText || ''));
    out.modifiedAt = item.modifiedAt || new Date(item.mtime || Date.now()).toISOString();
    out.tag = item.tag || 'draft';
    out.groupKey = item.groupKey || groupKeyFor(item.title, '', out.searchKey);
    out.thumbDataUrl = item.thumbDataUrl || '';
    out.fileName = item.fileName || item.sourceFile;
    return out;
  }

  /* ── UI ── */
  function status() {
    return {
      indexed: state.entries.length, files: countFiles(), groups: state.groups.length,
      scanning: state.scanning, message: state.status, updates: state.updates.length,
      bridge: { on: state.bridge.on, items: state.bridge.items.length, error: state.bridge.error }
    };
  }

  function renderStatus() {
    var el = $('library-status');
    if (el) {
      if (state.bridge.on) { bridgeStatus(); return; }
      el.innerHTML = '';
      if (state.status) {
        el.appendChild(document.createTextNode(state.status));
      } else {
        el.innerHTML = '폴더 단위 자동 스캔은 <b>Chrome/Edge</b>를 권장합니다. Safari 등에서는 “파일 선택”으로 .pptx 여러 개를 고르세요.';
      }
    }
    var count = $('library-count');
    if (count) count.textContent = state.entries.length
      ? ('색인 ' + state.entries.length + '장 · ' + countFiles() + '개 파일 · ' + state.groups.length + '그룹')
      : '아직 색인된 슬라이드가 없습니다';
  }

  function versionText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function render() {
    renderStatus();
    var box = $('library-results');
    if (!box) return;
    var query = state.query || ($('library-q') ? $('library-q').value : '');
    search(query).then(function (groups) {
      box.innerHTML = '';
      if (!groups.length) {
        var empty = document.createElement('div');
        empty.className = 'lib-empty';
        empty.dataset.testid = 'library-empty';
        empty.textContent = state.entries.length || state.bridge.items.length
          ? '조건에 맞는 슬라이드가 없습니다.'
          : '자료함이 비어 있습니다 — 폴더를 스캔하거나 .pptx 파일을 고르세요.';
        box.appendChild(empty);
        return;
      }
      groups.forEach(function (group) { box.appendChild(cardFor(group)); });
    });
  }

  function cardFor(group) {
    var entry = group.primary;
    var isNew = state.updates.some(function (u) { return u.groupKey === group.groupKey; });
    var card = document.createElement('div');
    card.className = 'lib-card' + (isNew ? ' is-new' : '');
    card.dataset.testid = 'lib-card-' + entry.id;
    card.dataset.group = group.groupKey;

    var thumb = document.createElement('div');
    thumb.className = 'lib-thumb';
    if (entry.thumbDataUrl) {
      var img = document.createElement('img');
      img.src = entry.thumbDataUrl;
      img.alt = entry.title || '';
      thumb.appendChild(img);
    } else {
      var none = document.createElement('span');
      none.className = 'lib-noimg';
      none.textContent = '미리보기 없음';
      thumb.appendChild(none);
    }
    card.appendChild(thumb);

    var body = document.createElement('div');
    body.className = 'lib-card-body';

    var title = document.createElement('div');
    title.className = 'lib-card-title';
    title.textContent = entry.title || ('슬라이드 ' + (entry.slideIndex + 1));
    title.title = title.textContent;
    body.appendChild(title);

    var meta = document.createElement('div');
    meta.className = 'lib-card-meta';
    meta.textContent = (entry.bridge ? '[브리지] ' : '') + entry.sourceFile + ' · ' + (entry.slideIndex + 1) + '장째' +
      (entry.hasTable ? ' · 표' : '') + (entry.hasChart ? ' · 차트' : '');
    body.appendChild(meta);

    var tags = document.createElement('div');
    tags.className = 'lib-card-tags';
    var tag = document.createElement('span');
    tag.className = 'lib-tag t-' + (entry.tag || 'draft');
    tag.textContent = TAG_LABEL[entry.tag || 'draft'];
    tags.appendChild(tag);
    if (group.versions.length > 1) {
      var vtag = document.createElement('span');
      vtag.className = 'lib-tag';
      vtag.textContent = '버전 ' + group.versions.length;
      tags.appendChild(vtag);
    }
    if (isNew) {
      var ntag = document.createElement('span');
      ntag.className = 'lib-tag t-new';
      ntag.textContent = '새 승인본';
      tags.appendChild(ntag);
    }
    body.appendChild(tags);

    var actions = document.createElement('div');
    actions.className = 'lib-card-actions';
    var ins = document.createElement('button');
    ins.className = 'btn-primary sm lib-insert';
    ins.dataset.testid = 'lib-insert-' + entry.id;
    ins.textContent = '삽입';
    ins.addEventListener('click', function () {
      if (state.busy) return;
      state.busy = true;
      ins.disabled = true;
      insert(entry.id).catch(function (e) { FD.toast((e && e.message) || '삽입하지 못했어요', true); })
        .then(function () { state.busy = false; ins.disabled = false; });
    });
    actions.appendChild(ins);

    if (!entry.bridge) {
      var sel = document.createElement('select');
      sel.dataset.testid = 'lib-tag-select-' + entry.id;
      ['draft', 'approved', 'delivered'].forEach(function (t) {
        var o = document.createElement('option');
        o.value = t;
        o.textContent = TAG_LABEL[t];
        if ((entry.tag || 'draft') === t) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        setTag(entry.id, sel.value).then(function () {
          FD.toast('태그를 “' + TAG_LABEL[sel.value] + '”(으)로 바꿨어요');
        }).catch(function (e) { FD.toast((e && e.message) || '태그를 바꾸지 못했어요', true); });
      });
      actions.appendChild(sel);
    }
    body.appendChild(actions);

    if (group.versions.length > 1) {
      var list = document.createElement('div');
      list.className = 'lib-versions';
      list.dataset.testid = 'lib-versions-' + group.groupKey;
      group.versions.forEach(function (v) {
        var row = document.createElement('div');
        row.className = 'lib-version';
        if (v.thumbDataUrl) {
          var mini = document.createElement('img');
          mini.className = 'lib-ver-thumb';
          mini.src = v.thumbDataUrl;
          mini.alt = '';
          row.appendChild(mini);
        }
        var b = document.createElement('b');
        b.textContent = versionText(v.modifiedAt);
        row.appendChild(b);
        var t = document.createElement('span');
        t.textContent = (TAG_LABEL[v.tag || 'draft'] || '') + ' · ' + (v.fileName || v.sourceFile);
        row.appendChild(t);
        var go = document.createElement('button');
        go.textContent = '이 버전 삽입';
        go.dataset.testid = 'lib-insert-version-' + v.id;
        go.addEventListener('click', function () {
          insert(v.id).catch(function (e) { FD.toast((e && e.message) || '삽입하지 못했어요', true); });
        });
        row.appendChild(go);
        list.appendChild(row);
      });
      body.appendChild(list);
    }

    card.appendChild(body);
    return card;
  }

  /* ── 초기화 ── */
  function open() {
    var modal = $('library-modal');
    if (!modal) return;
    modal.hidden = false;
    loadEntries().then(function () {
      return checkUpdates();
    }).then(function () {
      render();
      var q = $('library-q');
      if (q) q.focus();
    });
  }

  function close() {
    var modal = $('library-modal');
    if (modal) modal.hidden = true;
  }

  function clear() {
    return FD.store.libClear().then(function () {
      return FD.store.setSetting('library.usedGroups', {});
    }).then(loadEntries).then(function () {
      state.pendingBlob = {};
      state.status = '색인을 비웠습니다';
      render();
      updateBadge();
      return true;
    });
  }

  function updateBadge() {
    var badge = $('library-badge');
    if (!badge) return;
    badge.textContent = String(state.updates.length);
    badge.hidden = !state.updates.length;
  }

  function init() {
    var btn = $('btn-library');
    if (btn) btn.addEventListener('click', open);
    var closeBtn = $('library-close');
    if (closeBtn) closeBtn.addEventListener('click', close);
    var modal = $('library-modal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) close(); });

    var q = $('library-q');
    if (q) {
      q.addEventListener('input', function () { state.query = q.value; render(); });
      q.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Escape') close(); });
    }
    var scanDir = $('library-scan-dir');
    if (scanDir) {
      scanDir.addEventListener('click', function () {
        scanDir.disabled = true;
        Promise.resolve(scanDirectory()).catch(function (e) {
          FD.toast((e && e.message) || '폴더를 읽지 못했어요', true);
          state.scanning = false;
          state.status = (e && e.message) || '폴더를 읽지 못했어요';
          renderStatus();
        }).then(function () { scanDir.disabled = false; });
      });
    }
    var files = $('library-files');
    if (files) {
      files.addEventListener('change', function (e) {
        var list = e.target.files;
        if (!list || !list.length) return;
        scanFiles(list).then(function (r) {
          FD.toast(r.files + '개 파일 · ' + r.slides + '장을 색인했어요');
        }).catch(function (err) {
          FD.toast((err && err.message) || '스캔하지 못했어요', true);
          state.scanning = false;
          renderStatus();
        });
        e.target.value = '';
      });
    }
    var bridge = $('library-bridge');
    if (bridge) {
      bridge.addEventListener('click', function () {
        bridge.disabled = true;
        bridgeConnect().catch(function () {}).then(function () { bridge.disabled = false; });
      });
    }
    var reset = $('library-reset');
    if (reset) {
      reset.addEventListener('click', function () {
        if (!window.confirm('자료함 색인을 비울까요? (원본 .pptx 파일은 그대로입니다)')) return;
        clear().then(function () { FD.toast('자료함 색인을 비웠습니다'); });
      });
    }
    document.querySelectorAll('[data-lib-tag]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.tag = b.dataset.libTag;
        document.querySelectorAll('[data-lib-tag]').forEach(function (x) { x.classList.toggle('active', x === b); });
        render();
      });
    });
    var ft = $('lib-filter-table'); if (ft) ft.addEventListener('change', function () { state.table = ft.checked; render(); });
    var fc = $('lib-filter-chart'); if (fc) fc.addEventListener('change', function () { state.chart = fc.checked; render(); });
    var fv = $('lib-filter-versions'); if (fv) fv.addEventListener('change', function () { state.versionsOnly = fv.checked; render(); });

    loadEntries().then(function () { return checkUpdates(); }).then(updateBadge).catch(function () {});
  }

  FD.library = {
    init: init,
    open: open,
    close: close,
    isOpen: function () { var m = $('library-modal'); return !!(m && !m.hidden); },
    scanFiles: scanFiles,
    scanDirectory: scanDirectory,
    search: search,
    all: function () { return loadEntries().then(function () { return state.entries; }); },
    groups: function () { return Promise.resolve(state.groups); },
    insert: insert,
    setTag: setTag,
    clear: clear,
    checkUpdates: checkUpdates,
    status: status,
    groupKeyFor: groupKeyFor,
    textOfSlide: textOfSlide,
    render: render,
    bridgeConnect: bridgeConnect
  };
})(window.FD);
