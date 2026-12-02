/* figdeck — 로컬 브리지(local/server.py, 기본 localhost:4790)로 .pptx를 보내 PowerPoint 앱에서 바로 열기 */
(function (FD) {
  'use strict';

  var DEFAULT_BASE = 'http://127.0.0.1:4790';
  var PROBE_TIMEOUT = 1500;

  var lb = {
    base: DEFAULT_BASE,
    token: '',            /* 브리지 연결 토큰 — 서버 콘솔에 출력되는 값 (X-Xynx-Token) */
    status: null,          /* 마지막 /health 응답 — null이면 아직 모름 */
    busy: false,
    lastResult: null,      /* 마지막 /open-pptx 응답 {ok, path, filename, bytes, launch} */
    lastError: '',

    /* ───────── settings ───────── */
    load: function () {
      var self = this;
      return FD.store.getSetting('local.base', DEFAULT_BASE).then(function (v) {
        self.base = String(v || DEFAULT_BASE).replace(/\/+$/, '');
        return FD.store.getSetting('local.token', '');
      }).then(function (t) {
        self.token = String(t || '');
        return self;
      });
    },

    setBase: function (base) {
      var self = this;
      this.base = String(base || DEFAULT_BASE).replace(/\/+$/, '');
      this.status = null;
      return FD.store.setSetting('local.base', this.base).then(function () {
        self.render();
        return self.base;
      });
    },

    setToken: function (token) {
      var self = this;
      this.token = String(token || '').trim();
      return FD.store.setSetting('local.token', this.token).then(function () {
        self.render();
        return self.token;
      });
    },

    headers: function (extra) {
      var h = Object.assign({}, extra || {});
      if (this.token) h['X-Xynx-Token'] = this.token;
      return h;
    },

    /* ───────── REST ───────── */
    probe: function () {
      var self = this;
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, PROBE_TIMEOUT) : 0;
      return fetch(this.base + '/health', { method: 'GET', cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function (res) {
          if (!res.ok) throw new Error('브리지 응답 ' + res.status);
          return res.json();
        })
        .then(function (info) {
          self.status = info || null;
          self.lastError = '';
          return self.status;
        })
        .catch(function (e) {
          self.status = null;
          self.lastError = '브리지가 응답하지 않습니다 — 터미널에서 python3 local/server.py 를 실행하세요';
          throw new Error(self.lastError);
        })
        .then(function (v) { clearTimeout(timer); return v; },
              function (e) { clearTimeout(timer); throw e; });
    },

    isConnected: function () { return !!(this.status && this.status.ok !== false); },

    /* 현재 덱을 .pptx로 만들어 브리지에 POST /open-pptx → 로컬 저장 후 앱 실행 */
    openPptx: function () {
      var self = this;
      if (this.busy) return Promise.reject(new Error('이미 보내는 중입니다'));
      this.busy = true;
      this.lastError = '';
      var name = (FD.exporter.safeName(FD.model.doc.title) || 'xynxppt') + '.pptx';
      return this.probe()
        .then(function () {
          return FD.exporter.buildBlob();
        })
        .then(function (blob) { return blobToBase64(blob).then(function (b64) { return { blob: blob, b64: b64 }; }); })
        .then(function (pack) {
          return fetch(self.base + '/open-pptx', {
            method: 'POST',
            headers: self.headers({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ name: name, data: pack.b64, size: pack.blob.size })
          });
        })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (body) {
            if (res.status === 401) {
              throw new Error('브리지 연결 토큰이 필요합니다 — 서버 콘솔의 token 값을 입력하세요');
            }
            if (res.status === 403) {
              throw new Error('이 사이트는 브리지에서 허용되지 않은 출처입니다');
            }
            if (!res.ok || !body || body.ok === false) {
              throw new Error((body && body.error) || ('브리지 오류 ' + res.status));
            }
            self.lastResult = body;
            self.busy = false;
            self.render();
            return body;
          });
        })
        .catch(function (e) {
          self.busy = false;
          self.lastError = String((e && e.message) || e);
          self.render();
          throw e;
        });
    },

    /* ───────── UI ───────── */
    openHelp: function () {
      var modal = document.getElementById('local-modal');
      if (!modal) return;
      modal.hidden = false;
      this.render();
      this.probe().catch(function () { /* 안내 모달이 목적 */ });
    },
    closeHelp: function () {
      var modal = document.getElementById('local-modal');
      if (modal) modal.hidden = true;
    },

    /* 메뉴에서 호출 — 연결돼 있으면 바로 보내고, 아니면 안내 모달을 띄웁니다 */
    openFromMenu: function () {
      var self = this;
      return this.probe().then(function () {
        return self.openPptx();
      }).then(function (r) {
        var where = r.launch && r.launch.launched ? 'PowerPoint에서 열었어요' : '저장했어요';
        FD.toast(where + ' · ' + (r.path || r.filename || ''));
      }).catch(function (e) {
        self.openHelp();
        FD.toast('로컬 브리지가 필요해요 — 실행 명령을 확인하세요', true);
        throw e;
      });
    },

    render: function () {
      var status = document.getElementById('local-status');
      if (status) {
        status.textContent = this.isConnected()
          ? ('연결됨 · ' + this.base + (this.status && this.status.version ? ' · v' + this.status.version : ''))
          : (this.busy ? '보내는 중…' : '브리지에 연결되지 않았습니다');
        status.className = 'drive-status' + (this.isConnected() ? ' ok' : '');
      }
      var err = document.getElementById('local-error');
      if (err) {
        err.hidden = !this.lastError;
        err.textContent = this.lastError || '';
      }
      var retry = document.getElementById('local-retry');
      if (retry) retry.disabled = this.busy;
      var cmd = document.getElementById('local-cmd');
      if (cmd && this.status && this.status.open_dir) {
        cmd.textContent = 'python3 local/server.py   # 저장 위치: ' + this.status.open_dir;
      }
      var token = document.getElementById('local-token');
      if (token && document.activeElement !== token) token.value = this.token || '';
    },

    init: function () {
      var self = this;
      var close = document.getElementById('local-close');
      if (close) close.addEventListener('click', function () { self.closeHelp(); });
      var modal = document.getElementById('local-modal');
      if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) self.closeHelp(); });
      var token = document.getElementById('local-token');
      if (token) {
        token.addEventListener('change', function () {
          self.setToken(token.value).then(function () {
            FD.toast(self.token ? '연결 토큰을 저장했어요' : '연결 토큰을 비쓌어요');
          });
        });
        token.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); token.blur(); }
          e.stopPropagation();
        });
      }
      var retry = document.getElementById('local-retry');
      if (retry) retry.addEventListener('click', function () {
        self.probe().then(function (info) {
          FD.toast('로컬 브리지에 연결됐어요' + (info && info.version ? ' · v' + info.version : ''));
        }).catch(function () {
          FD.toast('아직 연결되지 않습니다 — 터미널에서 서버를 실행하세요', true);
        });
      });
      this.load().then(function () { self.render(); });
    }
  };

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '').replace(/^data:[^,]*,/, '')); };
      r.onerror = function () { reject(new Error('파일을 읽을 수 없습니다')); };
      r.readAsDataURL(blob);
    });
  }

  FD.localBridge = lb;
})(window.FD);
