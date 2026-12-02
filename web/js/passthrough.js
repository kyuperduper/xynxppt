/* XynxPPT — 원본 .pptx 패스스루 (미수정 슬라이드의 OOXML 을 그대로 보존)
 *
 * 왜 필요한가
 *   기존 .pptx 를 열어 몇 장만 고쳐 다시 내보내면, 예전에는 40장 전부를 모델에서 다시 그렸습니다.
 *   그러면 고치지 않은 장의 SmartArt·차트·커스텀 도형·레이아웃 장식·그림이 우리가 이해한 범위만큼
 *   단순화되어 사라집니다. 이 모듈은 **건드리지 않은 장은 원본 XML 바이트 그대로** 내보냅니다.
 *
 * 흐름
 *   1) 불러오기(importer) — 원본 .pptx 바이트를 IndexedDB 'passthrough' 스토어에 보관하고,
 *      슬라이드마다 `passthrough: { archiveId, slidePath, digest }` 를 남깁니다.
 *   2) 수정 판정 — 내보내기 시점에 슬라이드 모델을 정규화해 해시(digest)를 다시 계산합니다.
 *      같으면 미수정(순서 이동·열람만 한 장 포함), 다르면 새로 만듭니다.
 *      되돌리기로 원상복구한 장은 다시 미수정으로 돌아갑니다(해시 기반이라 자연스럽습니다).
 *   3) 패키징 — PptxGenJS 가 만든 .pptx(ZIP)를 바탕으로,
 *      미수정 슬라이드는 원본 `ppt/slides/slideX.xml` + `slideX.xml.rels` 를 그대로 넣고,
 *      참조 중인 레이아웃·마스터·테마·미디어·차트·SmartArt(dgm)·노트 파트를 충돌 없는 새 경로로
 *      복사한 뒤 관계(Target)만 다시 씁니다. 슬라이드 XML 자체는 한 바이트도 바뀌지 않습니다.
 *   4) 마무리 — `[Content_Types].xml`, `ppt/presentation.xml`(sldMasterIdLst·sldSz),
 *      `ppt/_rels/presentation.xml.rels` 를 실제 파트와 맞춥니다.
 */
(function (FD) {
  'use strict';

  var MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  var REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
  var REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  var MAX_ARCHIVE_CACHE = 3;

  /* ─────────────────────────── 경로 · XML 유틸 ─────────────────────────── */

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dirOf(p) {
    var i = String(p).lastIndexOf('/');
    return i < 0 ? '' : String(p).slice(0, i);
  }

  function relsPathFor(p) {
    var i = String(p).lastIndexOf('/');
    return (i < 0 ? '' : String(p).slice(0, i) + '/') + '_rels/' + String(p).slice(i + 1) + '.rels';
  }

  /* 관계 Target → 패키지 안 절대 경로 ("/ppt/x" 는 루트 기준, 그 밖에는 파트 폴더 기준) */
  function resolveTarget(basePath, target) {
    if (!target) return null;
    if (/^https?:/i.test(target) || /^data:/i.test(target)) return target;
    var dir = dirOf(basePath);
    var t = String(target).replace(/\\/g, '/');
    var parts = t.charAt(0) === '/' ? [] : dir.split('/').filter(function (s) { return s !== ''; });
    t.split('/').forEach(function (seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    });
    return parts.join('/');
  }

  /* 파트 A 가 파트 B 를 가리키는 상대 Target 문자열 */
  function relativeTarget(fromPart, toPart) {
    var from = dirOf(fromPart).split('/').filter(Boolean);
    var to = String(toPart).split('/').filter(Boolean);
    var file = to.pop();
    var i = 0;
    while (i < from.length && i < to.length && from[i] === to[i]) i++;
    var up = [];
    for (var k = i; k < from.length; k++) up.push('..');
    return up.concat(to.slice(i)).concat([file]).join('/');
  }

  function attrMap(text) {
    var out = {}, re = /([A-Za-z0-9:_.-]+)\s*=\s*"([^"]*)"/g, m;
    while ((m = re.exec(String(text || '')))) out[m[1]] = m[2];
    return out;
  }

  function parseRels(text) {
    var out = [], re = /<Relationship\s+([^>]*?)\/?>/g, m;
    while ((m = re.exec(String(text || '')))) {
      var a = attrMap(m[1]);
      if (!a.Id) continue;
      out.push({ Id: a.Id, Type: a.Type || '', Target: a.Target || '', TargetMode: a.TargetMode || null });
    }
    return out;
  }

  function buildRels(list) {
    var out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Relationships xmlns="' + REL_NS + '">'];
    list.forEach(function (r) {
      out.push('<Relationship Id="' + esc(r.Id) + '" Type="' + esc(r.Type) + '" Target="' + esc(r.Target) + '"' +
        (r.TargetMode ? ' TargetMode="' + esc(r.TargetMode) + '"' : '') + '/>');
    });
    out.push('</Relationships>');
    return out.join('');
  }

  function parseContentTypes(text) {
    var ct = { defaults: {}, overrides: {}, defOrder: [], ovOrder: [] };
    var re = /<(Default|Override)\s+([^>]*?)\/?>/g, m;
    while ((m = re.exec(String(text || '')))) {
      var a = attrMap(m[2]);
      if (m[1] === 'Default' && a.Extension) {
        var ext = String(a.Extension).toLowerCase();
        if (ct.defaults[ext] == null) {
          ct.defaults[ext] = a.ContentType || '';
          ct.defOrder.push(ext);
        }
      } else if (m[1] === 'Override' && a.PartName) {
        if (ct.overrides[a.PartName] == null) ct.ovOrder.push(a.PartName);
        ct.overrides[a.PartName] = a.ContentType || '';
      }
    }
    return ct;
  }

  function buildContentTypes(ct) {
    var out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'];
    ct.defOrder.forEach(function (ext) {
      out.push('<Default Extension="' + esc(ext) + '" ContentType="' + esc(ct.defaults[ext]) + '"/>');
    });
    ct.ovOrder.forEach(function (pn) {
      out.push('<Override PartName="' + esc(pn) + '" ContentType="' + esc(ct.overrides[pn]) + '"/>');
    });
    out.push('</Types>');
    return out.join('');
  }

  function splitName(path) {
    var dir = dirOf(path);
    var file = String(path).slice(dir ? dir.length + 1 : 0);
    var m = /^(.*?)([0-9]+)(\.[^.]+)?$/.exec(file);
    if (m) return { dir: dir, prefix: m[1], num: parseInt(m[2], 10), ext: m[3] || '' };
    var m2 = /^(.*?)(\.[^.]+)?$/.exec(file) || [];
    return { dir: dir, prefix: m2[1] || file, num: 0, ext: m2[2] || '' };
  }

  /* ─────────────────────────── 수정 판정 (digest) ───────────────────────────
   * 슬라이드 모델을 정규화(키 정렬)해 해시합니다.
   * - `id`/`passthrough` 는 뺍니다: 복제·병합에서 id 만 새로 붙은 슬라이드는 내용이 같으므로
   *   원본 그대로 내보내도 됩니다.
   * - 순서 이동·삭제는 슬라이드 내용을 바꾸지 않으므로 미수정으로 남습니다.
   */
  function canon(v) {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return v.map(canon);
    if (typeof v === 'object') {
      var out = {};
      Object.keys(v).sort().forEach(function (k) {
        if (k === 'id' || k === 'passthrough') return;
        if (v[k] === undefined) return;
        out[k] = canon(v[k]);
      });
      return out;
    }
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    return v;
  }

  function hash64(str) {
    var h1 = 0x811c9dc5, h2 = 0xc2b2ae35;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 ^= c;
      h1 = (h1 + ((h1 << 1) + (h1 << 4) + (h1 << 7) + (h1 << 8) + (h1 << 24))) >>> 0;
      h2 = Math.imul(h2 ^ c, 16777619) >>> 0;
    }
    return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-8);
  }

  function digestSlide(slide) {
    if (!slide) return '';
    var json = JSON.stringify(canon(slide));
    return hash64(json) + '.' + json.length.toString(36);
  }

  function isUnmodified(slide) {
    var p = slide && slide.passthrough;
    return !!(p && p.archiveId && p.slidePath && p.digest && p.digest === digestSlide(slide));
  }

  /* ─────────────────────────── 원본 아카이브 캐시 ─────────────────────────── */

  var cache = {};       /* archiveId → { id, zip, cx, cy, ct, name } */
  var cacheOrder = [];

  function remember(entry) {
    cache[entry.id] = entry;
    cacheOrder = cacheOrder.filter(function (id) { return id !== entry.id; });
    cacheOrder.push(entry.id);
    while (cacheOrder.length > MAX_ARCHIVE_CACHE) delete cache[cacheOrder.shift()];
    return entry;
  }

  function emptyCT() { return { defaults: {}, overrides: {}, defOrder: [], ovOrder: [] }; }

  function readSldSize(zip) {
    var f = zip.file('ppt/presentation.xml');
    if (!f) return Promise.resolve(null);
    return f.async('string').then(function (text) {
      var m = /<p:sldSz\b[^>]*>/.exec(text);
      if (!m) return null;
      var a = attrMap(m[0]);
      var cx = parseInt(a.cx, 10), cy = parseInt(a.cy, 10);
      return (cx > 0 && cy > 0) ? { cx: cx, cy: cy } : null;
    }, function () { return null; });
  }

  function loadArchive(id) {
    if (cache[id]) return Promise.resolve(cache[id]);
    if (!FD.store || !FD.store.ptGet || typeof JSZip === 'undefined') return Promise.resolve(null);
    return FD.store.ptGet(id).then(function (rec) {
      if (!rec || !rec.bytes) return null;
      return JSZip.loadAsync(rec.bytes).then(function (zip) {
        var ctFile = zip.file('[Content_Types].xml');
        var ctJob = ctFile ? ctFile.async('string').then(parseContentTypes, emptyCT) : Promise.resolve(emptyCT());
        return Promise.all([readSldSize(zip), ctJob]).then(function (res) {
          if (!res[0]) return null;
          return remember({ id: id, zip: zip, cx: res[0].cx, cy: res[0].cy, ct: res[1], name: rec.name || '' });
        });
      });
    }).catch(function () { return null; });
  }

  /* ─────────────────────────── 내보내기 준비 ─────────────────────────── */

  var STANDARD = [
    { cx: 12192000, cy: 6858000 },        /* LAYOUT_WIDE (13.333 x 7.5in) */
    { cx: 9144000, cy: 6858000 }          /* LAYOUT_4x3  (10 x 7.5in) */
  ];

  function uniq(list) {
    var seen = {}, out = [];
    list.forEach(function (v) { if (v && !seen[v]) { seen[v] = 1; out.push(v); } });
    return out;
  }

  /* doc → { items, archives, target, emuPerPx, layoutSize, summary } */
  function prepare(doc, opts) {
    opts = opts || {};
    var items = (doc.slides || []).map(function (slide) {
      var p = slide.passthrough;
      var hasSource = !!(!opts.noPassthrough && p && p.archiveId && p.slidePath);
      var same = hasSource && !!p.digest && p.digest === digestSlide(slide);
      return {
        slide: slide,
        archiveId: hasSource ? p.archiveId : null,
        slidePath: hasSource ? p.slidePath : null,
        eligible: same,
        reason: same ? '' : (opts.noPassthrough ? 'option' : (!hasSource ? 'no-archive' : 'modified'))
      };
    });

    var archiveIds = uniq(items.map(function (it) { return it.eligible ? it.archiveId : null; }));
    return Promise.all(archiveIds.map(loadArchive)).then(function (loaded) {
      var archives = {};
      loaded.forEach(function (a) { if (a) archives[a.id] = a; });

      var docRatio = (doc.slideW || 1280) / (doc.slideH || 720);
      var votes = {};
      items.forEach(function (it) {
        if (!it.eligible) return;
        var a = archives[it.archiveId];
        if (!a || !a.zip.file(it.slidePath)) { it.eligible = false; it.reason = 'missing'; return; }
        var key = a.cx + 'x' + a.cy;
        votes[key] = (votes[key] || 0) + 1;
      });

      var target = null, best = 0;
      Object.keys(votes).forEach(function (key) {
        var parts = key.split('x');
        var cx = parseInt(parts[0], 10), cy = parseInt(parts[1], 10);
        if (Math.abs(cx / cy - docRatio) > 0.02) return;       /* 비율이 다르면 좌표가 어긋난다 */
        if (votes[key] > best) { best = votes[key]; target = { cx: cx, cy: cy }; }
      });

      items.forEach(function (it) {
        if (!it.eligible) return;
        var a = archives[it.archiveId];
        if (!target || a.cx !== target.cx || a.cy !== target.cy) { it.eligible = false; it.reason = 'size'; }
      });

      var preserved = items.filter(function (it) { return it.eligible; }).length;
      var summary = { total: items.length, preserved: preserved, rebuilt: items.length - preserved, reasons: {}, size: target };
      items.forEach(function (it) {
        if (it.eligible) return;
        summary.reasons[it.reason || 'other'] = (summary.reasons[it.reason || 'other'] || 0) + 1;
      });

      var standard = null;
      if (target) {
        STANDARD.forEach(function (s) {
          if (Math.abs(s.cx - target.cx) <= 2 && Math.abs(s.cy - target.cy) <= 2) standard = s;
        });
      }

      return {
        items: items,
        archives: archives,
        target: target,
        emuPerPx: target ? target.cx / (doc.slideW || 1280) : (914400 / 96),
        layoutSize: (target && !standard) ? { cx: target.cx, cy: target.cy } : null,
        summary: summary
      };
    });
  }

  /* ─────────────────────────── 패키지 병합 ─────────────────────────── */

  function Writer(gen, ctx) {
    this.gen = gen;
    this.ctx = ctx;
    this.taken = {};                        /* 소문자 경로 → true */
    var files = gen.files || {};
    Object.keys(files).forEach(function (p) {
      if (!files[p].dir) this.taken[p.toLowerCase()] = true;
    }, this);
    this.removed = [];
    this.state = {};                        /* archiveId → { map, slotMap, copied, pending } */
    this.jobs = [];                         /* 복사 작업 (generate 전에 모두 기다린다) */
    this.notesMaster = gen.file('ppt/notesMasters/notesMaster1.xml') ? 'ppt/notesMasters/notesMaster1.xml' : null;
  }

  Writer.prototype.st = function (id) {
    if (!this.state[id]) this.state[id] = { map: {}, slotMap: {}, copied: [], pending: {} };
    return this.state[id];
  };

  /* 원본 경로 → 새 경로 (충돌 없는 번호). 같은 원본은 같은 새 경로로 모인다 */
  Writer.prototype.assign = function (aid, origPath) {
    var st = this.st(aid);
    if (st.map[origPath]) return st.map[origPath];
    var parsed = splitName(origPath);
    var dir = parsed.dir ? parsed.dir + '/' : '';
    var n = parsed.num;
    var candidate;
    do {
      candidate = dir + parsed.prefix + (n ? n : '') + parsed.ext;
      n = n ? n + 1 : 1;
    } while (this.taken[candidate.toLowerCase()]);
    this.taken[candidate.toLowerCase()] = true;
    st.map[origPath] = candidate;
    return candidate;
  };

  Writer.prototype.removePart = function (path) {
    if (!this.gen.file(path)) return;
    this.gen.remove(path);
    this.removed.push('/' + path);
    var rels = relsPathFor(path);
    if (this.gen.file(rels)) {
      this.gen.remove(rels);
      this.removed.push('/' + rels);
    }
  };

  /* 관계 목록을 새 위치 기준으로 다시 씀 (자식 복사는 예약만 하고 기다리지 않는다 — 순환 관계) */
  Writer.prototype.rewrite = function (aid, origPart, newPart, relsText) {
    var self = this;
    var st = this.st(aid);
    var archive = this.ctx.archives[aid];
    var out = [];

    parseRels(relsText).forEach(function (rel) {
      if (rel.TargetMode === 'External') { out.push(rel); return; }
      var abs = resolveTarget(origPart, rel.Target);
      if (!abs) { out.push(rel); return; }

      if (/\/slide$/.test(rel.Type)) {
        var slot = abs === origPart ? newPart : st.slotMap[abs];
        if (!slot) return;                                   /* 이번에 나가지 않는 슬라이드 — 관계를 끊는다 */
        out.push({ Id: rel.Id, Type: rel.Type, Target: relativeTarget(newPart, slot) });
        return;
      }
      if (/\/notesMaster$/.test(rel.Type)) {
        /* 노트 마스터는 패키지에 하나만 — PptxGenJS 의 것을 쓴다 */
        if (self.notesMaster) out.push({ Id: rel.Id, Type: rel.Type, Target: relativeTarget(newPart, self.notesMaster) });
        return;
      }
      if (/\/presentation$/.test(rel.Type)) return;
      if (!archive.zip.file(abs)) return;                    /* 끊어진 관계는 옮기지 않는다 */

      var newTarget = self.assign(aid, abs);
      out.push({ Id: rel.Id, Type: rel.Type, Target: relativeTarget(newPart, newTarget) });
      self.copyPart(aid, abs);
    });

    return buildRels(out);
  };

  /* 파트 + 그 관계를 복사한다 (한 번만). 완료는 this.jobs 로 기다린다 */
  Writer.prototype.copyPart = function (aid, origPath) {
    var self = this;
    var archive = this.ctx.archives[aid];
    if (!archive) return null;
    var st = this.st(aid);
    if (st.pending[origPath]) return st.pending[origPath];

    var newPath = this.assign(aid, origPath);
    var file = archive.zip.file(origPath);
    if (!file) return null;

    var job = file.async('uint8array').then(function (bytes) {
      self.gen.file(newPath, bytes);
      st.copied.push({ orig: origPath, next: newPath });
      var relsFile = archive.zip.file(relsPathFor(origPath));
      if (!relsFile) return newPath;
      return relsFile.async('string').then(function (text) {
        return self.rewrite(aid, origPath, newPath, text);
      }).then(function (relsOut) {
        if (relsOut) self.gen.file(relsPathFor(newPath), relsOut);
        return newPath;
      });
    });
    st.pending[origPath] = job;
    this.jobs.push(job);
    return job;
  };

  /* 슬라이드 한 장을 원본 그대로 옮긴다 */
  Writer.prototype.doSlot = function (item, index) {
    var self = this;
    var aid = item.archiveId;
    var archive = this.ctx.archives[aid];
    var newPath = 'ppt/slides/slide' + (index + 1) + '.xml';
    var file = archive.zip.file(item.slidePath);

    /* PptxGenJS 가 이 자리에 만들어 둔 노트 페이지는 지운다 (원본 노트로 대체) */
    this.removePart('ppt/notesSlides/notesSlide' + (index + 1) + '.xml');

    var job = file.async('uint8array').then(function (bytes) {
      self.gen.file(newPath, bytes);
      var relsPath = relsPathFor(newPath);
      if (self.gen.file(relsPath)) self.gen.remove(relsPath);
      var relsFile = archive.zip.file(relsPathFor(item.slidePath));
      if (!relsFile) return newPath;
      return relsFile.async('string').then(function (text) {
        return self.rewrite(aid, item.slidePath, newPath, text);
      }).then(function (relsOut) {
        self.gen.file(relsPath, relsOut);
        return newPath;
      });
    });
    this.jobs.push(job);
    return job;
  };

  /* 복사해 온 슬라이드 마스터를 presentation.xml 의 sldMasterIdLst 에 등록 */
  Writer.prototype.registerMasters = function () {
    var self = this;
    var masters = [];
    Object.keys(this.state).forEach(function (aid) {
      self.state[aid].copied.forEach(function (row) {
        if (/^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(row.next)) masters.push(row.next);
      });
    });
    if (!masters.length) return Promise.resolve(false);

    var presPath = 'ppt/presentation.xml';
    var relsPath = 'ppt/_rels/presentation.xml.rels';
    var presFile = this.gen.file(presPath);
    var relsFile = this.gen.file(relsPath);
    if (!presFile || !relsFile) return Promise.resolve(false);

    return Promise.all([presFile.async('string'), relsFile.async('string')]).then(function (res) {
      var pres = res[0];
      var rels = parseRels(res[1]);
      var maxRid = 0;
      rels.forEach(function (r) {
        var m = /^rId(\d+)$/.exec(r.Id);
        if (m) maxRid = Math.max(maxRid, parseInt(m[1], 10));
      });
      var maxId = 2147483647;
      var idRe = /<p:sldMasterId\b[^>]*\bid="(\d+)"/g, im;
      while ((im = idRe.exec(pres))) maxId = Math.max(maxId, parseInt(im[1], 10));

      var block = '';
      masters.forEach(function (target) {
        if (rels.some(function (r) { return resolveTarget(presPath, r.Target) === target; })) return;
        maxRid += 1;
        maxId += 1;
        var rid = 'rId' + maxRid;
        rels.push({ Id: rid, Type: REL_BASE + 'slideMaster', Target: relativeTarget(presPath, target) });
        block += '<p:sldMasterId id="' + maxId + '" r:id="' + rid + '"/>';
      });
      if (!block) return false;

      if (/<p:sldMasterIdLst\b[^>]*>/.test(pres)) {
        pres = pres.replace(/<p:sldMasterIdLst\b[^>]*>/, function (tag) { return tag + block; });
      } else {
        pres = pres.replace(/(<p:sldIdLst\b)/, '<p:sldMasterIdLst>' + block + '</p:sldMasterIdLst>$1');
      }
      self.gen.file(presPath, pres);
      self.gen.file(relsPath, buildRels(rels));
      return true;
    });
  };

  /* 실제 파트와 Content_Types 를 맞춘다 */
  Writer.prototype.finalizeContentTypes = function () {
    var self = this;
    var ctFile = this.gen.file('[Content_Types].xml');
    if (!ctFile) return Promise.resolve(false);
    return ctFile.async('string').then(function (text) {
      var ct = parseContentTypes(text);

      Object.keys(self.state).forEach(function (aid) {
        var archive = self.ctx.archives[aid];
        if (!archive) return;
        self.state[aid].copied.forEach(function (row) {
          var ext = (row.next.split('.').pop() || '').toLowerCase();
          var type = archive.ct.overrides['/' + row.orig] || archive.ct.defaults[ext];
          if (!type) return;
          if (ct.defaults[ext] === type) return;               /* 기본 확장자로 충분 */
          var pn = '/' + row.next;
          if (ct.overrides[pn] == null) ct.ovOrder.push(pn);
          ct.overrides[pn] = type;
        });
      });

      self.removed.forEach(function (pn) {
        if (ct.overrides[pn] == null) return;
        delete ct.overrides[pn];
        ct.ovOrder = ct.ovOrder.filter(function (x) { return x !== pn; });
      });

      /* 실제로 없는 파트를 가리키는 Override 는 버린다 (패키지 무결성) */
      ct.ovOrder = ct.ovOrder.filter(function (pn) {
        if (!/^\//.test(pn)) return false;
        if (!self.gen.file(pn.slice(1))) { delete ct.overrides[pn]; return false; }
        return true;
      });

      self.gen.file('[Content_Types].xml', buildContentTypes(ct));
      return true;
    });
  };

  Writer.prototype.patchSlideSize = function () {
    var target = this.ctx.target;
    var file = this.gen.file('ppt/presentation.xml');
    if (!target || !file) return Promise.resolve(false);
    return file.async('string').then(function (text) {
      var next = text.replace(/<p:sldSz\b[^>]*\/?>/, '<p:sldSz cx="' + target.cx + '" cy="' + target.cy + '"/>');
      if (next === text) return false;
      // 같은 경로로 다시 써 넣는다 (JSZip 은 마지막 쓰기가 이긴다)
      return next;
    });
  };

  /* 복사 작업은 진행하면서 새 작업을 낳는다 (마스터 → 레이아웃 → …). 빌 때까지 기다린다 */
  Writer.prototype.drain = function () {
    var self = this;
    var seen = 0;
    function step() {
      var batch = self.jobs.slice(seen);
      if (!batch.length) return Promise.resolve();
      seen = self.jobs.length;
      return Promise.all(batch).then(step);
    }
    return step();
  };

  Writer.prototype.run = function () {
    var self = this;
    var ctx = this.ctx;

    /* 슬라이드 원본 경로 → 이번 출력의 슬라이드 경로 */
    ctx.items.forEach(function (it, i) {
      if (!it.eligible) return;
      self.st(it.archiveId).slotMap[it.slidePath] = 'ppt/slides/slide' + (i + 1) + '.xml';
    });

    return Promise.all(ctx.items.map(function (it, i) {
      return it.eligible ? self.doSlot(it, i) : null;
    })).then(function () {
      return self.drain();
    }).then(function () {
      /* 마스터 파트가 다 복사된 뒤에 presentation.xml 에 등록한다 */
      return self.registerMasters();
    }).then(function () {
      return self.drain();
    }).then(function () {
      return self.finalizeContentTypes();
    }).then(function () {
      return self.patchSlideSize();
    }).then(function (next) {
      if (typeof next === 'string') self.gen.file('ppt/presentation.xml', next);
    });
  };

  /* 원본 병합 없이 나가는 패키지도 Content_Types 를 실제 파트와 맞춘다.
   * (PptxGenJS 가 존재하지 않는 slideMaster2/3… Override 를 남기는 경우가 있다) */
  function tidy(blob) {
    if (typeof JSZip === 'undefined') return Promise.resolve(blob);
    return JSZip.loadAsync(blob).then(function (zip) {
      var ctFile = zip.file('[Content_Types].xml');
      if (!ctFile) return blob;
      return ctFile.async('string').then(function (text) {
        var ct = parseContentTypes(text);
        var before = ct.ovOrder.length;
        ct.ovOrder = ct.ovOrder.filter(function (pn) {
          if (!/^\//.test(pn)) return false;
          if (!zip.file(pn.slice(1))) { delete ct.overrides[pn]; return false; }
          return true;
        });
        if (ct.ovOrder.length === before) return blob;
        zip.file('[Content_Types].xml', buildContentTypes(ct));
        return zip.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
      });
    }).catch(function () { return blob; });
  }

  function merge(genBlob, ctx) {
    if (!ctx || !ctx.summary || !ctx.summary.preserved) {
      return Promise.resolve({ blob: genBlob, summary: ctx ? ctx.summary : null });
    }
    return JSZip.loadAsync(genBlob).then(function (gen) {
      var writer = new Writer(gen, ctx);
      return writer.run().then(function () {
        return gen.generateAsync({ type: 'blob', mimeType: MIME, compression: 'DEFLATE' });
      }).then(function (blob) {
        return { blob: blob, summary: ctx.summary };
      });
    });
  }

  /* ─────────────────────────── 공개 API ─────────────────────────── */

  FD.passthrough = {
    MIME: MIME,
    digestSlide: digestSlide,
    isUnmodified: isUnmodified,
    prepare: prepare,
    merge: merge,
    tidy: tidy,
    loadArchive: loadArchive,
    resolveTarget: resolveTarget,
    relativeTarget: relativeTarget,
    relsPathFor: relsPathFor,
    parseContentTypes: parseContentTypes,

    /* 지금 문서에서 원본 그대로 나갈 장 / 새로 만들 장 */
    counts: function (doc) {
      doc = doc || (FD.model && FD.model.doc);
      if (!doc) return { total: 0, preserved: 0, rebuilt: 0 };
      var preserved = 0;
      (doc.slides || []).forEach(function (s) { if (isUnmodified(s)) preserved += 1; });
      return { total: (doc.slides || []).length, preserved: preserved, rebuilt: (doc.slides || []).length - preserved };
    }
  };
})(window.FD);
