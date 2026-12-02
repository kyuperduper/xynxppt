/* XynxPPT 데스크톱 — 로컬 폴더 .pptx 자료함 색인 (순수 Node, Electron 비의존)
 *
 * local/library.py(Python 브리지)의 색인 계약을 JS로 옮긴 것입니다.
 *   · presentation.xml + rels 로 슬라이드 순서·크기를 읽고
 *   · 슬라이드 XML 에서 제목·본문 텍스트·표/차트 유무·노트를 뽑아
 *     웹 자료함이 그대로 쓰는 항목(id·sourceFile·slideIndex·title·searchKey·hasTable·hasChart·groupKey …)을 만듭니다.
 * 원본 슬라이드 본문은 색인에 담지 않습니다(가볍게). 삽입할 때 브리지가 파일 바이트를 그대로 건네고
 * 웹의 importer 가 그 자리에서 슬라이드 JSON 으로 읽습니다 — Python 브리지와 결과가 같습니다.
 */
'use strict';

const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const JSZip = require(require('./web-vendor').jszipPath());

const EMU_PER_PX = 9525;
const MAX_SLIDES_PER_FILE = 400;
const MAX_INDEX_BYTES = 64 * 1024 * 1024;      // 64MB 넘는 파일은 색인하지 않음(메모리 보호)

/* ───────────────────────────── 텍스트 유틸 ───────────────────────────── */

function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => safeCodePoint(parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec) => safeCodePoint(parseInt(dec, 10), m))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code, fallback) {
  try { return String.fromCodePoint(code); } catch (e) { return fallback; }
}

function attr(tagAttrs, name) {
  if (!tagAttrs) return '';
  const re = new RegExp('(?:^|\\s)(?:[\\w.-]+:)?' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')');
  const m = re.exec(tagAttrs);
  if (!m) return '';
  return decodeEntities(m[2] != null ? m[2] : m[3]);
}

function textRuns(xml) {
  const out = [];
  const re = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
  let m;
  while ((m = re.exec(xml)) !== null) out.push(decodeEntities(m[1]));
  return out;
}

/* 한글 공백 무시 매칭용 — 소문자 + 공백 제거 (library.py 의 _key 와 같음) */
function keyOf(value) {
  return String(value || '').replace(/\s+/g, '').toLowerCase();
}

function groupKeyFor(title, slideName, searchText) {
  const base = keyOf(title).slice(0, 80) || keyOf(slideName).slice(0, 80) || keyOf(searchText).slice(0, 80);
  return 'g' + crypto.createHash('sha1').update(base, 'utf8').digest('hex').slice(0, 10);
}

/* ───────────────────────────── 경로 안전 ───────────────────────────── */

/** 경로를 벗겨낸 안전한 .pptx 파일명 (디렉터리 탈출·제어문자·금지 문자 제거) */
function safePptxName(raw, fallback) {
  const fb = fallback || 'xynxppt';
  let name = String(raw == null ? '' : raw).replace(/\\/g, '/').split('/').pop();
  name = name.replace(/[\r\n\t\x00]/g, ' ').trim();
  const dot = name.lastIndexOf('.');
  let stem = dot >= 0 ? name.slice(0, dot) : '';
  const ext = dot >= 0 ? name.slice(dot) : '';
  if (ext.toLowerCase() !== '.pptx') stem = ext ? stem : name;
  stem = stem.replace(/[^0-9A-Za-z가-힣._ ()\-]/g, '_').replace(/^[ .]+|[ .]+$/g, '');
  stem = stem.slice(0, 80).replace(/^[ .]+|[ .]+$/g, '');
  return (stem || fb) + '.pptx';
}

/** root 밖으로 나가는 상대 경로를 막고, 존재하는 .pptx 만 돌려준다 */
function resolveInside(root, rel, opts) {
  const options = opts || {};
  const base = path.resolve(String(root || ''));
  if (!root) throw new Error('자료함 폴더가 설정되지 않았습니다');
  const clean = String(rel == null ? '' : rel).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) throw new Error('파일 이름이 필요합니다');
  const target = path.resolve(base, clean);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('허용되지 않은 경로입니다');
  }
  if (options.ext) {
    const ext = path.extname(target).toLowerCase();
    const allowed = Array.isArray(options.ext) ? options.ext : [options.ext];
    if (!allowed.includes(ext)) throw new Error('허용되지 않은 파일 형식입니다');
  }
  return target;
}

function isZipFile(buf) {
  if (!buf || buf.length < 22) return false;
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return false;
  const eocd = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  return buf.lastIndexOf(eocd) >= 0;
}

/* ───────────────────────────── OOXML 읽기 ───────────────────────────── */

async function zipText(zip, name) {
  const entry = zip.file(name);
  if (!entry) return '';
  return entry.async('string');
}

function posixJoin(base, target) {
  const t = String(target || '').replace(/\\/g, '/');
  const joined = t.startsWith('/') ? t.slice(1) : path.posix.join(base, t);
  return path.posix.normalize(joined);
}

/** presentation.xml + rels → 슬라이드 파트 경로(순서대로) · 슬라이드 크기 */
async function readPresentation(zip) {
  const pres = await zipText(zip, 'ppt/presentation.xml');
  const sz = /<p:sldSz\b([^>]*?)\/?>/.exec(pres);
  let cx = sz ? parseInt(attr(sz[1], 'cx'), 10) : 0;
  let cy = sz ? parseInt(attr(sz[1], 'cy'), 10) : 0;
  const slideW = cx > 0 ? Math.round(cx / EMU_PER_PX) : 1280;
  const slideH = cy > 0 ? Math.round(cy / EMU_PER_PX) : 720;

  const relsXml = await zipText(zip, 'ppt/_rels/presentation.xml.rels');
  const rels = {};
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  let m;
  while ((m = relRe.exec(relsXml)) !== null) {
    const id = attr(m[1], 'Id');
    const target = attr(m[1], 'Target');
    if (id && target) rels[id] = target;
  }

  const slides = [];
  const idRe = /<p:sldId\b([^>]*?)\/?>/g;
  while ((m = idRe.exec(pres)) !== null) {
    /* r:id (관계 id) — 접두사가 붙은 id 만 고른다 (p:sldId 의 숫자 id="256" 과 구분) */
    const rIdMatch = /(?:^|\s)(?:[rR]|relationships):id\s*=\s*"([^"]*)"/.exec(m[1]);
    const id = rIdMatch ? rIdMatch[1] : '';
    const target = rels[id];
    if (target) slides.push(posixJoin('ppt', target));
  }

  if (!slides.length) {
    /* rels 가 없거나 낯선 형식 — 파일 이름 순서로 대신한다 */
    Object.keys(zip.files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
      .forEach((n) => slides.push(n));
  }
  return { slides, slideW, slideH, hasPresentation: !!pres };
}

function slideInfo(xml) {
  const info = { title: '', searchText: '', hasTable: false, hasChart: false, name: '' };

  const cSld = /<p:cSld\b([^>]*?)>/.exec(xml);
  if (cSld) info.name = attr(cSld[1], 'name');

  info.hasTable = /<a:tbl\b/.test(xml);
  info.hasChart = /<c:chart\b/.test(xml);

  /* 제목 — 제목/가운데 제목 플레이스홀더의 텍스트를 먼저 쓴다 */
  const spRe = /<p:sp\b[\s\S]*?<\/p:sp>/g;
  let m;
  while ((m = spRe.exec(xml)) !== null) {
    const sp = m[0];
    const ph = /<p:ph\b([^>]*?)\/?>/.exec(sp);
    if (!ph) continue;
    const type = attr(ph[1], 'type') || 'body';
    if (type !== 'title' && type !== 'ctrTitle') continue;
    const runs = textRuns(sp).filter((t) => String(t).trim());
    if (runs.length) { info.title = String(runs[0]).split('\n')[0].trim().slice(0, 60); break; }
  }
  if (!info.title) {
    const first = textRuns(xml).filter((t) => String(t).trim())[0];
    if (first) info.title = String(first).split('\n')[0].trim().slice(0, 60);
  }

  /* 검색 본문 — 표 셀·차트 제목까지 포함한 모든 텍스트 */
  const parts = textRuns(xml).filter((t) => String(t).trim());
  info.searchText = parts.join('\n');
  return info;
}

async function readSlideNotes(zip, slidePath) {
  const relPath = path.posix.join(path.posix.dirname(slidePath), '_rels', path.posix.basename(slidePath) + '.rels');
  const rels = await zipText(zip, relPath);
  if (!rels) return '';
  const re = /<Relationship\b([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(rels)) !== null) {
    const target = attr(m[1], 'Target');
    if (!target || !/notesSlide\d+\.xml$/i.test(target)) continue;
    const notesPath = posixJoin(path.posix.dirname(slidePath), target);
    const xml = await zipText(zip, notesPath);
    if (!xml) continue;
    return textRuns(xml).filter((t) => String(t).trim()).join('\n');
  }
  return '';
}

function isoFromMtime(mtime) {
  const d = new Date(mtime);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

/* ───────────────────────────── 색인 ───────────────────────────── */

/**
 * .pptx 한 파일을 슬라이드 단위 색인 항목으로 만든다.
 * @returns {Promise<{items: Array, slideCount: number, slideW: number, slideH: number, title: string}>}
 */
async function indexPptxFile(filePath, rel) {
  const st = await fsp.stat(filePath);
  if (st.size > MAX_INDEX_BYTES) throw new Error('파일이 너무 큽니다 (최대 64MB)');
  const buf = await fsp.readFile(filePath);
  const zip = await JSZip.loadAsync(buf);
  if (!zip.file('ppt/presentation.xml')) throw new Error('.pptx 파일이 아닙니다');

  const pres = await readPresentation(zip);
  const fileName = path.basename(filePath);
  const stem = fileName.replace(/\.pptx$/i, '');
  const docId = crypto.createHash('sha1').update(String(rel), 'utf8').digest('hex').slice(0, 8);
  const modifiedAt = isoFromMtime(st.mtimeMs || st.mtime.getTime());

  const items = [];
  const slides = pres.slides.slice(0, MAX_SLIDES_PER_FILE);
  for (let i = 0; i < slides.length; i++) {
    const xml = await zipText(zip, slides[i]);
    if (!xml) continue;
    const info = slideInfo(xml);
    const notes = await readSlideNotes(zip, slides[i]);
    const searchText = [info.searchText, notes].filter(Boolean).join('\n');
    const title = info.title || info.name || ('슬라이드 ' + (i + 1));
    items.push({
      id: 'libb_' + docId + '_' + i,
      sourceFile: String(rel).replace(/\\/g, '/'),
      fileName: fileName,
      slideIndex: i,
      title: title,
      searchText: searchText,
      searchKey: keyOf(searchText + '\n' + title),
      hasTable: info.hasTable,
      hasChart: info.hasChart,
      modifiedAt: modifiedAt,
      mtime: st.mtimeMs / 1000,
      tag: 'draft',
      groupKey: groupKeyFor(info.title, info.name, searchText),
      deckTitle: stem,
      slideW: pres.slideW,
      slideH: pres.slideH,
      slideCount: slides.length,
      bridge: true
    });
  }
  return { items, slideCount: slides.length, slideW: pres.slideW, slideH: pres.slideH, title: stem };
}

/** 폴더 아래 .pptx 를 훑는다 (숨김 폴더·opened·~$ 임시 파일 제외, 이름순) */
async function listPptxFiles(root) {
  const out = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'opened') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { await walk(full); continue; }
      if (!ent.isFile()) continue;
      if (!/\.pptx$/i.test(ent.name) || ent.name.startsWith('~$')) continue;
      out.push({ rel: path.relative(root, full).replace(/\\/g, '/'), path: full });
    }
  }
  await walk(root);
  return out;
}

module.exports = {
  EMU_PER_PX,
  MAX_SLIDES_PER_FILE,
  decodeEntities,
  textRuns,
  keyOf,
  groupKeyFor,
  safePptxName,
  resolveInside,
  isZipFile,
  readPresentation,
  indexPptxFile,
  listPptxFiles
};
