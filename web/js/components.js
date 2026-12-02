/* figdeck — components: masters, instances, live sync, detach (Figma-style) */
(function (FD) {
  'use strict';

  var VISUAL_KEYS = ['fill', 'fillType', 'gradient', 'stroke', 'strokeWidth', 'radius', 'clipContent', 'shadow'];

  /* 인스턴스에서 개별로 바꿀 수 있는 속성 — 여기 없는 값(위치·크기)은 인스턴스 몫이다 */
  var OVERRIDE_KEYS = [
    'text', 'fill', 'fillType', 'gradient', 'stroke', 'strokeWidth', 'radius', 'opacity',
    'color', 'fontFamily', 'fontSize', 'fontWeight', 'align', 'valign', 'lineHeight',
    'letterSpacing', 'bullet', 'src',
    'chartType', 'chartTitle', 'labels', 'values', 'seriesName', 'showLegend',
    'cells', 'rows', 'cols', 'headerRow', 'headerFill', 'headerColor'
  ];
  /* 크기가 바뀌면 함께 스케일되는 값 — 반올림 오차는 수정으로 보지 않는다 */
  var SCALE_TOLERANCE = { fontSize: 0.7, letterSpacing: 0.3, radius: 0.7 };

  function ensureChildIds(el) {
    if (!el) return el;
    if (!el.childId) el.childId = FD.uid('ch_');
    (el.children || []).forEach(ensureChildIds);
    return el;
  }

  /* 안정적인 childId 로 자식 트리를 평탄하게 — 중첩 그룹 포함 */
  function flatChildren(children, out) {
    out = out || [];
    (children || []).forEach(function (c) {
      out.push(c);
      if (c.children && c.children.length) flatChildren(c.children, out);
    });
    return out;
  }

  function pickProps(el) {
    var out = {};
    if (!el) return out;
    OVERRIDE_KEYS.forEach(function (k) {
      if (el[k] !== undefined) out[k] = FD.clone(el[k]);
    });
    return out;
  }

  function sameValue(a, b, key) {
    var tol = SCALE_TOLERANCE[key];
    if (tol != null && typeof a === 'number' && typeof b === 'number') {
      return Math.abs(a - b) <= tol;
    }
    return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  }

  function applyOverride(el, ov) {
    if (!el || !ov) return el;
    Object.keys(ov).forEach(function (k) {
      if (OVERRIDE_KEYS.indexOf(k) < 0) return;
      el[k] = FD.clone(ov[k]);
    });
    return el;
  }

  function overrideCount(inst) {
    var map = (inst && inst.overrides) || {};
    var n = 0;
    Object.keys(map).forEach(function (k) { n += Object.keys(map[k] || {}).length; });
    return n;
  }

  function list() {
    var doc = FD.model.doc;
    if (!doc.components) doc.components = [];
    return doc.components;
  }

  function eachTopLevel(fn) {
    FD.model.doc.slides.forEach(function (slide) {
      (slide.elements || []).forEach(function (el) { fn(el, slide); });
    });
  }

  function visualOf(el) {
    var out = { type: el.type };
    VISUAL_KEYS.forEach(function (k) { if (el[k] !== undefined) out[k] = FD.clone(el[k]); });
    return out;
  }

  /* a component's own content: bounds + optional container visual + local children */
  function contentFor(master) {
    if (master.type === 'frame' || master.type === 'group') {
      return {
        w: Math.max(1, master.w || 1),
        h: Math.max(1, master.h || 1),
        self: visualOf(master),
        children: FD.clone(master.children || [])
      };
    }
    var c = FD.clone(master);
    delete c.componentId;
    delete c.isMaster;
    c.children = [];
    c.x = 0;
    c.y = 0;
    return { w: Math.max(1, master.w || 1), h: Math.max(1, master.h || 1), self: null, children: [c] };
  }

  function scaleTree(tree, sx, sy) {
    (tree || []).forEach(function (el) {
      el.x = FD.round((el.x || 0) * sx, 1);
      el.y = FD.round((el.y || 0) * sy, 1);
      el.w = FD.round(Math.max(1, (el.w || 1) * sx), 1);
      el.h = FD.round(Math.max(1, (el.h || 1) * sy), 1);
      if (el.fontSize) el.fontSize = FD.round(Math.max(4, el.fontSize * Math.min(sx, sy)), 1);
      if (el.letterSpacing) el.letterSpacing = FD.round(el.letterSpacing * Math.min(sx, sy), 2);
      if (el.radius) el.radius = FD.round(el.radius * Math.min(sx, sy), 1);
      if (el.children) scaleTree(el.children, sx, sy);
    });
    return tree;
  }

  var comps = {
    list: list,
    byId: function (compId) {
      return list().filter(function (c) { return c.id === compId; })[0] || null;
    },
    instancesOf: function (compId) {
      var out = [];
      FD.model.doc.slides.forEach(function (slide) {
        FD.walkSlide(slide, function (el) {
          if (el.type === 'instance' && el.componentId === compId) out.push(el);
        });
      });
      return out;
    },
    masterOf: function (compId) {
      var comp = this.byId(compId);
      if (!comp) return null;
      var loc = FD.model.locate(comp.masterId);
      return loc ? loc.el : null;
    },
    isMaster: function (el) { return !!(el && el.isMaster && el.componentId); },
    isInstance: function (el) { return !!(el && el.type === 'instance' && el.componentId); },

    /* master → instance content: children in instance-local coordinates + the master's own visual */
    buildContent: function (master, inst) {
      ensureChildIds(master);
      var t = contentFor(master);
      var sx = t.w ? (inst && inst.w ? inst.w : t.w) / t.w : 1;
      var sy = t.h ? (inst && inst.h ? inst.h : t.h) / t.h : 1;
      var kids = FD.clone(t.children);
      kids.forEach(function (k) { FD.reid(k); });       /* instance copies get their own ids */
      scaleTree(kids, sx, sy);
      /* 같은 childId 면 지난번 요소 id 를 이어 쓴다 — 편집 중 노드와 선택이 흔들리지 않게 */
      var prev = {};
      flatChildren(inst && inst.children).forEach(function (k) {
        if (k.childId) prev[k.childId] = k.id;
      });
      var applyPrev = function (k) {
        if (k.childId && prev[k.childId]) k.id = prev[k.childId];
        (k.children || []).forEach(applyPrev);
      };
      kids.forEach(applyPrev);
      return { w: t.w, h: t.h, self: t.self ? FD.clone(t.self) : null, kids: kids };
    },

    /* rebuild one instance from its master, preserving the instance's own size/position,
       and re-apply the properties this instance overrides */
    syncInstance: function (inst, master) {
      var built = this.buildContent(master, inst);
      inst.syncW = built.w;
      inst.syncH = built.h;
      inst.self = built.self;
      if (!inst.w) inst.w = built.w;
      if (!inst.h) inst.h = built.h;
      inst.masterName = master.name || '';

      /* baseline(마스터 그대로의 값)를 남겨 두면 다음 커밋에서 '이 인스턴스만 고친 값'을 가려낼 수 있다 */
      var base = {};
      flatChildren(built.kids).forEach(function (k) {
        if (k.childId) base[k.childId] = pickProps(k);
      });
      if (built.self) base['@self'] = pickProps(built.self);
      inst.base = base;

      var ov = inst.overrides || {};
      var known = {};
      flatChildren(built.kids).forEach(function (k) {
        if (!k.childId) return;
        known[k.childId] = true;
        if (ov[k.childId]) applyOverride(k, ov[k.childId]);
      });
      if (built.self && ov['@self']) applyOverride(built.self, ov['@self']);

      /* 마스터에서 사라진 자식의 오버라이드는 정리한다 */
      var cleaned = {};
      Object.keys(ov).forEach(function (id) {
        if (id === '@self' ? !!built.self : known[id]) cleaned[id] = ov[id];
      });
      inst.overrides = cleaned;
      inst.children = built.kids;
      return inst;
    },

    /* 이 인스턴스에서만 바뀐 속성을 overrides 로 뽑아낸다 (커밋 때마다 syncAll 이 호출) */
    captureOverrides: function (inst) {
      if (!inst || inst.type !== 'instance') return inst;
      var base = inst.base;
      if (!base) return inst;
      var map = FD.clone(inst.overrides || {});
      var sx = inst.syncW ? (inst.w || inst.syncW) / inst.syncW : 1;
      var sy = inst.syncH ? (inst.h || inst.syncH) / inst.syncH : 1;
      var factor = Math.min(sx || 1, sy || 1);

      var seen = {};
      flatChildren(inst.children).forEach(function (k) {
        var b = k.childId ? base[k.childId] : null;
        if (!b) return;
        seen[k.childId] = true;
        var ov = map[k.childId] || {};
        OVERRIDE_KEYS.forEach(function (key) {
          if (k[key] === undefined) return;
          var bv = b[key];
          if (typeof bv === 'number' && SCALE_TOLERANCE[key] != null) bv = FD.round(bv * factor, 2);
          if (sameValue(k[key], bv, key)) delete ov[key];
          else ov[key] = FD.clone(k[key]);
        });
        if (Object.keys(ov).length) map[k.childId] = ov; else delete map[k.childId];
      });
      /* 마스터에서 새로 생긴 자식은 아직 인스턴스에 없으니 오버라이드를 만들지 않는다 */
      Object.keys(map).forEach(function (id) {
        if (id !== '@self' && !seen[id] && base[id]) delete map[id];
      });

      var sb = base['@self'];
      if (sb && inst.self) {
        var so = map['@self'] || {};
        OVERRIDE_KEYS.forEach(function (key) {
          if (inst.self[key] === undefined) return;
          if (sameValue(inst.self[key], sb[key], key)) delete so[key];
          else so[key] = FD.clone(inst.self[key]);
        });
        if (Object.keys(so).length) map['@self'] = so; else delete map['@self'];
      } else if (!sb) {
        delete map['@self'];
      }
      inst.overrides = map;
      return inst;
    },

    /* 인스펙터용: 이 인스턴스가 개별로 바꾼 속성의 자식 목록 */
    overrideReport: function (inst) {
      var out = [];
      if (!inst || !inst.overrides) return out;
      var names = {};
      flatChildren(inst.children).forEach(function (k) {
        if (k.childId) names[k.childId] = k.name || FD.defaultName(k);
      });
      Object.keys(inst.overrides).forEach(function (id) {
        var ov = inst.overrides[id];
        var keys = Object.keys(ov);
        if (!keys.length) return;
        out.push({ childId: id, name: id === '@self' ? '인스턴스 배경' : (names[id] || '자식'), keys: keys });
      });
      return out;
    },

    /* 한 속성(또는 자식 전체)을 마스터 기본값으로 되돌린다 */
    resetOverrides: function (inst, childId, keys) {
      if (!inst || !inst.overrides) return 0;
      var ov = inst.overrides[childId];
      if (!ov) return 0;
      var n = 0;
      (keys && keys.length ? keys : Object.keys(ov)).forEach(function (k) {
        if (ov[k] !== undefined) { delete ov[k]; n++; }
      });
      if (!Object.keys(ov).length) delete inst.overrides[childId];
      var master = this.masterForInstance(inst);
      if (master) this.syncInstance(inst, master);
      return n;
    },

    masterForInstance: function (inst) {
      if (!inst || !inst.componentId) return null;
      var loc = FD.model.locate((this.byId(inst.componentId) || {}).masterId);
      return loc ? loc.el : null;
    },

    /* 인스턴스 안의 자식 하나를 childId 로 찾는다 (더블클릭 텍스트 편집용) */
    childByChildId: function (inst, childId) {
      var found = null;
      flatChildren(inst && inst.children).forEach(function (k) {
        if (!found && k.childId === childId) found = k;
      });
      return found;
    },

    overrideKeys: OVERRIDE_KEYS,
    overrideCount: overrideCount,

    /* all instances follow their master — called on every model commit */
    syncAll: function () {
      var doc = FD.model.doc;
      if (!doc || !doc.components || !doc.components.length) return 0;
      var n = 0;
      var masters = {};
      eachTopLevel(function (el) {
        if (el.isMaster && el.componentId) masters[el.componentId] = el;
      });
      doc.components.forEach(function (comp) {
        var master = masters[comp.id] || null;
        if (!master) {
          var loc = FD.model.locate(comp.masterId);
          master = loc ? loc.el : null;
        }
        if (!master) return;
        comp.masterId = master.id;
        var seen = [];
        doc.slides.forEach(function (slide) {
          FD.walkSlide(slide, function (el) {
            if (el.type !== 'instance' || el.componentId !== comp.id) return;
            if (seen.indexOf(el) >= 0) return;
            seen.push(el);
            comps.captureOverrides(el);      /* 개별 수정은 덮어쓰지 않는다 */
            comps.syncInstance(el, master);   /* 마스터 디자인은 그대로 전파 */
            n++;
          });
        });
      });
      return n;
    },

    /* register the selection (or an explicit id list) as a component */
    create: function (ids) {
      var use = (ids && ids.length ? ids : FD.state.selection.slice());
      if (!use.length) { FD.toast('컴포넌트로 등록할 요소를 선택하세요', true); return null; }
      if (use.join() !== FD.state.selection.join()) FD.model.select(use);
      var master;
      if (use.length > 1) master = FD.model.groupSelection();
      else master = FD.model.selectedEl();
      if (!master) return null;
      if (master.type === 'instance') { FD.toast('인스턴스는 컴포넌트가 될 수 없어요', true); return null; }
      if (master.isMaster && master.componentId) {
        var existing = this.byId(master.componentId);
        if (existing) return existing;
      }
      ensureChildIds(master);        /* 자식마다 안정적인 childId — 인스턴스 오버라이드의 열쇠 */
      var comp = {
        id: FD.uid('cmp_'),
        name: master.name || FD.defaultName(master),
        masterId: master.id
      };
      var doc = FD.model.doc;
      FD.model.tx(function () {
        master.componentId = comp.id;
        master.isMaster = true;
        doc.components = doc.components || [];
        doc.components.push(comp);
      });
      FD.bus.emit('doc');
      FD.toast('컴포넌트 “' + comp.name + '” 등록 · 이제 인스턴스를 놓을 수 있어요');
      return comp;
    },

    /* place a new instance of a component on the current slide */
    addInstance: function (compId) {
      var comp = this.byId(compId);
      if (!comp) { FD.toast('컴포넌트를 찾을 수 없어요', true); return null; }
      var loc = FD.model.locate(comp.masterId);
      if (!loc) { FD.toast('마스터 컴포넌트를 찾을 수 없어요', true); return null; }
      var master = loc.el;
      var t = contentFor(master);
      var doc = FD.model.doc;
      var slide = FD.model.current();
      if (!slide) return null;
      var w = t.w, h = t.h;
      var onThis = slide.elements.filter(function (e) { return e.type === 'instance' && e.componentId === compId; }).length;
      var x = FD.clamp(FD.round((doc.slideW - w) / 2 + onThis * 28, 1), 0, Math.max(0, doc.slideW - w));
      var y = FD.clamp(FD.round((doc.slideH - h) / 2 + onThis * 28, 1), 0, Math.max(0, doc.slideH - h));
      if (loc.slide === slide && Math.abs(master.x - x) < 12 && Math.abs(master.y - y) < 12) {
        x = FD.clamp(master.x + 32, 0, Math.max(0, doc.slideW - w));
        y = FD.clamp(master.y + 32, 0, Math.max(0, doc.slideH - h));
      }
      var inst = FD.newElement('instance', {
        componentId: compId, x: x, y: y, w: w, h: h,
        name: '인스턴스 · ' + (master.name || comp.name)
      });
      this.syncInstance(inst, master);
      FD.model.tx(function () { FD.model.addElement(inst); });
      FD.model.select([inst.id]);
      FD.view.render();
      FD.toast('인스턴스 추가 · 마스터를 고치면 함께 바뀝니다');
      return inst;
    },

    /* turn an instance back into an ordinary object / group */
    detach: function (el) {
      if (!el || el.type !== 'instance') return null;
      var slide = FD.model.slide(FD.state.currentSlideId);
      if (!slide) return null;
      var i = slide.elements.indexOf(el);
      if (i < 0) {
        var loc = FD.model.locate(el.id);
        if (loc && loc.slide) { slide = loc.slide; i = slide.elements.indexOf(loc.el); }
      }
      if (i < 0) return null;
      var kids = FD.clone(el.children || []);
      var self = el.self;
      var made;
      FD.model.tx(function () {
        if (kids.length === 1 && !self) {
          var c = kids[0];
          c.x = FD.round(el.x + (c.x || 0), 1);
          c.y = FD.round(el.y + (c.y || 0), 1);
          c.rotation = FD.round(((c.rotation || 0) + (el.rotation || 0)) % 360, 1);
          c.opacity = FD.round((c.opacity == null ? 1 : c.opacity) * (el.opacity == null ? 1 : el.opacity), 2);
          made = c;
        } else {
          var node = FD.newElement(self && self.type === 'frame' ? 'frame' : 'group', {
            x: el.x, y: el.y, w: el.w, h: el.h,
            rotation: el.rotation || 0,
            opacity: el.opacity == null ? 1 : el.opacity,
            name: String(el.name || '인스턴스').replace(/^인스턴스 · /, '') + ' (분리)'
          });
          if (self) VISUAL_KEYS.forEach(function (k) { if (self[k] !== undefined) node[k] = FD.clone(self[k]); });
          else node.fill = null;
          node.children = kids;
          made = node;
        }
        made.componentId = null;
        delete made.isMaster;
        delete made.overrides;
        delete made.base;
        delete made.childId;
        slide.elements.splice(i, 1, made);
      });
      FD.state.selection = [made.id];
      FD.bus.emit('doc');
      FD.toast('인스턴스를 분리했어요 · 이제 독립된 객체입니다');
      return made;
    },

    goToMaster: function (compId) {
      var comp = this.byId(compId);
      if (!comp) return null;
      var loc = FD.model.locate(comp.masterId);
      if (!loc) { FD.toast('마스터를 찾을 수 없어요', true); return null; }
      FD.model.setCurrentSlide(loc.slide.id);
      FD.model.select([loc.el.id], loc.slide.id);
      FD.view.render();
      FD.view.fit();
      FD.toast('마스터 컴포넌트로 이동');
      return loc.el;
    },

    rename: function (compId, name) {
      var comp = this.byId(compId);
      if (!comp || !String(name || '').trim()) return null;
      comp.name = String(name).trim();
      var master = this.masterOf(compId);
      if (master) master.name = comp.name;
      FD.model.save();
      FD.bus.emit('doc');
      return comp;
    },

    remove: function (compId) {
      var self = this;
      var comp = this.byId(compId);
      if (!comp) return false;
      /* instances become plain objects so nothing silently disappears */
      this.instancesOf(compId).slice().forEach(function (inst) { self.detach(inst); });
      var master = this.masterOf(compId);
      FD.model.tx(function () {
        FD.model.doc.components = list().filter(function (c) { return c.id !== compId; });
        if (master) { master.componentId = null; delete master.isMaster; }
      });
      FD.bus.emit('doc');
      FD.toast('컴포넌트를 삭제했어요 (인스턴스는 독립 객체가 됨)');
      return true;
    },

    contents: contentFor,
    scaleTree: scaleTree,

    /* ───────── left panel ───────── */
    init: function () {
      var wrap = document.getElementById('component-list');
      if (!wrap) return;
      var self = this;
      var addBtn = document.getElementById('btn-add-component');
      if (addBtn) {
        addBtn.addEventListener('click', function () {
          self.create();
          FD.view.render();
        });
      }
      FD.bus.on('doc', function () { self.renderPanel(); });
      FD.bus.on('slide', function () { self.renderPanel(); });
      FD.bus.on('selection', function () { self.renderPanel(); });
      this.renderPanel();
    },

    renderPanel: function () {
      var wrap = document.getElementById('component-list');
      if (!wrap) return;
      var self = this;
      var compsList = list();
      var count = document.getElementById('component-count');
      if (count) count.textContent = compsList.length;
      wrap.innerHTML = '';
      if (!compsList.length) {
        wrap.innerHTML = '<div class="comp-empty">요소를 선택하고 <b>Ctrl+Alt+K</b>로<br>컴포넌트를 만들면 여기 모입니다.</div>';
        return;
      }
      compsList.forEach(function (comp, i) {
        var master = self.masterOf(comp.id);
        var row = document.createElement('div');
        row.className = 'component-row' + (master && FD.state.selection.indexOf(master.id) >= 0 ? ' sel' : '');
        row.dataset.comp = comp.id;
        row.dataset.testid = 'component-row-' + (i + 1);
        row.title = comp.name + ' · 클릭하면 인스턴스를 추가합니다';

        var ico = document.createElement('span');
        ico.className = 'c-ico';
        ico.innerHTML = FD.icon.instance;

        var name = document.createElement('span');
        name.className = 'c-name';
        name.textContent = comp.name;

        var used = self.instancesOf(comp.id).length;
        var meta = document.createElement('span');
        meta.className = 'c-meta';
        meta.textContent = used ? used + '개' : '';

        var add = document.createElement('button');
        add.className = 'l-btn c-add';
        add.innerHTML = FD.icon.plus;
        add.title = '인스턴스 추가';
        add.dataset.act = 'instance';
        add.dataset.testid = 'component-add-' + (i + 1);
        add.addEventListener('click', function (e) {
          e.stopPropagation();
          self.addInstance(comp.id);
        });

        row.appendChild(ico);
        row.appendChild(name);
        row.appendChild(meta);
        row.appendChild(add);
        row.addEventListener('click', function (e) {
          if (e.target.closest('.l-btn')) return;
          self.addInstance(comp.id);
        });
        row.addEventListener('contextmenu', function (e) {
          if (!FD.contextMenu) return;
          e.preventDefault();
          FD.contextMenu.openForComponent(comp.id, e.clientX, e.clientY);
        });
        wrap.appendChild(row);
      });
    }
  };

  FD.components = comps;
})(window.FD);
