/* figdeck — Google Drive backup / Google Slides sync (Google Identity Services + Drive API v3) */
(function (FD) {
  'use strict';

  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var SCOPE_ALL_SLIDES = 'https://www.googleapis.com/auth/drive.readonly';
  var FOLDER_NAME = 'XynxPPT Backups';
  var SLIDES_FOLDER_NAME = 'XynxPPT Slides';
  var PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  var SLIDES_MIME = 'application/vnd.google-apps.presentation';
  var GIS_SRC = 'https://accounts.google.com/gsi/client';

  /* 공용(앱 기본) OAuth Client ID 슬롯.
     여기에 값이 들어 있으면 사용자는 Client ID를 입력하지 않고 'Google로 로그인'만
     누르면 바로 연결됩니다. Google Cloud Console → OAuth 클라이언트 ID(웹 애플리케이션),
     승인된 자바스크립트 원본에 https://kyuperduper.github.io 를 등록한 뒤 넣습니다. */
  var DEFAULT_CLIENT_ID = '';

  var gd = {
    DEFAULT_CLIENT_ID: DEFAULT_CLIENT_ID,
    clientId: '',
    token: null,
    tokenExpiry: 0,
    tokenScope: '',
    folderId: null,
    slidesFolderId: null,
    gisPromise: null,
    busy: false,
    slidesBusy: false,
    slides: [],
    slidesError: '',
    lastExport: null,
    lastError: '',
    /* 사용자가 넣은 값이 있으면 그것을, 없으면 앱 기본 Client ID를 쓴다. */
    effectiveClientId: function () {
      return String(this.clientId || DEFAULT_CLIENT_ID || '').trim();
    },

    /* ───────── settings ───────── */
    loadSettings: function () {
      var self = this;
      return FD.store.getSetting('gdrive.clientId', '').then(function (id) {
        self.clientId = String(id || DEFAULT_CLIENT_ID || '').trim();
        return FD.store.getSetting('gdrive.token', null);
      }).then(function (t) {
        if (t && t.accessToken && t.expiry > Date.now() + 30000) {
          self.token = t.accessToken;
          self.tokenExpiry = t.expiry;
          self.tokenScope = t.scope || '';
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

    setAccessToken: function (token, expiresInSec, scope) {
      this.token = token || null;
      this.tokenExpiry = token ? Date.now() + (expiresInSec ? expiresInSec * 1000 : 3500 * 1000) : 0;
      if (scope !== undefined) this.tokenScope = scope || '';
      var self = this;
      if (token) {
        FD.store.setSetting('gdrive.token', {
          accessToken: token, expiry: this.tokenExpiry, scope: this.tokenScope || ''
        });
      } else {
        this.tokenScope = '';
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

    /* opts.allSlides — also ask for drive.readonly so every presentation in the
       user's Drive can be listed (drive.file only ever sees files this app made). */
    connect: function (opts) {
      opts = opts || {};
      var self = this;
      var clientId = this.effectiveClientId();
      if (!clientId) return Promise.reject(new Error('먼저 OAuth Client ID를 입력하세요 (고급 설정)'));
      var scope = opts.allSlides ? (SCOPE + ' ' + SCOPE_ALL_SLIDES) : SCOPE;
      return this.loadGis().then(function (google) {
        return new Promise(function (resolve, reject) {
          var client;
          try {
            client = google.accounts.oauth2.initTokenClient({
              client_id: clientId,
              scope: scope,
              callback: function (resp) {
                if (resp && resp.access_token) {
                  self.setAccessToken(resp.access_token, resp.expires_in, resp.scope || scope);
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
      this.slidesFolderId = null;
      this.slides = [];
      this.lastExport = null;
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

    ensureFolderNamed: function (name, cacheKey) {
      var self = this;
      if (this[cacheKey]) return Promise.resolve(this[cacheKey]);
      var q = encodeURIComponent("name='" + name.replace(/'/g, "\\'") + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
      return this.api('https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id,name)&q=' + q)
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data.files && data.files.length) { self[cacheKey] = data.files[0].id; return self[cacheKey]; }
          return self.api('https://www.googleapis.com/drive/v3/files', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name, mimeType: 'application/vnd.google-apps.folder' })
          }).then(function (res) { return res.json(); }).then(function (f) {
            self[cacheKey] = f.id;
            return self[cacheKey];
          });
        });
    },

    ensureFolder: function () {
      return this.ensureFolderNamed(FOLDER_NAME, 'folderId');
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

    /* ───────── Google Slides ───────── */
    /* 현재 덱을 .pptx로 만들어 Drive에 "Google 프레젠테이션"으로 변환 업로드합니다.
       파일은 XynxPPT Slides 폴더에 쌓이고, 응답의 webViewLink로 바로 열 수 있습니다. */
    exportToSlides: function () {
      var self = this;
      if (!this.isConnected()) return Promise.reject(new Error('Google Drive에 연결되어 있지 않습니다'));
      this.slidesBusy = true; this.slidesError = ''; this.render();
      var name = FD.exporter.safeName(FD.model.doc.title) || 'Untitled deck';
      return this.ensureFolderNamed(SLIDES_FOLDER_NAME, 'slidesFolderId')
        .then(function (folderId) {
          return FD.exporter.buildBlob().then(function (blob) {
            var boundary = 'xynxppt-slides-' + Math.random().toString(36).slice(2);
            var meta = JSON.stringify({ name: name, parents: [folderId], mimeType: SLIDES_MIME });
            var head = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta +
              '\r\n--' + boundary + '\r\nContent-Type: ' + PPTX_MIME + '\r\n\r\n';
            var tail = '\r\n--' + boundary + '--\r\n';
            var body = new Blob([head, blob, tail], { type: 'multipart/related; boundary=' + boundary });
            return self.api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart' +
              '&fields=id,name,webViewLink,modifiedTime', {
              method: 'POST',
              headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
              body: body
            }).then(function (res) { return res.json(); });
          });
        })
        .then(function (f) {
          if (!f || !f.id) throw new Error('Google Slides 파일을 만들지 못했습니다');
          self.lastExport = {
            id: f.id, name: f.name || name,
            webViewLink: f.webViewLink || ('https://docs.google.com/presentation/d/' + f.id + '/edit')
          };
          self.slidesBusy = false;
          self.render();
          if (self.isConnected()) self.refreshSlides();
          return self.lastExport;
        })
        .catch(function (e) {
          self.slidesBusy = false;
          self.slidesError = String(e.message || e);
          self.lastError = self.slidesError;
          self.render();
          throw e;
        });
    },

    /* Drive의 Google 프레젠테이션 목록 (drive.file이면 이 앱이 만든 것만 보입니다). */
    listSlides: function () {
      var self = this;
      var q = "mimeType='" + SLIDES_MIME + "' and trashed=false";
      return this.api('https://www.googleapis.com/drive/v3/files?spaces=drive&orderBy=modifiedTime desc' +
        '&pageSize=50&fields=files(id,name,modifiedTime,webViewLink)&q=' + encodeURIComponent(q))
        .then(function (res) { return res.json(); })
        .then(function (data) {
          self.slides = (data.files || []).filter(function (f) { return f && f.id; });
          return self.slides;
        });
    },

    /* Google Slides를 .pptx로 내려받아(export) 에디터로 복원. mode 'merge'면 현재 덱 끝에 붙입니다. */
    importSlide: function (fileId, opts) {
      opts = opts || {};
      var self = this;
      var mode = opts.mode === 'merge' ? 'merge' : 'replace';
      if (!fileId) return Promise.reject(new Error('Google Slides 파일 ID가 없습니다'));
      if (!this.isConnected()) return Promise.reject(new Error('Google Drive에 연결되어 있지 않습니다'));
      this.slidesBusy = true; this.slidesError = ''; this.render();
      var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) +
        '/export?mimeType=' + encodeURIComponent(PPTX_MIME);
      return this.api(url)
        .then(function (res) { return res.arrayBuffer(); })
        .then(function (buf) {
          return FD.importer.importArrayBuffer(buf, (opts.name || 'Google Slides') + '.pptx');
        })
        .then(function (res) {
          var applied = FD.importer.applyDoc(res.doc, mode);
          FD.view.render();
          FD.view.fit();
          self.slidesBusy = false;
          self.render();
          return { mode: mode, slides: res.doc.slides.length, added: applied.added, stats: res.stats };
        })
        .catch(function (e) {
          self.slidesBusy = false;
          self.slidesError = String(e.message || e);
          self.lastError = self.slidesError;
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
      if (this.isConnected()) { this.refreshList(); this.refreshSlides(); }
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

    refreshSlides: function () {
      var self = this;
      var list = document.getElementById('drive-slides-list');
      if (!list) return;
      if (!this.isConnected()) {
        list.innerHTML = '<div class="drive-empty">Google 계정을 연결하면 Slides 목록이 나타납니다.</div>';
        return;
      }
      list.innerHTML = '<div class="drive-empty">불러오는 중…</div>';
      return this.listSlides().then(function (files) {
        if (!files.length) {
          list.innerHTML = '<div class="drive-empty">Google Slides가 아직 없습니다. “Google Slides로 내보내기”로 이 덱을 올려 보세요.</div>';
          return;
        }
        list.innerHTML = '';
        files.forEach(function (f) {
          var row = document.createElement('div');
          row.className = 'drive-row';
          row.dataset.slideId = f.id;
          var ico = document.createElement('span');
          ico.className = 'd-ico';
          ico.innerHTML = FD.icon.slides || FD.icon.notes;
          var name = document.createElement('a');
          name.className = 'd-name';
          name.textContent = f.name || '(제목 없음)';
          name.href = f.webViewLink || ('https://docs.google.com/presentation/d/' + f.id + '/edit');
          name.target = '_blank';
          name.rel = 'noopener';
          name.title = 'Google Slides에서 열기';
          var meta = document.createElement('span');
          meta.className = 'd-meta';
          meta.textContent = (f.modifiedTime || '').slice(0, 16).replace('T', ' ');
          row.appendChild(ico); row.appendChild(name); row.appendChild(meta);

          var openBtn = document.createElement('button');
          openBtn.className = 'txt-btn';
          openBtn.textContent = '새로 열기';
          openBtn.dataset.testid = 'drive-slide-open';
          openBtn.addEventListener('click', function () {
            self.importSlide(f.id, { mode: 'replace', name: f.name }).then(function (r) {
              FD.toast('Google Slides를 열었어요 · ' + r.slides + '장');
            }).catch(function (e) { FD.toast('가져오기 실패: ' + e.message, true); });
          });
          row.appendChild(openBtn);

          var mergeBtn = document.createElement('button');
          mergeBtn.className = 'txt-btn';
          mergeBtn.textContent = '병합';
          mergeBtn.title = '현재 덱 끝에 슬라이드 추가';
          mergeBtn.dataset.testid = 'drive-slide-merge';
          mergeBtn.addEventListener('click', function () {
            self.importSlide(f.id, { mode: 'merge', name: f.name }).then(function (r) {
              FD.toast('Google Slides ' + r.added + '장을 현재 덱에 추가했어요');
            }).catch(function (e) { FD.toast('병합 실패: ' + e.message, true); });
          });
          row.appendChild(mergeBtn);
          list.appendChild(row);
        });
      }).catch(function (e) {
        self.slidesError = String(e.message || e);
        list.innerHTML = '<div class="drive-empty err">Slides 목록을 불러오지 못했습니다: ' + FD.esc(e.message) + '</div>';
      });
    },

    render: function () {
      var idInput = document.getElementById('drive-client-id');
      var status = document.getElementById('drive-status');
      var connectBtn = document.getElementById('drive-connect');
      var disconnectBtn = document.getElementById('drive-disconnect');
      var backupBtn = document.getElementById('drive-backup');
      var clientId = this.effectiveClientId();
      if (idInput && document.activeElement !== idInput) idInput.value = this.clientId || '';
      if (status) {
        status.textContent = this.isConnected()
          ? ('연결됨 · ' + clientId.slice(0, 28) + (clientId.length > 28 ? '…' : ''))
          : (clientId
              ? (this.DEFAULT_CLIENT_ID && clientId === this.DEFAULT_CLIENT_ID
                  ? 'Google로 로그인하면 바로 백업할 수 있어요'
                  : 'Client ID 저장됨 · 아직 연결하지 않았습니다')
              : '아래 “고급 설정”에서 Client ID를 넣으면 로그인할 수 있어요');
        status.className = 'drive-status' + (this.isConnected() ? ' ok' : '');
      }
      if (connectBtn) {
        connectBtn.hidden = this.isConnected();
        /* Client ID가 없어도 버튼은 살아 있게 두고, 누르면 고급 설정을 열어 준다 */
        connectBtn.disabled = this.busy;
        connectBtn.classList.toggle('need-client', !clientId);
        connectBtn.title = clientId ? 'Google 계정으로 로그인해 Drive를 연결합니다'
                                    : 'Client ID를 먼저 넣어야 합니다 (아래 고급 설정)';
      }
      var defaultNote = document.getElementById('drive-default-note');
      if (defaultNote) defaultNote.hidden = !this.DEFAULT_CLIENT_ID;
      if (disconnectBtn) disconnectBtn.hidden = !this.isConnected();
      if (backupBtn) backupBtn.disabled = this.busy || !this.isConnected();
      var err = document.getElementById('drive-error');
      if (err) {
        err.hidden = !this.lastError;
        err.textContent = this.lastError || '';
      }
      var saved = document.getElementById('drive-client-saved');
      if (saved) saved.hidden = !this.clientId;

      /* Google Slides section */
      var slidesExport = document.getElementById('drive-slides-export');
      if (slidesExport) {
        slidesExport.disabled = this.slidesBusy || !this.isConnected();
        slidesExport.textContent = this.slidesBusy ? '올리는 중…' : 'Google Slides로 내보내기';
      }
      var slidesRefresh = document.getElementById('drive-slides-refresh');
      if (slidesRefresh) slidesRefresh.disabled = this.slidesBusy || !this.isConnected();
      var scopeNote = document.getElementById('drive-slides-note');
      if (scopeNote) {
        scopeNote.textContent = this.hasAllSlidesScope()
          ? 'drive.readonly 범위 — Drive의 모든 Google 프레젠테이션을 읽을 수 있습니다 (읽기 전용).'
          : 'drive.file 범위 — 이 앱이 만든 프레젠테이션만 보입니다. Drive 전체 Slides를 보려면 “Drive 전체 Slides 보기”를 체크하고 다시 연결하세요.';
      }
      var allChk = document.getElementById('drive-slides-all');
      if (allChk) allChk.checked = this.hasAllSlidesScope();
      var openLink = document.getElementById('drive-slides-open');
      if (openLink) {
        openLink.hidden = !this.lastExport;
        if (this.lastExport) {
          openLink.href = this.lastExport.webViewLink;
          openLink.textContent = 'Google Slides에서 열기 ↗ ' + (this.lastExport.name || '');
        }
      }
      var slidesErr = document.getElementById('drive-slides-error');
      if (slidesErr) {
        slidesErr.hidden = !this.slidesError;
        slidesErr.textContent = this.slidesError || '';
      }
    },

    hasAllSlidesScope: function () {
      return String(this.tokenScope || '').indexOf(SCOPE_ALL_SLIDES) >= 0;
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
        if (!self.effectiveClientId()) {
          var adv = document.getElementById('drive-advanced');
          if (adv) adv.open = true;
          var idField = document.getElementById('drive-client-id');
          if (idField) idField.focus();
          FD.toast('아래 “고급 설정”에 Client ID를 먼저 넣어 주세요', true);
          return;
        }
        var allChk = document.getElementById('drive-slides-all');
        self.connect({ allSlides: !!(allChk && allChk.checked) }).then(function () {
          FD.toast('Google Drive에 연결되었습니다');
          self.refreshList();
          self.refreshSlides();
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
      var slidesExportBtn = document.getElementById('drive-slides-export');
      if (slidesExportBtn) slidesExportBtn.addEventListener('click', function () {
        self.exportToSlides().then(function (info) {
          FD.toast('Google Slides로 내보냈어요 · ' + info.name);
          self.refreshSlides();
        }).catch(function (e) { FD.toast('Google Slides 내보내기 실패: ' + e.message, true); });
      });
      var slidesRefreshBtn = document.getElementById('drive-slides-refresh');
      if (slidesRefreshBtn) slidesRefreshBtn.addEventListener('click', function () { self.refreshSlides(); });
      var slidesAllChk = document.getElementById('drive-slides-all');
      if (slidesAllChk) slidesAllChk.addEventListener('change', function () {
        if (self.isConnected() && slidesAllChk.checked && !self.hasAllSlidesScope()) {
          FD.toast('“Google 계정 연결”을 다시 눌러 drive.readonly 읽기 권한을 승인하세요');
        }
      });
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
