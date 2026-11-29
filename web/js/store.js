/* figdeck — persistence: IndexedDB (xynxppt-db) with a localStorage fallback + v1 migration */
(function (FD) {
  'use strict';

  var DB_NAME = 'xynxppt-db';
  var DB_VERSION = 1;
  var STORE = 'kv';
  var LEGACY_KEY = 'figdeck.doc.v1';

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
      if (this.mode !== 'idb') return Promise.resolve(false);
      return this.get('doc').then(function (existing) {
        if (existing) return false;
        var raw = null;
        try { raw = window.localStorage.getItem(LEGACY_KEY); } catch (e) { raw = null; }
        if (!raw) return false;
        var parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
        if (!parsed || !parsed.slides) return false;
        return self.set('doc', parsed).then(function () {
          return self.set('migratedFrom.localStorage.v1', new Date().toISOString());
        }).then(function () {
          try { window.localStorage.removeItem(LEGACY_KEY); } catch (e) { /* ignore */ }
          self.migrated = true;
          FD.bus && FD.bus.emit('store-migrated');
          return true;
        });
      });
    },

    get: function (key) {
      if (this.mode !== 'idb' || !this.db) return this._localGet(key);
      var self = this;
      try {
        var tx = this.db.transaction(STORE, 'readonly');
        return promisify(tx.objectStore(STORE).get(key)).catch(function (e) {
          self.lastError = String(e.message || e);
          return null;
        });
      } catch (e) {
        this.lastError = String(e.message || e);
        return Promise.resolve(null);
      }
    },

    set: function (key, value) {
      if (this.mode !== 'idb' || !this.db) return this._localSet(key, value);
      var self = this;
      try {
        var tx = this.db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        return new Promise(function (resolve, reject) {
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { self.lastError = String((tx.error && tx.error.message) || 'IndexedDB 쓰기 실패'); reject(tx.error); };
          tx.onabort = function () { reject(tx.error); };
        });
      } catch (e) {
        this.lastError = String(e.message || e);
        return Promise.reject(e);
      }
    },

    del: function (key) {
      if (this.mode !== 'idb' || !this.db) { try { window.localStorage.removeItem('fd.' + key); } catch (e) {} return Promise.resolve(true); }
      try {
        var tx = this.db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        return promisify(tx.objectStore(STORE).get('__noop__')).catch(function () { return true; }).then(function () { return true; });
      } catch (e) { return Promise.resolve(false); }
    },

    _localGet: function (key) {
      try {
        var raw = window.localStorage.getItem('fd.' + key);
        return Promise.resolve(raw == null ? null : JSON.parse(raw));
      } catch (e) { return Promise.resolve(null); }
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

    /* ---------- document ---------- */
    loadDoc: function () { return this.get('doc').then(function (d) { return d && d.slides ? d : null; }); },
    saveDoc: function (doc) {
      return this.set('doc', doc).catch(function (e) {
        FD.toast('자동 저장 실패: ' + (e && e.message ? e.message : e), true);
      });
    },

    /* ---------- settings (Google client id, tokens, panel state) ---------- */
    getSetting: function (key, dflt) {
      return this.get('setting.' + key).then(function (v) { return v == null ? dflt : v; });
    },
    setSetting: function (key, value) { return this.set('setting.' + key, value); },

    info: function () {
      return {
        mode: this.mode,
        db: this.mode === 'idb' ? DB_NAME : null,
        migrated: this.migrated,
        error: this.lastError
      };
    }
  };

  FD.store = store;
})(window.FD);
