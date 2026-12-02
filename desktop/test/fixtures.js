/* 테스트 픽스처 — 최소 OOXML .pptx 를 JSZip 으로 만든다 (python-pptx 불필요) */
'use strict';

const JSZip = require('../../web/vendor/jszip.min.js');

const NS = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
};

function slideXml(opts) {
  const o = opts || {};
  const title = o.title != null ? o.title : '제목';
  const body = o.body || '';
  const table = o.table ? tableXml(o.table) : '';
  const chart = o.chart ? '<p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId9"/></a:graphicData></a:graphic></p:graphicFrame>' : '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<p:sld xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:cSld name="${o.name || '슬라이드'}"><p:spTree>` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>' +
    `<p:txBody><a:bodyPr/><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>` +
    (body ? '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr>' +
      `<p:txBody><a:bodyPr/><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:txBody></p:sp>` : '') +
    table + chart +
    '</p:spTree></p:cSld></p:sld>';
}

function tableXml(rows) {
  return '<p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/>' +
    rows.map((r) => '<a:tr>' + r.map((c) =>
      `<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>${c}</a:t></a:r></a:p></a:txBody></a:tc>`).join('') + '</a:tr>').join('') +
    '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>';
}

function notesXml(text) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<p:notes xmlns:a="${NS.a}" xmlns:p="${NS.p}"><p:cSld><p:spTree>` +
    `<p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>` +
    '</p:spTree></p:cSld></p:notes>';
}

/**
 * @param {Array<{title?:string, body?:string, table?:string[][], chart?:boolean, notes?:string, name?:string}>} slides
 * @param {{cx?:number, cy?:number}} [size]
 * @returns {Promise<Buffer>}
 */
async function makePptx(slides, size) {
  const cx = (size && size.cx) || 12192000;
  const cy = (size && size.cy) || 6858000;
  const zip = new JSZip();
  const list = slides && slides.length ? slides : [{ title: '첫 장' }];
  const ids = list.map((s, i) => ({ n: i + 1, rid: 'rId' + (i + 2) }));

  zip.file('ppt/presentation.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<p:presentation xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}">` +
    '<p:sldIdLst>' + ids.map((s) => `<p:sldId id="${255 + s.n}" r:id="${s.rid}"/>`).join('') + '</p:sldIdLst>' +
    `<p:sldSz cx="${cx}" cy="${cy}"/></p:presentation>`);

  zip.file('ppt/_rels/presentation.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    ids.map((s) => `<Relationship Id="${s.rid}" Type="${NS.r}/slide" Target="slides/slide${s.n}.xml"/>`).join('') +
    '</Relationships>');

  for (const s of ids) {
    const spec = list[s.n - 1];
    zip.file(`ppt/slides/slide${s.n}.xml`, slideXml(spec));
    if (spec.notes) {
      zip.file(`ppt/notesSlides/notesSlide${s.n}.xml`, notesXml(spec.notes));
      zip.file(`ppt/slides/_rels/slide${s.n}.xml.rels`,
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${NS.r}/notesSlide" Target="../notesSlides/notesSlide${s.n}.xml"/>` +
        '</Relationships>');
    }
  }
  zip.file('[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="xml" ContentType="application/xml"/></Types>');
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { makePptx, slideXml, notesXml, NS };
