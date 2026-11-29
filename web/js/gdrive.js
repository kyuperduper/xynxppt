/* figdeck — Google Drive backup / restore (Google Identity Services + Drive API v3, drive.file scope) */
(function (FD) {
  'use strict';

  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var FOLDER_NAME = 'XynxPPT Backups';
  var GIS_SRC = 'https://accounts.google.com/gsi/client';

  var gd = {
    clientId: '',
    token: null,
    tokenExpiry: 0,
    folderId: null,
    gisPromise: null,
    busy: false,
    lastError: '',

    /* ───────── settings ───────── */
    loadSettings: function () {
      var self = this;
      return FD.store.getSetting('gdrive.clientId', '').then(function (id) {
        self.clientId = id || '';
        return FD.store.getSetting('gdrive.token', null);
      }).then(function (t) {
        if (t && t.accessToken && t.expiry > Date.now() + 30000) {
          self.token = t.accessToken;
          self.tokenExpiry = t.expiry;
        }
        self.render();
        return self;
      });
    },

    saveClientId: function (id) {
      var self = this;
      id = String(id || '').trim();
      this.clientId = id;
      return FD.store.setSetting('gdrive.clientId', id).then(function () {
        self.render();
        return id;
      });
    },

    setAccessToken: function (token, expiresInSec) {
      this.token = token || null;
      this.tokenExpiry = token ? Date.now() + (expiresInSec ? expiresInSec * 1000 : 3500 * 1000) : 0;
      var self = this;
      if (token) {
        FD.store.setSetting('gdrive.token', { accessToken: token, expiry: this.tokenExpiry });
      } else {
        FD.store.setSetting('gdrive.token', null);
      }
      this.render();
      return token;
    },

    isConnected: function () {
      return !!this.token && this.tokenExpiry > Date.now();
    },

    /* ───────── Google Identity Services (lazy) ───────── */
    loadGis: function () {
      var self = this;
      if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve(window.google);
      if (this.gisPromise) return this.gisPromise;
      this.gisPromise = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = GIS_SRC;
        s.async = true;
        s.defer = true;
        s.onload = function () {
          if (window.google && window.google.accounts && window.google.accounts.oauth2) resolve(window.google);
          else reject(new Error('Google 로그인 스크립트를 사용할 수 없습니다'));
        };
        s.onerror = function () { reject(new Error('Google 로그인 스크립트를 불러오지 못했습니다 (오프라인?)')); };
        document.head.appendChild(s);
        setTimeout(function () {
          if (!(window.google && window.google.accounts)) reject(new Error('Google 로그인 응답 시간 초과'));
        }, 12000);
      });
      return this.gisPromise;
    },

    connect: function () {
      var self = this;
      if (!this.clientId) return Promise.reject(new Error('먼저 OAuth Client ID를 입력하세요'));
      return this.loadGis().then(function (google) {
        return new Promise(function (resolve, reject) {
          var client;
          try {
            client = google.accounts.oauth2.initTokenClient({
              client_id: self.clientId,
              scope: SCOPE,
              callback: function (resp) {
                if (resp && resp.access_token) {
                  self.setAccessToken(resp.access_token, resp.expires_in);
                  self.lastError = '';
                  self.render();
                  resolve(resp.access_token);
                } else {
                  self.lastError = 'Google 인증이 취소되었거나 실패했습니다';
                  self.render();
                  reject(new Error(self.lastError));
                }
              }
            });
          } catch (e) { return reject(e); }
          try { client.requestAccessToken(); } catch (e) { reject(e); }
        });
      }).catch(function (e) {
        self.lastError = String(e.message || e);
        self.render();
        throw e;
      });
    },

    disconnect: function () {
      this.setAccessToken(null);
      this.folderId = null;
      this.render();
      return Promise.resolve(true);
    },

    /* ───────── REST helpers ───────── */
    api: function (url, opts) {
      var self = this;
      if (!this.isConnected()) return Promise.reject(new Error('Google Drive에 연결되어 있지 않습니다'));
      opts = opts || {};
      opts.headers = Object.assign({ Authorization: 'Bearer ' + this.token }, opts.headers || {});
      return fetch(url, opts).then(function (res) {
        if (!res.ok) {
          return res.text().then(function (txt) {
            var msg = 'Drive API 오류 ' + res.status;
            try { msg += ': ' + (JSON.parse(txt).error.message || ''); } catch (e) { /* ignore */ }
            if (res.status === 401) { self.setAccessToken(null); }
            throw new Error(msg);
          });
        }
        return res;
      });
    },

    ensureFolder: function () {
      var self = this;
      if (this.folderId) return Promise.resolve(this.folderId);
      var q = encodeURIComponent("name='" + FOLDER_NAME + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
      return this.api('https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id,name)&q=' + q)
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data.files && data.files.length) { self.folderId = data.files[0].id; return self.folderId; }
          return self.api('https://www.googleapis.com/drive/v3/files', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' })
          }).then(function (res) { return res.json(); }).then(function (f) {
            self.folderId = f.id;
            return self.folderId;
          });
        });
    },

    findFile: function (name) {
      var self = this;
      return this.ensureFolder().then(function (folderId) {
        var q = encodeURIComponent("name='" + name.replace(/'/g, "\\'") + "' and '" + folderId + "' in parents and trashed=false");
        return self.api('https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id,name,modifiedTime,size)&q=' + q)
          .then(function (res) { return res.json(); })
          .then(function (data) { return (data.files && data.files[0]) || null; });
      });
    },

    uploadFile: function (name, blob, mimeType) {
      var self = this;
      return this.ensureFolder().then(function (folderId) {
        return self.findFile(name).then(function (existing) {
          if (existing) {
            return self.api('https://www.googleapis.com/upload/drive/v3/files/' + existing.id + '?uploadType=media', {
              method: 'PATCH',
              headers: { 'Content-Type': mimeType },
              body: blob
            }).then(function (res) { return res.json(); }).then(function (f) {
              return { id: existing.id, name: name, updated: true, file: f };
            });
          }
          var boundary = 'xynxppt-' + Math.random().toString(36).slice(2);
          var meta = JSON.stringify({ name: name, parents: [folderId] });
          var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
            '\r\n--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n';
          var tail = '\r\n--' + boundary + '--\r\n';
          var body = new Blob([head, blob, tail], { type: 'multipart/related; boundary=' + boundary });
          return self.api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime', {
            method: 'POST',
            headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
            body: body
          }).then(function (res) { return res.json(); }).then(function (f) {
            return { id: f.id, name: name, updated: false, file: f };
          });
        });
      });
    },

    /* ───────── public actions ───────── */
    backup: function (opts) {
      var self = this;
      opts = opts || {};
      if (!this.isConnected()) return Promise.reject(new Error('Google Drive에 연결되어 있지 않습니다'));
      this.busy = true; this.render();
      var doc = FD.model.doc;
      var base = FD.exporter.safeName(doc.title);
      var jsonName = base + '.figdeck.json';
      var jsonBlob = FD.exporter.toJsonBlob();
      var result = { files: [] };

      return this.uploadFile(jsonName, jsonBlob, 'application/json')
        .then(function (r) {
          result.files.push({ name: r.name, updated: r.updated, id: r.id });
          if (!opts.includePptx) return null;
          return FD.exporter.buildBlob().then(function (pptxBlob) {
            return self.uploadFile(base + '.pptx', pptxBlob,
              'application/vnd.openxmlformats-officedocument.presentationml.presentation');
          }).then(function (p) {
            result.files.push({ name: p.name, updated: p.updated, id: p.id });
          });
        })
        .then(function () {
          self.busy = false;
          self.lastError = '';
          self.render();
          self.refreshList();
          return result;
        })
        .catch(function (e) {
          self.busy = false;
          self.lastError = String(e.message || e);
          self.render();
          throw e;
        });
    },

    list: function () {
      var self = this;
      return this.ensureFolder().then(function (folderId) {
        var q = encodeURIComponent("'" + folderId + "' in parents and trashed=false");
        return self.api('https://www.googleapis.com/drive/v3/files?spaces=drive&orderBy=modifiedTime desc&pageSize=50' +
          '&fields=files(id,name,modifiedTime,size,mimeType)&q=' + q)
          .then(function (res) { return res.json(); })
          .then(function (data) { return data.files || []; });
      });
    },

    restore: function (fileId) {
      var self = this;
      this.busy = true; this.render();
      return this.api('https://www.googleapis.com/drive/v3/files/' + fileId + '?alt=media')
        .then(function (res) { return res.text(); })
        .then(function (text) {
          var doc = FD.exporter.loadJsonText(text);
          self.busy = false;
          self.lastError = '';
          self.render();
          FD.view.fit();
          return doc;
        })
        .catch(function (e) {
          self.busy = false;
          self.lastError = String(e.message || e);
          self.render();
          throw e;
        });
    },

    /* ───────── UI ───────── */
    open: function () {
      var modal = document.getElementById('drive-modal');
      if (!modal) return;
      modal.hidden = false;
      this.render();
      if (this.isConnected()) this.refreshList();
    },
    close: function () {
      var modal = document.getElementById('drive-modal');
      if (modal) modal.hidden = true;
    },

    refreshList: function () {
      var self = this;
      var list = document.getElementById('drive-list');
      if (!list) return;
      if (!this.isConnected()) { list.innerHTML = '<div class="drive-empty">Google Drive에 연결하면 백업 목록이 나타납니다.</div>'; return; }
      list.innerHTML = '<div class="drive-empty">불러오는 중…</div>';
      return this.list().then(function (files) {
        if (!files.length) { list.innerHTML = '<div class="drive-empty">아직 백업이 없습니다. “지금 백업”을 눌러 시작하세요.</div>'; return; }
        list.innerHTML = '';
        files.forEach(function (f) {
          var row = document.createElement('div');
          row.className = 'drive-row';
          row.dataset.fileId = f.id;
          var isPptx = /\.pptx$/i.test(f.name);
          var ico = document.createElement('span');
          ico.className = 'd-ico';
          ico.innerHTML = isPptx ? FD.icon.pdf : FD.icon.notes;
          var name = document.createElement('span');
          name.className = 'd-name';
          name.textContent = f.name;
          var meta = document.createElement('span');
          meta.className = 'd-meta';
          meta.textContent = (f.modifiedTime || '').slice(0, 16).replace('T', ' ');
          row.appendChild(ico); row.appendChild(name); row.appendChild(meta);
          if (!isPptx) {
            var btn = document.createElement('button');
            btn.className = 'txt-btn';
            btn.textContent = '복원';
            btn.dataset.testid = 'drive-restore';
            btn.addEventListener('click', function () {
              self.restore(f.id).then(function () {
                FD.toast('Drive 백업을 복원했어요');
              }).catch(function (e) { FD.toast('복원 실패: ' + e.message, true); });
            });
            row.appendChild(btn);
          }
          list.appendChild(row);
        });
      }).catch(function (e) {
        list.innerHTML = '<div class="drive-empty err">목록을 불러오지 못했습니다: ' + FD.esc(e.message) + '</div>';
      });
    },

    render: function () {
      var idInput = document.getElementById('drive-client-id');
      var status = document.getElementById('drive-status');
      var connectBtn = document.getElementById('drive-connect');
      var disconnectBtn = document.getElementById('drive-disconnect');
      var backupBtn = document.getElementById('drive-backup');
      if (idInput && document.activeElement !== idInput) idInput.value = this.clientId || '';
      if (status) {
        status.textContent = this.isConnected()
          ? ('연결됨 · ' + (this.clientId || '').slice(0, 28) + (this.clientId && this.clientId.length > 28 ? '…' : ''))
          : (this.clientId ? 'Client ID 저장됨 · 아직 연결하지 않았습니다' : 'Client ID를 입력하면 백업할 수 있어요');
        status.className = 'drive-status' + (this.isConnected() ? ' ok' : '');
      }
      if (connectBtn) {
        connectBtn.hidden = this.isConnected();
        connectBtn.disabled = this.busy || !this.clientId;
      }
      if (disconnectBtn) disconnectBtn.hidden = !this.isConnected();
      if (backupBtn) backupBtn.disabled = this.busy || !this.isConnected();
      var err = document.getElementById('drive-error');
      if (err) {
        err.hidden = !this.lastError;
        err.textContent = this.lastError || '';
      }
      var saved = document.getElementById('drive-client-saved');
      if (saved) saved.hidden = !this.clientId;
    },

    init: function () {
      var self = this;
      var saveBtn = document.getElementById('drive-save-client');
      var idInput = document.getElementById('drive-client-id');
      if (idInput) {
        idInput.addEventListener('change', function () { self.saveClientId(idInput.value); });
        idInput.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') idInput.blur(); });
      }
      if (saveBtn) saveBtn.addEventListener('click', function () {
        self.saveClientId(idInput ? idInput.value : '').then(function (id) {
          FD.toast(id ? 'Client ID를 저장했어요' : 'Client ID를 비웠어요');
        });
      });
      var connectBtn = document.getElementById('drive-connect');
      if (connectBtn) connectBtn.addEventListener('click', function () {
        self.connect().then(function () {
          FD.toast('Google Drive에 연결되었습니다');
          self.refreshList();
        }).catch(function (e) { FD.toast('연결 실패: ' + e.message, true); });
      });
      var disconnectBtn = document.getElementById('drive-disconnect');
      if (disconnectBtn) disconnectBtn.addEventListener('click', function () {
        self.disconnect();
        self.refreshList();
        FD.toast('연결을 해제했어요');
      });
      var backupBtn = document.getElementById('drive-backup');
      if (backupBtn) backupBtn.addEventListener('click', function () {
        var withPptx = document.getElementById('drive-include-pptx');
        self.backup({ includePptx: !!(withPptx && withPptx.checked) }).then(function (r) {
          FD.toast('Drive 백업 완료 · ' + r.files.length + '개 파일');
        }).catch(function (e) { FD.toast('백업 실패: ' + e.message, true); });
      });
      var refreshBtn = document.getElementById('drive-refresh');
      if (refreshBtn) refreshBtn.addEventListener('click', function () { self.refreshList(); });
      var closeBtn = document.getElementById('drive-close');
      if (closeBtn) closeBtn.addEventListener('click', function () { self.close(); });
      var modal = document.getElementById('drive-modal');
      if (modal) {
        modal.addEventListener('click', function (e) { if (e.target === modal) self.close(); });
      }
      var openBtn = document.getElementById('btn-drive');
      if (openBtn) openBtn.addEventListener('click', function () { self.open(); });
      this.loadSettings();
    }
  };

  FD.gdrive = gd;
})(window.FD);
