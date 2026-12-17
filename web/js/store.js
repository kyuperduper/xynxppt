/* figdeck — persistence: IndexedDB (xynxppt-db) with a localStorage fallback + v1 migration
 *
 * 읽기 결과는 세 가지로 구분합니다: 'ok'(문서 있음) · 'not_found'(저장된 문서 없음) · 'error'(읽기 실패).
 * 읽기 실패는 "문서가 없다"와 다르므로, 호출자(모델)가 기본 덱으로 덮어쓰지 않도록 반드시 구분해야 합니다.
 *
 * 문서는 {docId, rev}를 가집니다. 저장 직전에 저장 슬롯의 rev를 확인해서, 다른 탭이 먼저 저장해
 * rev가 달라졌으면 덮어쓰지 않고 내 편집을 '충돌 사본'으로 복구 기록에 보존합니다.
 *
 * 복구 기록(스냅샷): kv 저장소에 'snap.<id>'로 문서 사본을, 'snap.index'에 목록(메타)을 둡니다.
 * 최대 20개까지 보관하며 오래된 것부터 지웁니다.
 *
 * 원본 보관(passthrough, v3): 불러온 .pptx 바이트를 'passthrough' 스토어에 그대로 둡니다.
 * 문서 모델은 슬라이드마다 {archiveId, slidePath, digest}만 들고, 내보낼 때 원본 XML을 꺼내 씁니다.
 * 용량을 위해 한 파일 24MB·전체 64MB·4개까지로 제한하고 오래된 것부터 지웁니다.
 */
(function (FD) {
  'use strict';

  var DB_NAME = 'xynxppt-db';
  var DB_VERSION = 3;
  var STORE = 'kv';
  var LIB_STORE = 'library';        /* 슬라이드 자료함 색인 — 본문 저장소와 분리 */
  var PTX_STORE = 'passthrough';    /* 불러온 .pptx 원본 바이트 — 문서와 분리 */
  var LEGACY_KEY = 'figdeck.doc.v1';
  var DOC_META = 'doc.meta';
  var SNAP_PREFIX = 'snap.';
  var SNAP_INDEX = 'snap.index';
  var MAX_SNAPSHOTS = 20;
  var PTX_INDEX = 'passthrough.index';
  var PTX_MAX_ARCHIVES = 4;
  var PTX_MAX_BYTES = 24 * 1024 * 1024;        /* 한 파일 */
  var PTX_MAX_TOTAL = 64 * 1024 * 1024;        /* 전체 */

  var native = window.xynxDesktop && window.xynxDesktop.workspaceVersion === 1 ? window.xynxDesktop : null;
  function nativeFetch(route,opts){
    opts=opts||{};
    return fetch(native.bridgeBase+'/workspace/'+route,Object.assign({},opts,{
      redirect:'error',cache:'no-store',
      headers:Object.assign({'X-Xynx-Token':native.bridgeToken},opts.headers||{})
    })).then(function(res){
      if(res.ok)return res;
      return res.json().catch(function(){return {};}).then(function(error){
        var problem=new Error(error.error||'로컬 원본 보관 또는 저장소 읽기에 실패했습니다 ('+res.status+')');
        problem.status=res.status; throw problem;
      });
    });
  }
  function nativeJson(route,opts){return nativeFetch(route,opts).then(function(res){return res.json();});}
  function nativeState(k){return /^(?:doc|doc\.meta|snap\.[a-zA-Z0-9_.-]{1,96})$/.test(k);}
  function jsonOpts(method,body){return {method:method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};}

  function promisify(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('IndexedDB 오류')); };
    });
  }

  var store = {
    db: null,
    mode: 'idb',        /* 'idb' | 'local' — local is the graceful fallback */
    migrated: false,
    ready: false,
    lastError: null,
    docMeta: { docId: null, rev: 0 },   /* this tab's baseline: 마지막으로 읽거나 쓴 문서 버전 */
    lastSave: null,                     /* {docId, rev, at} */

    open: function () {
      var self = this;
      if (this.ready) return Promise.resolve(this);
      return new Promise(function (resolve) {
        var settled = false;
        function fallback(err) {
          if (settled) return;
          settled = true;
          self.mode = 'local';
          self.lastError = err ? String(err.message || err) : 'IndexedDB 사용 불가';
          self.ready = true;
          resolve(self);
        }
        var req;
        try {
          if (!window.indexedDB) return fallback(new Error('IndexedDB 없음'));
          req = window.indexedDB.open(DB_NAME, DB_VERSION);
        } catch (e) { return fallback(e); }

        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
          if (!db.objectStoreNames.contains(LIB_STORE)) {
            var lib = db.createObjectStore(LIB_STORE, { keyPath: 'id' });
            lib.createIndex('groupKey', 'groupKey', { unique: false });
            lib.createIndex('tag', 'tag', { unique: false });
            lib.createIndex('sourceFile', 'sourceFile', { unique: false });
          }
          if (!db.objectStoreNames.contains(PTX_STORE)) db.createObjectStore(PTX_STORE, { keyPath: 'id' });
        };
        req.onerror = function () { fallback(req.error); };
        req.onblocked = function () { fallback(new Error('IndexedDB blocked')); };
        req.onsuccess = function () {
          if (settled) return;
          settled = true;
          self.db = req.result;
          self.mode = 'idb';
          self.ready = true;
          self.migrate().then(function () { resolve(self); }, function () { resolve(self); });
        };
      });
    },

    /* one-time move of a deck saved by the localStorage version */
    migrate: function () {
      var self = this;
      if (native || this.mode !== 'idb') return Promise.resolve(false);
      return this.read('doc').then(function (res) {
        if (res.status !== 'not_found') return false;      /* 문서가 있거나 읽지 못했으면 건드리지 않는다 */
        var raw = null;
        try { raw = window.localStorage.getItem(LEGACY_KEY); } catch (e) { raw = null; }
        if (!raw) return false;
        var parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
        if (!parsed || !parsed.slides) return false;
        var docId = parsed.docId || FD.uid('doc_');
        parsed.docId = docId;
        parsed.rev = 0;
        return self.set('doc', { kind: 'figdeck-doc', docId: docId, rev: 1, doc: parsed })
          .then(function () { return self.set(DOC_META, { docId: docId, rev: 1, updatedAt: new Date().toISOString() }); })
          .then(function () { return self.set('migratedFrom.localStorage.v1', new Date().toISOString()); })
          .then(function () {
            try { window.localStorage.removeItem(LEGACY_KEY); } catch (e) { /* ignore */ }
            self.migrated = true;
            FD.bus && FD.bus.emit('store-migrated');
            return true;
          });
      });
    },

    /* ───────────── primitive reads: ok / not_found / error ───────────── */
    read: function (key) {
      var self = this;
      if(native&&nativeState(key))return nativeJson('state/'+encodeURIComponent(key)).catch(function(error){
        self.lastError=error.message;return {status:'error',value:null,error:error.message};
      });
      if (this.mode !== 'idb' || !this.db) return this._localRead(key);
      return new Promise(function (resolve) {
        var tx, req;
        try {
          tx = self.db.transaction(STORE, 'readonly');
          req = tx.objectStore(STORE).get(key);
        } catch (e) {
          self.lastError = String((e && e.message) || e);
          return resolve({ status: 'error', value: null, error: self.lastError });
        }
        var settled = false;
        function fail(err) {
          if (settled) return;
          settled = true;
          self.lastError = String((err && err.message) || err || 'IndexedDB 읽기 실패');
          resolve({ status: 'error', value: null, error: self.lastError });
        }
        tx.onabort = function () { fail(tx.error); };
        tx.onerror = function () { fail(tx.error); };
        req.onerror = function () { fail(req.error); };
        req.onsuccess = function () {
          if (settled) return;
          settled = true;
          if (req.result == null) return resolve({ status: 'not_found', value: null });
          resolve({ status: 'ok', value: req.result });
        };
      });
    },

    _localRead: function (key) {
      var raw;
      try {
        raw = window.localStorage.getItem('fd.' + key);
      } catch (e) {
        this.lastError = String((e && e.message) || e);
        return Promise.resolve({ status: 'error', value: null, error: this.lastError });
      }
      if (raw == null) return Promise.resolve({ status: 'not_found', value: null });
      try {
        return Promise.resolve({ status: 'ok', value: JSON.parse(raw) });
      } catch (e) {
        this.lastError = '저장된 값이 손상되었습니다: ' + ((e && e.message) || e);
        return Promise.resolve({ status: 'error', value: null, error: this.lastError });
      }
    },

    /* legacy read: 값 또는 null */
    get: function (key) {
      return this.read(key).then(function (res) { return res.status === 'ok' ? res.value : null; });
    },

    set: function (key, value) {
      if(native&&nativeState(key))return nativeJson('state/'+encodeURIComponent(key),jsonOpts('PUT',value)).then(function(){return true;});
      if (this.mode !== 'idb' || !this.db) return this._localSet(key, value);
      var self = this;
      try {
        var tx = this.db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        return new Promise(function (resolve, reject) {
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () {
            self.lastError = String((tx.error && tx.error.message) || 'IndexedDB 쓰기 실패');
            reject(tx.error || new Error(self.lastError));
          };
          tx.onabort = function () { reject(tx.error || new Error('IndexedDB 쓰기 중단')); };
        });
      } catch (e) {
        this.lastError = String((e && e.message) || e);
        return Promise.reject(e);
      }
    },

    del: function (key) {
      if(native&&nativeState(key))return nativeJson('state/'+encodeURIComponent(key),{method:'DELETE'}).then(function(){return true;});
      if (this.mode !== 'idb' || !this.db) {
        try { window.localStorage.removeItem('fd.' + key); } catch (e) { /* ignore */ }
        return Promise.resolve(true);
      }
      var self = this;
      try {
        var tx = this.db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        return new Promise(function (resolve, reject) {
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { reject(tx.error || new Error('IndexedDB 삭제 실패')); };
        });
      } catch (e) { return Promise.reject(e); }
    },

    _localSet: function (key, value) {
      try {
        window.localStorage.setItem('fd.' + key, JSON.stringify(value));
        return Promise.resolve(true);
      } catch (e) {
        this.lastError = '저장 공간 한계에 도달했어요';
        return Promise.reject(e);
      }
    },

    /* ───────────── document ───────────── */
    loadDoc: function () {
      var self = this;
      return this.read('doc').then(function (res) {
        if (res.status === 'error') {
          self.docMeta = { docId: null, rev: 0 };
          return { status: 'error', error: res.error };
        }
        if (res.status === 'not_found') {
          self.docMeta = { docId: null, rev: 0 };
          return { status: 'not_found' };
        }
        var value = res.value;
        var doc = null, docId = null, rev = 0;
        if (value && value.kind === 'figdeck-doc' && value.doc && Array.isArray(value.doc.slides)) {
          doc = value.doc;
          docId = value.docId || value.doc.docId || null;
          rev = Number(value.rev) || 0;
        } else if (value && Array.isArray(value.slides)) {
          doc = value;                       /* envelope 이전에 저장된 문서 */
          docId = value.docId || null;
          rev = Number(value.rev) || 0;
        }
        if (!doc) {
          self.docMeta = { docId: null, rev: 0 };
          return { status: 'not_found' };
        }
        docId = docId || FD.uid('doc_');
        doc.docId = docId;
        doc.rev = rev;
        self.docMeta = { docId: docId, rev: rev };
        return { status: 'ok', doc: doc, docId: docId, rev: rev };
      });
    },

    /* 저장: 성공 {status:'saved'} · 충돌 {status:'conflict'} · 실패 {status:'error'} (거부 아님) */
    saveDoc: function (doc, opts) {
      var self = this;
      opts = opts || {};
      if (!doc) return Promise.resolve({ status: 'error', error: '저장할 문서가 없습니다' });
      var docId = doc.docId || (doc.docId = FD.uid('doc_'));
      var base = this.docMeta || { docId: null, rev: 0 };
      var force = !!opts.force;
      if(native){
        var projectRequest;
        try {
          projectRequest=jsonOpts('PUT',{doc:doc,baseRev:base.rev||0,force:force});
          XynxPptxEnvelope.checkJson(projectRequest.body);
        } catch(error) {
          return Promise.resolve({status:'error',error:error.message});
        }
        return nativeJson('project',projectRequest).then(function(saved){
          self.docMeta={docId:saved.docId,rev:saved.rev};self.lastSave=saved;doc.rev=saved.rev;return saved;
        },function(error){
          if(error.status===409)return self.addSnapshot(doc,{kind:'conflict',label:'로컬 저장 충돌 사본',reason:error.message}).then(function(copy){
            return {status:'conflict',copy:copy,error:error.message};
          },function(){return {status:'conflict',copy:null,error:error.message};});
          return {status:'error',error:error.message};
        });
      }

      return this.read(DOC_META).then(function (metaRes) {
        if (metaRes.status === 'error' && !force) {
          /* 저장 전 확인도 못 했으면 덮어쓰지 않는다 — 이 경우가 원본 손실로 이어졌다 */
          return { status: 'error', error: '저장 전 확인에 실패해 덮어쓰지 않았습니다: ' + metaRes.error };
        }
        var meta = metaRes.status === 'ok' ? metaRes.value : null;
        var storedRev = meta && typeof meta.rev === 'number' ? meta.rev : 0;
        var storedId = (meta && meta.docId) || null;
        var sameBase = !!base.docId && base.docId === docId;
        /* 같은 문서를 다른 탭이 먼저 저장했을 때만 충돌로 본다 (다른 문서를 연 탭은 각자 저장) */
        var changedByOther = !!meta && storedId === docId && storedRev !== (base.rev || 0);

        if (!force && sameBase && changedByOther) {
          return self.addSnapshot(doc, {
            kind: 'conflict',
            label: '다른 탭의 편집과 충돌한 내 사본',
            reason: '저장 슬롯이 rev ' + storedRev + ' 로 바뀌어 있었습니다'
          }).then(function (snap) {
            return { status: 'conflict', rev: storedRev, copy: snap };
          }, function () {
            return { status: 'conflict', rev: storedRev, copy: null };
          });
        }

        var rev = (storedId === docId ? Math.max(storedRev, base.rev || 0) : 0) + 1;
        doc.rev = rev;
        var at = new Date().toISOString();
        return Promise.all([
          self.set('doc', { kind: 'figdeck-doc', docId: docId, rev: rev, updatedAt: at, doc: doc }),
          self.set(DOC_META, { docId: docId, rev: rev, updatedAt: at })
        ]).then(function () {
          self.docMeta = { docId: docId, rev: rev };
          self.lastSave = { docId: docId, rev: rev, at: at };
          return { status: 'saved', docId: docId, rev: rev };
        }, function (err) {
          return { status: 'error', error: String((err && err.message) || err || '저장 실패') };
        });
      }, function (err) {
        return { status: 'error', error: String((err && err.message) || err || '저장 실패') };
      });
    },

    /* 이 탭의 문서를 새 docId로 떼어내 저장 (충돌 후 '내 편집을 새 덱으로 저장') */
    detachDoc: function (doc) {
      if (!doc) return Promise.resolve({ status: 'error' });
      doc.docId = FD.uid('doc_');
      doc.rev = 0;
      this.docMeta = { docId: null, rev: 0 };
      return this.saveDoc(doc, { force: true });
    },

    /* ───────────── recovery snapshots ───────────── */
    listSnapshots: function () {
      return this.read(SNAP_INDEX).then(function (res) {
        if (res.status !== 'ok' || !Array.isArray(res.value)) return [];
        return res.value.slice().sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
      });
    },

    listConflicts: function () {
      return this.listSnapshots().then(function (list) {
        return list.filter(function (s) { return s.kind === 'conflict'; });
      });
    },

    addSnapshot: function (doc, opts) {
      var self = this;
      opts = opts || {};
      if (!doc || !Array.isArray(doc.slides)) return Promise.reject(new Error('스냅샷으로 저장할 문서가 없습니다'));
      var meta = {
        id: FD.uid('snap_'),
        at: new Date().toISOString(),
        kind: opts.kind || 'auto',
        label: opts.label || '자동 복구 지점',
        reason: opts.reason || '',
        title: doc.title || 'Untitled deck',
        slideCount: doc.slides.length,
        docId: doc.docId || null,
        rev: typeof doc.rev === 'number' ? doc.rev : 0
      };
      var copy = JSON.parse(JSON.stringify(doc));
      copy.docId = doc.docId || null;
      copy.rev = meta.rev;
      var index = null;
      return this.set(SNAP_PREFIX + meta.id, { meta: meta, doc: copy })
        .then(function () { return self.listSnapshots(); })
        .then(function (list) {
          index = [meta].concat(list.filter(function (s) { return s.id !== meta.id; }));
          var dropped = index.slice(MAX_SNAPSHOTS);
          index = index.slice(0, MAX_SNAPSHOTS);
          return Promise.all(dropped.map(function (s) {
            return self.del(SNAP_PREFIX + s.id).catch(function () { return false; });
          }));
        })
        .then(function () { return self.set(SNAP_INDEX, index); })
        .then(function () { return meta; });
    },

    getSnapshot: function (id) {
      if (!id) return Promise.resolve(null);
      return this.read(SNAP_PREFIX + id).then(function (res) {
        if (res.status !== 'ok' || !res.value) return null;
        return res.value;
      });
    },

    deleteSnapshot: function (id) {
      var self = this;
      if (!id) return Promise.resolve(false);
      return this.del(SNAP_PREFIX + id).then(function () {
        return self.listSnapshots();
      }).then(function (list) {
        return self.set(SNAP_INDEX, list.filter(function (s) { return s.id !== id; }));
      }).then(function () { return true; });
    },

    /* ───────────── slide library (별도 스토어) ───────────── */
    _libStore: function (mode) {
      if (this.mode !== 'idb' || !this.db || !this.db.objectStoreNames.contains(LIB_STORE)) return null;
      try { return this.db.transaction(LIB_STORE, mode).objectStore(LIB_STORE); } catch (e) { return null; }
    },

    libAll: function () {
      var self = this;
      var os = this._libStore('readonly');
      if (!os) {
        try {
          var raw = window.localStorage.getItem('fd.' + LIB_STORE + '.entries');
          return Promise.resolve(raw ? JSON.parse(raw) : []);
        } catch (e) { return Promise.resolve([]); }
      }
      return new Promise(function (resolve) {
        var req = os.getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });
    },

    libPut: function (entries) {
      var list = Array.isArray(entries) ? entries : [entries];
      var self = this;
      var os = this._libStore('readwrite');
      if (!os) {
        return this.libAll().then(function (existing) {
          var byId = {};
          existing.forEach(function (e) { byId[e.id] = e; });
          list.forEach(function (e) { byId[e.id] = e; });
          var merged = Object.keys(byId).map(function (k) { return byId[k]; });
          try { window.localStorage.setItem('fd.' + LIB_STORE + '.entries', JSON.stringify(merged)); } catch (e) { /* ignore */ }
          return merged.length;
        });
      }
      return new Promise(function (resolve, reject) {
        var tx = null;
        try { tx = self.db.transaction(LIB_STORE, 'readwrite'); } catch (e) { return reject(e); }
        var store = tx.objectStore(LIB_STORE);
        list.forEach(function (e) {
          try {
            store.put(e);
          } catch (err) {
            /* 폴더 핸들처럼 구조화 복제가 안 되는 값이 있으면 색인 자체는 남긴다 */
            var slim = Object.assign({}, e);
            delete slim.handle;
            try { store.put(slim); } catch (err2) { /* 그래도 안 되면 건너뜀 */ }
          }
        });
        tx.oncomplete = function () { resolve(list.length); };
        tx.onerror = function () { reject(tx.error || new Error('자료함 저장 실패')); };
        tx.onabort = function () { reject(tx.error || new Error('자료함 저장 중단')); };
      });
    },

    libDelete: function (id) {
      var os = this._libStore('readwrite');
      if (!os) {
        return this.libAll().then(function (existing) {
          var left = existing.filter(function (e) { return e.id !== id; });
          try { window.localStorage.setItem('fd.' + LIB_STORE + '.entries', JSON.stringify(left)); } catch (e) { /* ignore */ }
          return true;
        });
      }
      return new Promise(function (resolve) {
        var req = os.delete(id);
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { resolve(false); };
      });
    },

    libClear: function () {
      var os = this._libStore('readwrite');
      if (!os) {
        try { window.localStorage.removeItem('fd.' + LIB_STORE + '.entries'); } catch (e) { /* ignore */ }
        return Promise.resolve(true);
      }
      return new Promise(function (resolve) {
        var req = os.clear();
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { resolve(false); };
      });
    },

    /* ───────────── 원본 .pptx 보관 (passthrough) ─────────────
     * 문서와 분리된 스토어에 바이트를 그대로 둔다. 실패해도 편집·저장은 계속 된다.
     * 반환: {status:'ok'} | {status:'unavailable'|'too-large'|'error', error} */
    PTX_MAX_BYTES: PTX_MAX_BYTES,
    hasNativeWorkspace: !!native,
    nativeArchive: function (id,asBlob) {
      return nativeFetch('archive/'+encodeURIComponent(id)).then(function(res){return asBlob?res.blob():res.arrayBuffer();});
    },
    verifyNativeArchive: function (id) { return nativeJson('archive/'+encodeURIComponent(id)+'/verify'); },
    saveNativeArchive: function (bytes,name) {
      return nativeJson('archive',{
        method:'POST',body:bytes,headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'X-Filename':encodeURIComponent(name||'document.pptx')}
      });
    },

    ptAvailable: function () {
      return !!native || (this.mode === 'idb' && !!this.db && this.db.objectStoreNames.contains(PTX_STORE));
    },

    _ptStore: function (mode) {
      if (!this.ptAvailable()) return null;
      try { return this.db.transaction(PTX_STORE, mode).objectStore(PTX_STORE); } catch (e) { return null; }
    },

    ptPut: function (id, bytes, meta) {
      var self = this;
      if (!id || !bytes) return Promise.resolve({ status: 'error', error: '보관할 원본이 없습니다' });
      if (!this.ptAvailable()) return Promise.resolve({ status: 'unavailable', error: 'IndexedDB 를 쓸 수 없어 원본을 보관하지 못했습니다' });
      if (bytes.length > PTX_MAX_BYTES) {
        return Promise.resolve({ status: 'too-large', error: '파일이 ' + Math.round(PTX_MAX_BYTES / 1048576) + 'MB 를 넘어 원본을 보관하지 않았습니다' });
      }
      var os = this._ptStore('readwrite');
      if (!os) return Promise.resolve({ status: 'error', error: 'IndexedDB 스토어를 열지 못했습니다' });
      var entry = {
        id: id,
        at: new Date().toISOString(),
        name: (meta && meta.name) || '',
        slideCount: (meta && meta.slideCount) || 0,
        size: bytes.length,
        bytes: bytes
      };
      return new Promise(function (resolve) {
        var req;
        try { req = os.put(entry); } catch (e) { return resolve({ status: 'error', error: String((e && e.message) || e) }); }
        req.onsuccess = function () { resolve({ status: 'ok' }); };
        req.onerror = function () { resolve({ status: 'error', error: String((req.error && req.error.message) || 'IndexedDB 쓰기 실패') }); };
      }).then(function (res) {
        if (res.status !== 'ok') return res;
        return self._ptIndex().then(function (list) {
          var row = { id: id, at: entry.at, name: entry.name, size: entry.size, slideCount: entry.slideCount };
          list = [row].concat(list.filter(function (x) { return x.id !== id; }));
          var keep = [], total = 0;
          list.forEach(function (x) {
            if (keep.length >= PTX_MAX_ARCHIVES) return;
            if (total + (x.size || 0) > PTX_MAX_TOTAL) return;
            keep.push(x);
            total += x.size || 0;
          });
          var dropped = list.filter(function (x) { return keep.indexOf(x) < 0; });
          return Promise.all(dropped.map(function (x) {
            return self._ptDeleteRaw(x.id);
          })).then(function () {
            return self.set(PTX_INDEX, keep);
          }).then(function () { return res; });
        }, function () { return res; });
      });
    },

    _ptIndex: function () {
      return this.read(PTX_INDEX).then(function (r) {
        return (r.status === 'ok' && Array.isArray(r.value)) ? r.value : [];
      }, function () { return []; });
    },

    ptList: function () {
      return this._ptIndex();
    },

    ptGet: function (id) {
      if (!id) return Promise.resolve(null);
      if (native&&/^native_/.test(id))return this.nativeArchive(id).then(function(bytes){return {id:id,bytes:bytes};});
      var os = this._ptStore('readonly');
      if (!os) return Promise.resolve(null);
      return new Promise(function (resolve) {
        var req;
        try { req = os.get(id); } catch (e) { return resolve(null); }
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    },

    _ptDeleteRaw: function (id) {
      var os = this._ptStore('readwrite');
      if (!os) return Promise.resolve(false);
      return new Promise(function (resolve) {
        var req;
        try { req = os.delete(id); } catch (e) { return resolve(false); }
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { resolve(false); };
      });
    },

    ptDelete: function (id) {
      var self = this;
      return this._ptDeleteRaw(id).then(function () {
        return self._ptIndex();
      }).then(function (list) {
        return self.set(PTX_INDEX, list.filter(function (x) { return x.id !== id; }));
      }).then(function () { return true; });
    },

    ptClear: function () {
      var self = this;
      return this._ptIndex().then(function (list) {
        return Promise.all(list.map(function (x) { return self._ptDeleteRaw(x.id); }));
      }).then(function () { return self.set(PTX_INDEX, []); }).then(function () { return true; });
    },

    /* ───────────── settings (Google client id, tokens, panel state) ───────────── */
    getSetting: function (key, dflt) {
      return this.get('setting.' + key).then(function (v) { return v == null ? dflt : v; });
    },
    setSetting: function (key, value) { return this.set('setting.' + key, value); },

    info: function () {
      return {
        mode: this.mode,
        db: this.mode === 'idb' ? DB_NAME : null,
        migrated: this.migrated,
        error: this.lastError,
        docId: this.docMeta ? this.docMeta.docId : null,
        rev: this.docMeta ? this.docMeta.rev : 0,
        lastSave: this.lastSave
      };
    }
  };

  FD.store = store;
})(window.FD);
