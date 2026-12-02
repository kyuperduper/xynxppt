/* figdeck — .pptx 불러오기 보고서: 배너 + 슬라이드별 상세 모달
 *
 * importer 가 수집한 단순화·건너뜀·근사 항목을 보여 주고, 항목을 누르면 그 슬라이드로 이동합니다.
 * 보고서는 마지막으로 불러온 파일 것을 기억해 두었다가 열기 메뉴에서 다시 열 수 있습니다.
 */
(function (FD) {
  'use strict';

  function $(id) { return document.getElementById(id); }

  var report = {
    last: null,

    /* 불러오기 직후 — 배너에 요약을 띄운다 */
    show: function (rep) {
      if (!rep) return;
      this.last = rep;
      this.renderBanner();
    },

    summaryText: function (rep) {
      var prefix = rep.mode === 'merge' ? '병합 · ' : '';
      var total = rep.importedSlides || (rep.slides || []).length;
      return prefix + total + '장 불러옴 · 확인할 슬라이드 ' + (rep.slidesWithIssues || 0) + '장';
    },

    renderBanner: function () {
      var bar = $('import-report-banner');
      if (!bar || !this.last) return;
      var text = $('import-banner-text');
      if (text) text.textContent = this.summaryText(this.last);
      var open = $('import-banner-open');
      if (open) {
        open.disabled = !(this.last.totalItems > 0);
        open.title = this.last.totalItems ? '무엇이 바뀌었는지 슬라이드별로 봅니다' : '확인할 항목이 없습니다';
      }
      bar.hidden = false;
    },

    hideBanner: function () {
      var bar = $('import-report-banner');
      if (bar) bar.hidden = true;
    },

    open: function (rep) {
      if (rep) this.last = rep;
      var modal = $('import-report-modal');
      if (!modal) return;
      if (!this.last) { FD.toast('불러오기 보고서가 아직 없어요 — .pptx를 먼저 열어 주세요', true); return; }
      modal.hidden = false;
      this.render();
    },

    close: function () {
      var modal = $('import-report-modal');
      if (modal) modal.hidden = true;
    },

    render: function () {
      var rep = this.last;
      var list = $('import-report-list');
      var summary = $('import-report-summary');
      var sub = $('import-report-sub');
      if (!rep || !list) return;
      if (sub) sub.textContent = (rep.name || '가져온 파일') + ' · ' + this.summaryText(rep);
      if (summary) {
        var c = rep.counts || {};
        summary.innerHTML =
          '<span class="rs-pill rs-simplified">단순화 ' + (c.simplified || 0) + '</span>' +
          '<span class="rs-pill rs-skipped">건너뜀 ' + (c.skipped || 0) + '</span>' +
          '<span class="rs-pill rs-approximated">근사 ' + (c.approximated || 0) + '</span>' +
          '<span class="rs-note">항목을 누르면 그 슬라이드로 이동합니다</span>';
      }
      list.innerHTML = '';
      if (!(rep.slides || []).length) {
        var empty = document.createElement('div');
        empty.className = 'drive-empty';
        empty.dataset.testid = 'import-report-empty';
        empty.textContent = '확인할 항목이 없습니다 — 모든 개체를 원본 그대로 가져왔습니다.';
        list.appendChild(empty);
        return;
      }
      rep.slides.forEach(function (entry) {
        var group = document.createElement('div');
        group.className = 'report-group';
        group.dataset.testid = 'import-report-slide-' + entry.index;

        var head = document.createElement('div');
        head.className = 'report-slide-head';
        var num = document.createElement('b');
        num.textContent = '슬라이드 ' + ((entry.deckIndex != null ? entry.deckIndex : entry.index) + 1);
        var nm = document.createElement('span');
        var fallback = '슬라이드 ' + ((entry.deckIndex != null ? entry.deckIndex : entry.index) + 1);
        nm.textContent = (entry.slideName && entry.slideName !== fallback) ? entry.slideName : '';
        head.appendChild(num);
        head.appendChild(nm);
        group.appendChild(head);

        entry.items.forEach(function (item, i) {
          var row = document.createElement('button');
          row.className = 'report-item';
          row.dataset.testid = 'import-report-item-' + entry.index + '-' + i;
          row.dataset.kind = item.kind;

          var pill = document.createElement('span');
          pill.className = 'rs-pill rs-' + item.kind;
          pill.textContent = item.label;

          var body = document.createElement('span');
          body.className = 'report-item-body';
          var reason = document.createElement('span');
          reason.className = 'report-item-reason';
          reason.textContent = item.reason;
          body.appendChild(reason);
          var meta = [];
          if (item.elementName) meta.push(item.elementName);
          if (item.detail) meta.push(item.detail);
          if (meta.length) {
            var mic = document.createElement('i');
            mic.textContent = meta.join(' · ');
            body.appendChild(mic);
          }

          row.appendChild(pill);
          row.appendChild(body);
          row.addEventListener('click', function () { report.goTo(entry, item); });
          group.appendChild(row);
        });
        list.appendChild(group);
      });
    },

    /* 항목 클릭 → 그 슬라이드로 즉시 이동 (개체는 최상위일 때 함께 선택) */
    goTo: function (entry, item) {
      if (!entry) return;
      var slideId = entry.targetSlideId || entry.slideId;
      if (!slideId || !FD.model.slide(slideId)) {
        FD.toast('이 슬라이드는 지금 덱에 없습니다', true);
        return;
      }
      FD.model.setCurrentSlide(slideId);
      var loc = item && item.elementId ? FD.model.locate(item.elementId) : null;
      if (loc && loc.slide.id === slideId && !loc.parent) {
        FD.model.select([loc.el.id], slideId);
      } else {
        FD.model.select([], slideId);
      }
      FD.view.render();
      FD.view.fit();
      this.close();
      var where = '슬라이드 ' + ((entry.deckIndex != null ? entry.deckIndex : entry.index) + 1);
      FD.toast(where + ' · ' + (item && (item.elementName || item.reason) || '이동했습니다'));
    },

    init: function () {
      var barOpen = $('import-banner-open');
      if (barOpen) barOpen.addEventListener('click', function () { report.open(); });
      var barClose = $('import-banner-close');
      if (barClose) barClose.addEventListener('click', function () { report.hideBanner(); });
      var close = $('import-report-close');
      if (close) close.addEventListener('click', function () { report.close(); });
      var modal = $('import-report-modal');
      if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) report.close(); });
      var again = $('import-report-again');
      if (again) {
        again.addEventListener('click', function () {
          report.close();
          var input = document.getElementById('file-open-pptx');
          if (input) input.click();
        });
      }
    }
  };

  FD.report = report;
})(window.FD);
