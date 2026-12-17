/* figdeck — 로컬 브리지(local/server.py, 기본 localhost:4790)로 .pptx를 보내 PowerPoint 앱에서 바로 열기 */
(function (FD) {
  'use strict';

  /* Electron 데스크톱 셸이 preload 로 넘겨 준 내장 브리지 — 별도 토큰 입력·Python 실행 없이 자동 연결 */
  var DESKTOP = (typeof window !== 'undefined' && window.xynxDesktop && window.xynxDesktop.bridgeBase)
    ? window.xynxDesktop : null;
  var DEFAULT_BASE = DESKTOP
    ? String(DESKTOP.bridgeBase).replace(/\/+$/, '')
    : 'http://127.0.0.1:4790';
  var PROBE_TIMEOUT = 1500;

  var lb = {
    base: DEFAULT_BASE,
    token: '',            /* 브리지 연결 토큰 — 서버 콘솔에 출력되는 값 (X-Xynx-Token) */
    status: null,          /* 마지막 /health 응답 — null이면 아직 모름 */
    busy: false,
    lastResult: null,      /* 마지막 /open-pptx 응답 {ok, path, filename, bytes, launch} */
    lastError: '',
    edit: null,            /* /edit-slide 세션 — {sessionId, slideId, index, name, path, launch, dryRun, …} */
    EDIT_POLL_MS: 1200,
    EDIT_MAX_MS: 3 * 60 * 60 * 1000,

    /* ───────── settings ───────── */
    load: function () {
      var self = this;
      if (DESKTOP) {
        /* 앱 창은 언제나 내장 브리지를 쓴다 — 저장된 주소·토큰이 있어도 덮어쓴다 */
        this.base = DEFAULT_BASE;
        this.token = String(DESKTOP.bridgeToken || '');
        return Promise.resolve(self);
      }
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
          self.lastError = DESKTOP
            ? '내장 브리지가 응답하지 않습니다 — 앱을 다시 시작해 주세요'
            : '브리지가 응답하지 않습니다 — 터미널에서 python3 local/server.py 를 실행하세요';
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
        .then(function (blob) {
          if (DESKTOP) return { blob: blob };
          return blobToBase64(blob).then(function (b64) { return { blob: blob, b64: b64 }; });
        })
        .then(function (pack) {
          if (DESKTOP) return fetch(self.base + '/open-pptx', {
            method: 'POST', redirect: 'error', headers: self.headers({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'X-Filename': encodeURIComponent(name) }), body: pack.blob
          });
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
        if (!self.isConnected()) self.openHelp();
        FD.toast((e && e.message) || 'PowerPoint로 열 수 없었습니다', true);
        throw e;
      });
    },

    /* ───────── 한 장 왕복 편집 (POST /edit-slide) ─────────
     *  1) 이 슬라이드만 .pptx 로 만들어 브리지에 보낸다 → 브리지가 임시 파일로 저장하고 PowerPoint 를 연다
     *  2) 상태 모달을 띄우고 GET /edit-slide/<id>/status 를 폴링한다
     *  3) PowerPoint 에서 저장(Ctrl+S)해 파일이 바뀌면(GET …/file) 그 1장으로 슬라이드를 교체하고 세션을 지운다
     *  실패해도 모달에 이유를 보여 주고 '지금 가져오기'를 다시 누를 수 있게 둔다. */
    startSlideEdit: function (index, opts) {
      var self = this;
      opts = opts || {};
      if (this.editStarting || (this.edit && !this.edit.stopped)) {
        return Promise.reject(new Error('이미 PowerPoint에서 편집 중인 슬라이드가 있습니다 — 그 창에서 가져오거나 취소하세요'));
      }
      var at = (typeof index === 'number' && index >= 0) ? index : FD.model.indexOfSlide(FD.state.currentSlideId);
      var slide = FD.model.doc && FD.model.doc.slides[at];
      if (!slide) return Promise.reject(new Error('편집할 슬라이드를 찾을 수 없습니다'));
      var doc = FD.model.doc;
      var originalBacked = !!(slide.pptxSourceRequired || slide.passthrough || doc.nativeSource);
      var native = !!(doc.nativeSource && FD.store.hasNativeWorkspace);
      var startDigest = FD.passthrough.digestSlide(slide);
      var exactTarget = slide.passthrough && slide.passthrough.archiveId && slide.passthrough.digest === startDigest;
      if (originalBacked && !exactTarget) return Promise.reject(new Error('원본 PPTX를 그대로 읽을 수 없거나 이 장이 이미 바뀌었습니다. 원본을 다시 열고 시작하세요.'));
      if (native && ((doc.nativeSlidePaths || []).length !== doc.slides.length || doc.slides.some(function (item,i) {
        return !item.passthrough || item.passthrough.archiveId !== doc.nativeSource || item.passthrough.slidePath !== doc.nativeSlidePaths[i]
          || item.passthrough.digest !== FD.passthrough.digestSlide(item);
      }))) return Promise.reject(new Error('원본과 다른 웹 편집이 있어 원본 패키지에 한 장만 바꾸는 작업을 시작하지 않았습니다.'));
      var name = (FD.exporter.safeName(FD.model.doc.title) || 'xynxppt') + '-slide-' + (at + 1) + '.pptx';
      var slideId = slide.id;
      this.lastError = '';
      this.editStarting = true;
      return this.probe()
        .then(function () {
          if (native) return fetch(self.base + '/edit-slide', {
            method: 'POST', redirect:'error', headers:self.headers({'Content-Type':'application/vnd.xynxppt.edit+json'}),
            body:JSON.stringify({archiveId:doc.nativeSource,slidePath:slide.passthrough.slidePath,name:name,dryRun:!!opts.dryRun})
          }).then(function(res){return res.json().then(function(body){
            if(!res.ok||!body.ok)throw new Error(body.error||'원본 편집 파일을 만들지 못했습니다');
            return body;
          });});
          return FD.exporter.singleSlideBlob(at);
        })
        .then(function (pack) {
          if (native) return pack;
          if (originalBacked && !pack.preserved) throw new Error('원본을 보존하지 못해 편집을 시작하지 않았습니다.');
          return blobToBase64(pack.blob).then(function (b64) {
            return fetch(self.base + '/edit-slide', {
              method: 'POST',
              headers: self.headers({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ name: name, data: b64, size: pack.blob.size, dryRun: !!opts.dryRun })
            });
          }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (body) {
              if (res.status === 401) throw new Error('브리지 연결 토큰이 필요합니다 — 서버 콘솔의 token 값을 입력하세요');
              if (res.status === 403) throw new Error('이 사이트는 브리지에서 허용되지 않은 출처입니다');
              if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || ('브리지 오류 ' + res.status));
              return body;
            });
          });
        })
        .then(function (body) {
          self.editStarting = false;
          self.edit = {
            sessionId: body.sessionId, path: body.path || '', name: body.filename || name,
            native: native, archiveId: doc.nativeSource || null, originalDoc: doc, digest: startDigest,
            slideId: slideId, index: at, launch: body.launch || null, dryRun: !!body.dryRun,
            startedAt: Date.now(), lastPoll: 0, status: body.dryRun ? 'saved' : 'waiting',
            error: '', pulling: false, stopped: false, imported: null, timer: 0
          };
          self.lastResult = body;
          self.openEditModal();
          self.render();
          self.schedulePoll();
          return body;
        })
        .catch(function (e) {
          self.editStarting = false;
          self.lastError = String((e && e.message) || e);
          self.render();
          throw e;
        });
    },

    schedulePoll: function (delay) {
      var self = this;
      var ed = this.edit;
      if (!ed || ed.stopped || ed.held) return;
      clearTimeout(ed.timer);
      ed.timer = setTimeout(function () { self.pollEdit(); }, delay == null ? this.EDIT_POLL_MS : delay);
    },

    pollEdit: function () {
      var self = this;
      var ed = this.edit;
      if (!ed || ed.stopped) return;
      if (Date.now() - ed.startedAt > this.EDIT_MAX_MS) {
        ed.status = 'expired';
        ed.error = '편집 세션이 너무 오래되었습니다 — 다시 시작해 주세요';
        self.render();
        return;
      }
      ed.lastPoll = Date.now();
      fetch(this.base + '/edit-slide/' + encodeURIComponent(ed.sessionId) + '/status', {
        method: 'GET', cache: 'no-store', headers: this.headers()
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (res.status === 404 || res.status === 410) {
            ed.status = 'gone';
            ed.error = '브리지가 이 편집 세션을 찾을 수 없습니다 (서버가 다시 시작됐을 수 있어요)';
            ed.stopped = true;
            self.render();
            return null;
          }
          if (!res.ok || !body || body.ok === false) throw new Error((body && body.error) || ('브리지 오류 ' + res.status));
          return body;
        });
      }).then(function (body) {
        if (!body || !self.edit || self.edit.sessionId !== ed.sessionId) return;
        if (body.writing && !body.changed) {
          ed.status = 'writing';
          self.render();
          self.schedulePoll(700);
          return;
        }
        if (body.changed) {
          ed.status = 'changed';
          self.render();
          if (!ed.pulling) self.pullEdit({ sha256: body.sha256 });
          return;
        }
        ed.status = ed.status === 'changed' ? 'waiting' : ed.status;
        self.render();
        self.schedulePoll();
      }).catch(function (e) {
        if (!self.edit || self.edit.stopped) return;
        self.edit.error = String((e && e.message) || e);
        self.edit.status = 'error';
        self.render();
        self.schedulePoll(3000);
      });
    },

    /* 수정된 .pptx 를 받아 그 슬라이드를 교체하고 세션을 정리한다 */
    pullEdit: function (opts) {
      var self = this;
      opts = opts || {};
      var ed = this.edit;
      if (!ed || ed.pulling) return Promise.resolve(null);
      if (ed.stopped && ed.imported) return Promise.resolve(ed.imported);
      ed.pulling = true;
      ed.error = '';
      var index = FD.model.indexOfSlide(ed.slideId);
      if (index < 0) {
        ed.pulling = false;
        ed.status = 'error';
        ed.held = true;
        ed.error = '편집하던 슬라이드가 덱에서 사라져 덮어쓰지 않았습니다. 편집 파일은 원래 위치에 남았습니다.';
        this.render();
        return Promise.resolve(null);
      }
      function targetIndex() {
        var current = FD.model.indexOfSlide(ed.slideId);
        var slide = current >= 0 && FD.model.doc.slides[current];
        if (self.edit !== ed || ed.stopped || FD.model.doc !== ed.originalDoc || !slide || FD.passthrough.digestSlide(slide) !== ed.digest) {
          throw new Error('PowerPoint 편집 중 웹의 덱/대상 장이 바뀌었습니다. 덮어쓰지 않았고 편집 파일은 남겨 두었습니다.');
        }
        if (ed.native && (FD.model.doc.nativeSource !== ed.archiveId || (FD.model.doc.nativeSlidePaths || []).length !== FD.model.doc.slides.length || FD.model.doc.slides.some(function (item,i) {
          return !item.passthrough || item.passthrough.archiveId !== ed.archiveId || item.passthrough.slidePath !== FD.model.doc.nativeSlidePaths[i]
            || item.passthrough.digest !== FD.passthrough.digestSlide(item);
        }))) throw new Error('원본 전체와 다른 웹 편집이 있어 자동 반영하지 않았습니다.');
        return current;
      }
      var root = this.base + '/edit-slide/' + encodeURIComponent(ed.sessionId);
      function getJson(response) { return response.json().catch(function(){return {};}).then(function(body){
        if(!response.ok||!body.ok)throw new Error(body.error||'PowerPoint 저장본을 확인하지 못했습니다');return body;
      }); }
      var job = ed.native ? Promise.resolve().then(function() {
        targetIndex();
        if (opts.sha256) return opts.sha256;
        return fetch(root+'/status',{headers:self.headers(),cache:'no-store',redirect:'error'}).then(getJson).then(function(body){
          if(!body.changed||body.writing||!body.sha256)throw new Error('실제 변경이 저장될 때까지 기다려 주세요.');return body.sha256;
        });
      }).then(function(sha){
        return fetch(root+'/commit',{method:'POST',redirect:'error',headers:self.headers({'Content-Type':'application/json'}),body:JSON.stringify({sha256:sha})}).then(getJson);
      }).then(function(out){
        return FD.store.nativeArchive(out.id).then(function(bytes){
          return FD.importer.replaceSlideFromPptx(targetIndex(),bytes,ed.name,{
            archiveId:out.id,onlyPath:out.slidePath,baseArchiveId:ed.archiveId,digest:ed.digest,
            beforeApply:function(){return FD.store.verifyNativeArchive(out.id).then(targetIndex);}
          });
        }).then(function(result){
          return result.durable.then(function(saved){
            if(!saved||saved.status!=='saved')throw new Error('편집 파일은 남겼지만 프로젝트에 저장하지 못했습니다. 복구 전에 앱을 닫지 마세요.');
            delete result.durable;result.unchanged=out.unchanged;return result;
          });
        });
      }) : fetch(root + '/file', {
        method: 'GET', cache: 'no-store', headers: this.headers()
      }).then(function (res) {
        if (!res.ok) {
          return res.json().catch(function () { return {}; }).then(function (body) {
            throw new Error((body && body.error) || ('수정된 파일을 받지 못했습니다 (브리지 ' + res.status + ')'));
          });
        }
        return res.arrayBuffer();
      }).then(function (buf) {
        if (!buf || !buf.byteLength) throw new Error('수정된 파일이 비어 있습니다');
        return FD.importer.replaceSlideFromPptx(targetIndex(), buf, ed.name, { digest:ed.digest,beforeApply:targetIndex });
      });
      return job.then(function (result) {
        ed.imported = result;
        ed.status = 'done';
        ed.pulling = false;
        ed.stopped = true;
        clearTimeout(ed.timer);
        FD.view.render();
        self.render();
        var line = '슬라이드 ' + (result.index + 1) + '을 PowerPoint 저장본으로 바꿨어요' +
          (ed.native ? ' · 나머지 ' + result.unchanged + '장 원본 유지' : (result.passthrough ? ' · 원본 자료 연결됨' : ''));
        FD.toast(line, !result.passthrough);
        /* 세션 정리는 실패해도 결과에 영향 없음 */
        return self.endEditSession().then(function () { return result; });
      }).catch(function (e) {
        ed.pulling = false;
        ed.status = 'error';
        ed.error = String((e && e.message) || e);
        if(ed.native) ed.held = true;
        self.render();
        self.schedulePoll(3000);
        return null;
      });
    },

    /* 서버의 임시 파일·세션 삭제 */
    endEditSession: function (keep) {
      var ed = this.edit;
      if (!ed || !ed.sessionId) return Promise.resolve(false);
      var url = this.base + '/edit-slide/' + encodeURIComponent(ed.sessionId) + (keep ? '?keep=1' : '');
      return fetch(url, { method: 'DELETE', headers: this.headers() }).then(function (res) {
        return res.ok;
      }, function () { return false; });
    },

    cancelEdit: function (opts) {
      opts = opts || {};
      var ed = this.edit;
      if (!ed) { this.closeEditModal(); return Promise.resolve(false); }
      ed.stopped = true;
      clearTimeout(ed.timer);
      var done = this.endEditSession(ed.native && !ed.imported);
      this.closeEditModal();
      this.edit = null;
      this.render();
      if (!opts.quiet && !ed.imported) FD.toast(ed.native ? '이 덱은 그대로입니다. PowerPoint 편집 파일은 표시된 위치에 남겼어요.' : 'PowerPoint 편집을 취소했어요 — 이 덱은 바뀌지 않았습니다');
      return done;
    },

    /* ── 상태 모달 ── */
    openEditModal: function () {
      var modal = document.getElementById('slide-edit-modal');
      if (modal) modal.hidden = false;
      this.render();
    },
    closeEditModal: function () {
      var modal = document.getElementById('slide-edit-modal');
      if (modal) modal.hidden = true;
    },
    isEditing: function () { return !!(this.edit && !this.edit.stopped); },

    renderEdit: function () {
      var ed = this.edit;
      var modal = document.getElementById('slide-edit-modal');
      var badge = document.querySelector('[data-testid=slide-edit-badge]');
      var float = document.getElementById('slide-edit-float');
      var text = document.querySelector('[data-testid=slide-edit-text]');
      var file = document.querySelector('[data-testid=slide-edit-file]');
      var err = document.querySelector('[data-testid=slide-edit-error]');
      var pull = document.getElementById('slide-edit-pull');
      var cancel = document.getElementById('slide-edit-cancel');

      if (!ed) {
        if (modal) modal.hidden = true;
        if (float) float.hidden = true;
        return;
      }
      var label = {
        waiting: '저장 대기 중', writing: '저장 중…', changed: '저장 감지 — 가져오는 중…',
        saved: '저장만 함 (앱 실행 없음)', done: '반영 완료', error: '오류', gone: '세션 없음', expired: '시간 초과'
      }[ed.status] || '대기 중';
      if (badge) { badge.textContent = label; badge.dataset.state = ed.status; }
      if (float) {
        var live = !ed.stopped;
        float.hidden = !live;
        if (live) float.textContent = 'PowerPoint 편집 중 · 슬라이드 ' + (ed.index + 1) + ' · ' + label;
      }
      if (text) {
        if (ed.status === 'saved') {
          text.innerHTML = '이 파일을 저장했습니다 — PowerPoint에서 직접 열어 고친 뒤 <b>저장(Ctrl+S)</b>하고 <b>지금 가져오기</b>를 누르세요.';
        } else if (ed.status === 'done') {
          text.textContent = ed.native ? '선택한 장을 교체했고 나머지 장과 원본 파일은 그대로 두었습니다.' : '저장한 장을 편집기에 반영했습니다.';
        } else if (ed.status === 'error') {
          text.textContent = '아직 반영하지 못했습니다. 아래 사유를 확인하세요. 편집 파일은 표시된 위치에 남아 있습니다.';
        } else {
          text.textContent = ed.native ? 'PowerPoint에서 저장하면 선택한 장과 원본 버전을 검사한 뒤 반영합니다. 노트·기존 링크·원본 레이아웃을 바꾸는 작업은 제한됩니다.'
            : 'PowerPoint에서 이 슬라이드를 고치고 저장하면 변경을 확인합니다.';
        }
      }
      if (file) {
        var where = ed.launch && ed.launch.launched ? 'PowerPoint에서 열었습니다' : '저장 위치';
        file.textContent = '슬라이드 ' + (ed.index + 1) + ' · ' + (ed.name || '') + ' · ' + where + (ed.path ? ' · ' + ed.path : '');
      }
      if (err) { err.hidden = !ed.error; err.textContent = ed.error || ''; }
      if (pull) pull.disabled = !!ed.pulling || ed.stopped;
      if (cancel) cancel.textContent = ed.stopped ? '닫기' : '취소';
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
      this.renderEdit();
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

      /* 한 장 편집 상태 모달 */
      var seClose = document.getElementById('slide-edit-close');
      if (seClose) seClose.addEventListener('click', function () { self.closeEditModal(); });
      var seModal = document.getElementById('slide-edit-modal');
      if (seModal) seModal.addEventListener('click', function (e) { if (e.target === seModal) self.closeEditModal(); });
      var pull = document.getElementById('slide-edit-pull');
      if (pull) pull.addEventListener('click', function () { self.pullEdit({ manual: true }); });
      var cancel = document.getElementById('slide-edit-cancel');
      if (cancel) cancel.addEventListener('click', function () {
        if (self.edit && self.edit.stopped) self.cancelEdit({ quiet: true });
        else self.cancelEdit();
      });
      var float = document.getElementById('slide-edit-float');
      if (float) float.addEventListener('click', function () { self.openEditModal(); });

      this.load().then(function () {
        self.render();
        /* 데스크톱 앱은 내장 브리지가 항상 떠 있으니 상태를 미리 확인해 둔다 */
        if (DESKTOP) self.probe().catch(function () { /* 상태 문구로 안내 */ });
      });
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
