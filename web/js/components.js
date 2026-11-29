/* figdeck — components: masters, instances, live sync, detach (Figma-style) */
(function (FD) {
  'use strict';

  var VISUAL_KEYS = ['fill', 'fillType', 'gradient', 'stroke', 'strokeWidth', 'radius', 'clipContent', 'shadow'];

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

    /* rebuild one instance from its master, preserving the instance's own size/position */
    syncInstance: function (inst, master) {
      var t = contentFor(master);
      inst.syncW = t.w;
      inst.syncH = t.h;
      inst.self = t.self;
      if (!inst.w) inst.w = t.w;
      if (!inst.h) inst.h = t.h;
      var sx = t.w ? inst.w / t.w : 1;
      var sy = t.h ? inst.h / t.h : 1;
      var kids = FD.clone(t.children);
      kids.forEach(function (k) { FD.reid(k); });       /* instance copies get their own ids */
      inst.children = scaleTree(kids, sx, sy);
      inst.masterName = master.name || '';
      return inst;
    },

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
            comps.syncInstance(el, master);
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
