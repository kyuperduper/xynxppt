/* XynxPPT 데스크톱 — 내장 브리지 (Electron 메인 프로세스에서 도는 로컬 HTTP 서버)
 *
 * Python 브리지(local/server.py)의 라우트를 그대로 JS로 옮겨, 앱 창이 여는 웹 페이지와
 * 같은 출처(http://127.0.0.1:<port>)에서 다음을 처리합니다.
 *
 *   GET  /health                       상태
 *   POST /open-pptx                    .pptx → 저장 폴더에 쓰고 OS 기본 앱(PowerPoint)으로 열기
 *   POST /edit-slide                   1장 .pptx → 임시 세션 파일 + PowerPoint 실행
 *   GET  /edit-slide/<id>/status       mtime·SHA-256 안정화 후 저장 감지
 *   GET  /edit-slide/<id>/file         수정본 바이트 (zip 무결성 확인)
 *   DELETE /edit-slide/<id>            임시 세션 정리
 *   POST /library/scan                 자료함 폴더 .pptx 색인
 *   GET  /library/search?q=&tag=&table=&chart=
 *   POST /library/slide                {file,index} → 원본 .pptx 바이트(base64) — 웹이 그 자리에서 슬라이드 JSON 으로 읽는다
 *   GET  /<정적 파일>                   web/ 을 그대로 서빙
 *
 * 보안: 127.0.0.1 에만 바인딩, Host 헤더 확인, /health·정적 파일을 뺀 모든 API 는
 *       실행마다 새로 만든 토큰(X-Xynx-Token)을 요구하고, 브라우저 출처가 있으면 이 서버 출처만 허용합니다.
 *       경로는 web/ · 자료함 폴더 밖으로 나갈 수 없습니다.
 *
 * Electron 에 의존하지 않습니다 — 테스트는 Node 만으로 이 파일을 띄웁니다.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const JSZip = require(require('./web-vendor').jszipPath());
const indexer = require('./library-index');
const { createWorkspace,MAX_PROJECT,MAX_ARCHIVE } = require('./native-workspace');

const VERSION = '2.8.0';
const SERVER_NAME = 'XynxPPT-Desktop';

const MAX_BODY = 8 * 1024 * 1024;
const MAX_OPEN_BODY = 64 * 1024 * 1024;
const EDIT_SESSION_MAX = 8;
const EDIT_SESSION_TTL = 24 * 60 * 60 * 1000;
const EDIT_SETTLE_MS = 220;
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.pptx': PPTX_MIME
};

/* ───────────────────────────── HTTP 유틸 ───────────────────────────── */

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendEmpty(res, status) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Length': 0 });
  res.end();
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    const tooLarge=()=>Object.assign(new Error('요청이 너무 큽니다'), { status: 413 });
    if (Number(req.headers['content-length'])>limit) {
      // Discard the body without accumulating it. Do not destroy the socket before the 413 reply.
      req.on('error',()=>{});
      req.resume(); reject(tooLarge()); return;
    }
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        chunks.length=0;
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)); });
    req.on('error', (err) => { if (!failed) { failed = true; reject(err); } });
  });
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  const fh = await fsp.open(file, 'r');
  try {
    const stream = fh.createReadStream();
    for await (const chunk of stream) hash.update(chunk);
  } finally {
    await fh.close().catch(() => {});
  }
  return hash.digest('hex');
}

async function fingerprint(file) {
  const st = await fsp.stat(file);
  const sha256 = await sha256File(file);
  return { size: st.size, mtime: st.mtimeMs / 1000, sha256 };
}

function b64decode(text) {
  const clean = String(text || '').replace(/^data:[^,]*,/, '');
  return Buffer.from(clean, 'base64');
}

function sha1(text) {
  return crypto.createHash('sha1').update(String(text), 'utf8').digest('hex');
}

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/+$/, '').toLowerCase();
}

/* ───────────────────────────── 기본 실행기 ───────────────────────────── */

/** OS 기본 앱으로 파일 열기 — Electron 에서는 shell.openPath 로 바꿔 넣습니다. */
function defaultLaunch(file) {
  const platform = process.platform;
  let cmd;
  let args;
  if (platform === 'darwin') { cmd = 'open'; args = [file]; }
  else if (platform === 'win32') { cmd = 'cmd'; args = ['/c', 'start', '', file]; }
  else { cmd = 'xdg-open'; args = [file]; }
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.on('error', (err) => resolve({ launched: false, reason: String(err && err.message || err) }));
      child.once('spawn', () => { child.unref(); resolve({ launched: true, method: cmd }); });
    } catch (err) {
      resolve({ launched: false, reason: String(err && err.message || err) });
    }
  });
}

/* ───────────────────────────── 브리지 ───────────────────────────── */

/**
 * @param {object} opts
 *   webRoot       web/ 디렉터리 (필수)
 *   workRoot      앱 작업 폴더 (기본 os.tmpdir())
 *   openDir       PowerPoint로 넘길 .pptx 저장 폴더 (기본 <workRoot>/opened)
 *   editDir       한 장 편집 세션 폴더 (기본 <workRoot>/edit-sessions)
 *   libraryDir    문자열 또는 문자열을 돌려주는 함수 (자료함 폴더)
 *   launch        (filePath) => Promise<{launched, method?, reason?}>
 *   noLaunch      true 면 저장만 (테스트·헤드리스)
 *   token         고정 토큰 (기본: 실행마다 새로 생성)
 *   host          바인딩 주소 (기본 127.0.0.1)
 */
async function createBridge(opts) {
  const options = opts || {};
  if (!options.webRoot) throw new Error('webRoot 가 필요합니다');

  const webRoot = path.resolve(options.webRoot);
  const workRoot = path.resolve(options.workRoot || os.tmpdir());
  const openDir = path.resolve(options.openDir || path.join(workRoot, 'opened'));
  const editDir = path.resolve(options.editDir || path.join(workRoot, 'edit-sessions'));
  const host = options.host || '127.0.0.1';
  if (host!=='127.0.0.1' && host!=='::1') throw new Error('Desktop bridge requires a loopback address');
  const workspace = await createWorkspace(workRoot);
  const launch = typeof options.launch === 'function' ? options.launch : defaultLaunch;
  const noLaunch = !!options.noLaunch;
  const token = String(options.token || crypto.randomBytes(18).toString('base64url'));
  const libraryDirOf = typeof options.libraryDir === 'function'
    ? options.libraryDir
    : () => String(options.libraryDir || '');

  await fsp.mkdir(openDir, { recursive: true });
  await fsp.mkdir(editDir, { recursive: true });

  /** @type {Map<string, object>} */
  const sessions = new Map();
  /** @type {Map<string, {mtimeMs:number, items: Array}>} */
  const libraryCache = new Map();
  let lastLibraryDir = '';
  let lastLibraryError = '';

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      sendJson(res, err && err.status ? err.status : 500,
        { ok: false, error: String(err && err.message || err) });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => { server.removeListener('error', reject); resolve(); });
  });
  const port = server.address().port;
  const origin = `http://${host.includes(':') ? '[' + host + ']' : host}:${port}`;

  /* ── 접근 제한 ───────────────────────────────────────────────── */

  const allowedHosts = new Set([`${host}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`,
    `[::1]:${port}`]);

  function hostOk(req) {
    const value = String(req.headers.host || '').toLowerCase();
    return allowedHosts.has(value);
  }

  function originOk(req) {
    const given = normalizeOrigin(req.headers.origin);
    if (!given) return true;                       // 비브라우저(토큰으로 검증) 또는 같은 출처 GET
    return given === normalizeOrigin(origin) || given === `http://localhost:${port}`;
  }

  function tokenOk(req) {
    const given = String(req.headers['x-xynx-token'] || '').trim();
    const auth = String(req.headers.authorization || '').trim();
    const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    const candidate = given || bearer;
    const actual=Buffer.from(candidate), expected=Buffer.from(token);
    return !!candidate && actual.length===expected.length && crypto.timingSafeEqual(actual,expected);
  }

  /* ── 라우팅 ─────────────────────────────────────────────────── */

  async function handle(req, res) {
    if (!hostOk(req)) return sendJson(res, 403, { ok: false, error: '허용되지 않은 호스트입니다' });

    const url = new URL(req.url || '/', origin);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: '잘못된 경로입니다' });
    }
    const method = req.method || 'GET';

    if (method === 'OPTIONS') {
      if (!originOk(req)) return sendJson(res, 403, { ok: false, error: '허용되지 않은 출처입니다' });
      res.writeHead(204, {
        'Access-Control-Allow-Origin': normalizeOrigin(req.headers.origin) || origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Xynx-Token, Authorization, X-Filename',
        'Access-Control-Max-Age': '600',
        'Content-Length': 0
      });
      return res.end();
    }

    /* 정적 파일 · 상태 — 토큰 없이 */
    if (pathname === '/health' || pathname === '/healthz') return health(req, res);
    if (!isApiPath(pathname)) {
      if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 404, { ok: false, error: 'not found' });
      return serveStatic(req, res, pathname);
    }

    if (!originOk(req)) return sendJson(res, 403, { ok: false, error: '허용되지 않은 출처입니다' });
    if (!tokenOk(req)) return sendJson(res, 401, { ok: false, error: '내장 브리지 토큰이 필요합니다 (X-Xynx-Token)' });

    if (pathname.startsWith('/workspace/')) return workspaceRoute(req,res,pathname,method);
    if (pathname === '/open-pptx') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST /open-pptx 를 쓰세요' });
      return openPptx(req, res);
    }
    if (pathname === '/edit-slide') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST /edit-slide 를 쓰세요' });
      return editStart(req, res);
    }
    const edit = /^\/edit-slide\/([A-Za-z0-9_-]{6,64})(?:\/(status|file|commit))?$/.exec(pathname);
    if (edit) {
      const sid = edit[1];
      const action = edit[2];
      if (method === 'GET' && (action==='status'||action==='file')) return editGet(req, res, sid, action);
      if (method === 'POST' && action==='commit') return editCommit(req,res,sid);
      if (method === 'DELETE' && !action) return editDelete(res, sid, url.searchParams.get('keep')==='1');
      return sendJson(res, 404, { ok: false, error: 'not found — GET /edit-slide/<id>/status · /file, DELETE /edit-slide/<id>' });
    }
    if (pathname === '/library/scan') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST /library/scan 을 쓰세요' });
      return libraryScan(res);
    }
    if (pathname === '/library/search' || pathname === '/library') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'GET /library/search 를 쓰세요' });
      return librarySearch(res, url);
    }
    if (pathname === '/library/slide') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST /library/slide 를 쓰세요' });
      return librarySlide(req, res);
    }
    return sendJson(res, 404, { ok: false, error: 'not found', path: pathname });
  }

  function isApiPath(pathname) {
    return pathname.startsWith('/workspace/') || pathname === '/open-pptx' || pathname === '/edit-slide' || pathname.startsWith('/edit-slide/') ||
      pathname === '/library/scan' || pathname === '/library/search' || pathname === '/library' ||
      pathname === '/library/slide';
  }

  async function jsonBody(req,limit=MAX_BODY) {
    try { return JSON.parse((await readBody(req,limit)).toString('utf8')); }
    catch(error) {
      if(error.status===413){
        if(limit===MAX_PROJECT)error.message='편집 작업공간은 128MiB까지 저장할 수 있습니다. 이전 저장본은 그대로입니다.';
        throw error;
      }
      throw Object.assign(new Error('잘못된 JSON 요청입니다'),{status:400});
    }
  }

  async function workspaceRoute(req,res,pathname,method){
    if(pathname==='/workspace/project'&&method==='PUT')return sendJson(res,200,await workspace.saveProject(await jsonBody(req,MAX_PROJECT)));
    const state=/^\/workspace\/state\/([0-9a-zA-Z_.-]+)$/.exec(pathname);
    if(state){
      if(method==='GET'){
        const value=await workspace.readState(state[1]);
        return sendJson(res,200,value===null?{status:'not_found',value:null}:{status:'ok',value});
      }
      if(state[1]==='doc'||state[1]==='doc.meta')return sendJson(res,405,{ok:false,error:'프로젝트 저장은 별도 경로를 사용합니다'});
      if(method==='PUT'){await workspace.setState(state[1],await jsonBody(req,MAX_PROJECT));return sendJson(res,200,{ok:true});}
      if(method==='DELETE'){await workspace.deleteState(state[1]);return sendJson(res,200,{ok:true});}
    }
    if(pathname==='/workspace/archive'&&method==='POST'){
      const name=String(req.headers['x-filename']||'document.pptx');
      if(!String(req.headers['content-type']||'').startsWith(PPTX_MIME))return sendJson(res,415,{ok:false,error:'PPTX 바이너리로 보내세요'});
      if(Number(req.headers['content-length'])>MAX_ARCHIVE)return sendJson(res,413,{ok:false,error:'PPTX 파일은 최대 128MiB까지 보관할 수 있습니다'});
      let safeName;try{safeName=decodeURIComponent(name);}catch(_){safeName='document.pptx';}
      return sendJson(res,200,await workspace.writeArchive(req,indexer.safePptxName(safeName),null));
    }
    const archive=/^\/workspace\/archive\/(native_[a-f0-9]{32})(?:\/(verify))?$/.exec(pathname);
    if(archive&&method==='GET'){
      const {bin,rec}=await workspace.readArchive(archive[1],{verify:!!archive[2]});
      if(archive[2])return sendJson(res,200,{ok:true,id:rec.id,sha256:rec.file.sha256,size:rec.file.size});
      res.writeHead(200,{'Content-Type':PPTX_MIME,'Content-Length':rec.file.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      const file=fs.createReadStream(bin);
      file.on('error',err=>res.destroy(err));res.on('close',()=>file.destroy());return file.pipe(res);
    }
    return sendJson(res,404,{ok:false,error:'저장소 요청을 찾을 수 없습니다'});
  }

  /* ── /health ────────────────────────────────────────────────── */

  function libraryInfo() {
    const dir = String(libraryDirOf() || '');
    return {
      dir: dir,
      enabled: !!dir && fs.existsSync(dir),
      indexed: [...libraryCache.values()].reduce((n, v) => n + v.items.length, 0),
      files: libraryCache.size,
      error: lastLibraryError
    };
  }

  function health(req, res) {
    sendJson(res, 200, {
      ok: true, server: SERVER_NAME, version: VERSION, desktop: true,
      transport: 'embedded-http', platform: process.platform,
      bridge: origin, token_required: true,
      open_endpoint: '/open-pptx', open_dir: openDir,
      edit_endpoint: '/edit-slide', edit_dir: editDir,
      edit_sessions: sessions.size, launch_disabled: noLaunch,
      library: libraryInfo()
    });
  }

  /* ── 정적 파일 ──────────────────────────────────────────────── */

  async function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    let target;
    try {
      target = indexer.resolveInside(webRoot, rel);
    } catch (e) {
      return sendJson(res, 403, { ok: false, error: '허용되지 않은 경로입니다' });
    }
    let st;
    try {
      st = await fsp.stat(target);
      if (st.isDirectory()) { target = path.join(target, 'index.html'); st = await fsp.stat(target); }
    } catch (e) {
      return sendJson(res, 404, { ok: false, error: 'not found', path: pathname });
    }
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target).on('error', () => res.destroy()).pipe(res);
  }

  /* ── /open-pptx ─────────────────────────────────────────────── */

  async function readPptxUpload(req) {
    let raw;
    try {
      raw = await readBody(req, MAX_OPEN_BODY);
    } catch (e) {
      const tooBig = e && e.status === 413;
      throw Object.assign(new Error(tooBig ? '파일이 너무 큽니다 (최대 64MB)' : String(e && e.message || e)),
        { status: tooBig ? 413 : 400 });
    }
    if (!raw || !raw.length) throw Object.assign(new Error('빈 요청입니다 — .pptx 본문이 필요합니다'), { status: 400 });

    const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    let name = 'xynxppt.pptx';
    let dryRun = noLaunch;
    let blob;
    if (ctype === 'application/json') {
      let payload;
      try {
        payload = JSON.parse(raw.toString('utf8'));
      } catch (e) {
        throw Object.assign(new Error('JSON 파싱 실패: ' + e.message), { status: 400 });
      }
      if (!payload || typeof payload !== 'object') throw Object.assign(new Error('JSON 객체가 필요합니다'), { status: 400 });
      name = payload.name || payload.filename || name;
      if (payload.dryRun === true) dryRun = true;
      const data = payload.data != null ? payload.data : payload.base64;
      if (!data) throw Object.assign(new Error('data(base64) 필드가 필요합니다'), { status: 400 });
      blob = b64decode(data);
    } else {
      blob = raw;
      name = req.headers['x-filename'] || req.headers['x-file-name'] || name;
      if (ctype === PPTX_MIME) { try { name = decodeURIComponent(name); } catch (_) {} }
    }
    if (!blob || !blob.length) throw Object.assign(new Error('빈 파일입니다'), { status: 400 });
    if (!indexer.isZipFile(blob)) throw Object.assign(new Error('.pptx(zip) 파일이 아닙니다'), { status: 400 });
    return { blob, name, dryRun };
  }

  async function writeAtomic(dir, filename, blob) {
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, filename);
    const tmp = target + '.part-' + process.pid + '-' + Date.now();
    await fsp.writeFile(tmp, blob);
    try {
      await fsp.rename(tmp, target);
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    return target;
  }

  async function launchFile(file, dryRun) {
    if (dryRun || noLaunch) return { launched: false, reason: 'dry_run' };
    try {
      const out = await launch(file);
      return out && typeof out === 'object' ? out : { launched: true };
    } catch (e) {
      return { launched: false, reason: String(e && e.message || e) };
    }
  }

  async function openPptx(req, res) {
    const { blob, name, dryRun } = await readPptxUpload(req);
    const filename = indexer.safePptxName(name);
    const existed = fs.existsSync(path.join(openDir, filename));
    let target;
    try {
      target = await writeAtomic(openDir, filename, blob);
    } catch (e) {
      throw Object.assign(new Error('파일을 저장할 수 없습니다: ' + e.message), { status: 500 });
    }
    const launched = await launchFile(target, dryRun);
    sendJson(res, 200, {
      ok: true, path: target, filename, bytes: blob.length, overwritten: existed,
      openDir, launch: launched, dryRun, platform: process.platform, desktop: true
    });
  }

  /* ── /edit-slide ────────────────────────────────────────────── */

  function closeSession(info) {
    if (!info) return;
    if (info.watcher) { try { info.watcher.close(); } catch (e) { /* 이미 닫힘 */ } info.watcher = null; }
  }

  async function pruneSessions(keepMax) {
    const now = Date.now();
    const entries = [...sessions.entries()].sort((a, b) => a[1].created - b[1].created);
    const drop = [];
    const keep = [];
    for (const [sid, info] of entries) {
      if (now - info.created > EDIT_SESSION_TTL) drop.push([sid, info]);
      else keep.push([sid, info]);
    }
    while (keep.length > Math.max(0, keepMax)) drop.push(keep.shift());
    for (const [sid, info] of drop) {
      sessions.delete(sid);
      closeSession(info);
      await fsp.rm(info.dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function editStart(req, res) {
    const native = String(req.headers['content-type']||'').includes('application/vnd.xynxppt.edit+json');
    const source = native ? await jsonBody(req) : null;
    if(native && (!source || typeof source.archiveId!=='string' || typeof source.slidePath!=='string'))return sendJson(res,422,{ok:false,error:'보존 편집할 원본과 슬라이드가 필요합니다'});
    const upload = native ? {blob:null,name:source.name,dryRun:noLaunch||source.dryRun===true} : await readPptxUpload(req);
    const {blob,name,dryRun}=upload;
    await pruneSessions(EDIT_SESSION_MAX - 1);
    const sid = crypto.randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9_-]/g, '');
    const filename = indexer.safePptxName(name, 'slide');
    const dir = path.join(editDir, sid);
    let target;
    try {
      if(native){
        await fsp.mkdir(dir,{recursive:true,mode:0o700});
        target=path.join(dir,filename);
        await workspace.oneVisible(source.archiveId,source.slidePath,target);
      }else target=await writeAtomic(dir,filename,blob);
    } catch (e) {
      await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{});
      throw Object.assign(new Error(e.message),{status:e.status||500});
    }
    let fp;
    try {
      fp = await fingerprint(target);
    } catch (e) {
      throw Object.assign(new Error('편집 파일을 읽을 수 없습니다: ' + e.message), { status: 500 });
    }
    const info = {
      id: sid, name: filename, path: target, dir, created: Date.now(),
      bytes: fp.size, size: fp.size, mtime: fp.mtime, sha256: fp.sha256,
      native: source ? {archiveId:source.archiveId,slidePath:source.slidePath} : null,
      touched: 0, watcher: null
    };
    /* PowerPoint 가 같은 폴더에 임시 파일을 만들고 교체 저장하므로 폴더를 지켜본다 */
    try {
      info.watcher = fs.watch(dir, { persistent: false }, () => { info.touched = Date.now(); });
      info.watcher.on('error', () => {});
    } catch (e) { /* 감시 실패해도 폴링은 동작 */ }
    sessions.set(sid, info);

    const launched = await launchFile(target, dryRun);
    sendJson(res, 200, {
      ok: true, sessionId: sid, path: target, filename, dir, bytes: fp.size, native:!!source,
      size: fp.size, mtime: fp.mtime, sha256: fp.sha256,
      baseline: { size: fp.size, mtime: fp.mtime, sha256: fp.sha256 },
      launch: launched, dryRun, platform: process.platform, desktop: true
    });
  }

  async function editGet(req, res, sid, action) {
    const info = sessions.get(sid);
    if (!info) return sendJson(res, 404, { ok: false, error: '편집 세션을 찾을 수 없습니다 — 다시 시작하세요' });
    let st;
    try {
      st = await fsp.stat(info.path);
    } catch (e) {
      return sendJson(res, 410, { ok: false, error: '편집 파일이 없습니다 — 다시 시작하세요' });
    }

    if (action === 'file') {
      let data;
      try {
        data = await fsp.readFile(info.path);
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: '편집 파일을 읽을 수 없습니다: ' + e.message });
      }
      if (!indexer.isZipFile(data)) {
        return sendJson(res, 409, { ok: false, error: '파일이 아직 저장 중입니다 — 잠시 뒤 다시 시도하세요' });
      }
      const name = info.name || 'slide.pptx';
      const ascii = name.replace(/[^0-9A-Za-z._-]/g, '_');
      res.writeHead(200, {
        'Content-Type': PPTX_MIME,
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Xynx-Session': sid,
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(data);
    }

    /* status — 쓰는 중인 파일을 '변경됨'으로 오인하지 않도록 두 번 stat */
    await new Promise((r) => setTimeout(r, EDIT_SETTLE_MS));
    let st2;
    try {
      st2 = await fsp.stat(info.path);
    } catch (e) {
      return sendJson(res, 410, { ok: false, error: '편집 파일을 읽을 수 없습니다: ' + e.message });
    }
    const recentTouch = !!(info.touched && Date.now() - info.touched < EDIT_SETTLE_MS + 80);
    const writing = st.mtimeMs !== st2.mtimeMs || st.size !== st2.size || recentTouch;
    let fp = null;
    if (!writing) {
      try { fp = await fingerprint(info.path); } catch (e) { /* 아래에서 writing 으로 처리 */ }
    }
    const changed = !!fp && ((fp.sha256 !== info.sha256) || (fp.size !== info.size));
    const payload = {
      ok: true, sessionId: sid, changed, writing,
      name: info.name, path: info.path,
      age: Math.round((Date.now() - info.created) / 100) / 10,
      baseline: { size: info.size, mtime: info.mtime, sha256: info.sha256 }
    };
    if (fp) {
      payload.size = fp.size;
      payload.mtime = fp.mtime;
      payload.sha256 = fp.sha256;
    } else {
      payload.size = st2.size;
      payload.mtime = st2.mtimeMs / 1000;
      payload.sha256 = null;
    }
    sendJson(res, 200, payload);
  }

  async function editCommit(req,res,sid) {
    const session=sessions.get(sid);
    if(!session||!session.native)return sendJson(res,404,{ok:false,error:'보존 편집 세션이 없습니다'});
    const input=await jsonBody(req);
    if(typeof input?.sha256!=='string' || !/^[0-9a-f]{64}$/.test(input.sha256)||input.sha256===session.sha256){
      return sendJson(res,409,{ok:false,error:'실제 변경된 PowerPoint 저장본이 필요합니다'});
    }
    if(session.committing)return sendJson(res,409,{ok:false,error:'같은 슬라이드를 적용하는 중입니다'});
    session.committing=true;
    try{
      const result=await workspace.commit(session.native.archiveId,session.native.slidePath,session.path,input.sha256);
      return sendJson(res,200,{ok:true,...result});
    }finally{session.committing=false;}
  }

  async function editDelete(res, sid, keep) {
    const info = sessions.get(sid) || null;
    sessions.delete(sid);
    closeSession(info);
    if(keep&&info?.native)return sendJson(res,200,{ok:true,kept:true});
    const dir = info ? info.dir : path.join(editDir, sid);
    const existed = !!info || fs.existsSync(dir);
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    sendJson(res, 200, { ok: true, sessionId: sid, removed: existed });
  }

  /* ── /library ───────────────────────────────────────────────── */

  function requireLibraryDir() {
    const dir = String(libraryDirOf() || '');
    if (!dir) throw Object.assign(new Error('자료함 폴더가 없습니다 — 앱 메뉴에서 자료함 폴더를 선택하세요'), { status: 409 });
    if (!fs.existsSync(dir)) throw Object.assign(new Error('자료함 폴더를 찾을 수 없습니다: ' + dir), { status: 409 });
    return dir;
  }

  async function scanLibrary(force) {
    const dir = requireLibraryDir();
    if (force || dir !== lastLibraryDir) libraryCache.clear();
    lastLibraryDir = dir;
    const files = await indexer.listPptxFiles(dir);
    const items = [];
    for (const entry of files) {
      let st;
      try { st = await fsp.stat(entry.path); } catch (e) { continue; }
      const cached = libraryCache.get(entry.rel);
      if (cached && Math.abs(cached.mtimeMs - st.mtimeMs) < 1) { items.push(...cached.items); continue; }
      try {
        const res = await indexer.indexPptxFile(entry.path, entry.rel);
        libraryCache.set(entry.rel, { mtimeMs: st.mtimeMs, items: res.items });
        items.push(...res.items);
        lastLibraryError = '';
      } catch (e) {
        libraryCache.delete(entry.rel);
        lastLibraryError = entry.rel + ': ' + String(e && e.message || e);
      }
    }
    /* 사라진 파일은 캐시에서 지운다 */
    const alive = new Set(files.map((f) => f.rel));
    for (const rel of [...libraryCache.keys()]) if (!alive.has(rel)) libraryCache.delete(rel);
    items.sort((a, b) => String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')));
    return { dir, items };
  }

  function groupEntries(items) {
    const by = new Map();
    for (const e of items) {
      if (!by.has(e.groupKey)) by.set(e.groupKey, { groupKey: e.groupKey, versions: [] });
      by.get(e.groupKey).versions.push(e);
    }
    const groups = [...by.values()];
    for (const g of groups) {
      g.versions.sort((a, b) => String(b.modifiedAt || '').localeCompare(String(a.modifiedAt || '')));
      g.primary = g.versions[0];
    }
    groups.sort((a, b) => String(b.primary.modifiedAt || '').localeCompare(String(a.primary.modifiedAt || '')));
    return groups;
  }

  async function libraryScan(res) {
    const { dir, items } = await scanLibrary(true);
    const groups = groupEntries(items);
    sendJson(res, 200, {
      ok: true, dir, count: items.length, groups: groups.length, items,
      files: libraryCache.size, desktop: true
    });
  }

  async function librarySearch(res, url) {
    const { dir, items } = await scanLibrary(false);
    const q = indexer.keyOf(url.searchParams.get('q') || '');
    const tag = String(url.searchParams.get('tag') || '');
    const flag = (name) => ['1', 'true', 'yes', 'on'].includes(String(url.searchParams.get(name) || '').toLowerCase());
    const wantTable = flag('table');
    const wantChart = flag('chart');
    const out = items.filter((e) => {
      if (tag && tag !== 'all' && (e.tag || 'draft') !== tag) return false;
      if (wantTable && !e.hasTable) return false;
      if (wantChart && !e.hasChart) return false;
      if (q && !String(e.searchKey || '').includes(q)) return false;
      return true;
    });
    sendJson(res, 200, { ok: true, dir, count: out.length, groups: groupEntries(out).length, items: out, desktop: true });
  }

  async function librarySlide(req, res) {
    const dir = requireLibraryDir();
    let payload;
    try {
      const raw = await readBody(req, MAX_BODY);
      payload = raw.length ? JSON.parse(raw.toString('utf8')) : {};
    } catch (e) {
      throw Object.assign(new Error(e.status === 413 ? '요청이 너무 큽니다' : 'JSON 파싱 실패: ' + e.message), { status: 400 });
    }
    if (!payload || typeof payload !== 'object') throw Object.assign(new Error('JSON 객체가 필요합니다'), { status: 400 });
    const rel = String(payload.file || payload.sourceFile || payload.path || '');
    let target;
    try {
      target = indexer.resolveInside(dir, rel, { ext: '.pptx' });
    } catch (e) {
      throw Object.assign(new Error(e.message), { status: 400 });
    }
    let buf;
    try {
      buf = await fsp.readFile(target);
    } catch (e) {
      throw Object.assign(new Error('파일을 찾을 수 없습니다'), { status: 404 });
    }
    const index = Number.isFinite(Number(payload.index)) ? Number(payload.index) : 0;
    const cached = libraryCache.get(rel.replace(/\\/g, '/'));
    let slideW = 1280;
    let slideH = 720;
    if (cached && cached.items.length) { slideW = cached.items[0].slideW; slideH = cached.items[0].slideH; }
    else {
      try {
        const zip = await JSZip.loadAsync(buf);
        const pres = await indexer.readPresentation(zip);
        slideW = pres.slideW;
        slideH = pres.slideH;
      } catch (e) { /* 기본값 유지 */ }
    }
    sendJson(res, 200, {
      ok: true, raw: true, desktop: true,
      file: rel, index, name: path.basename(target), bytes: buf.length,
      slideW, slideH, data: buf.toString('base64')
    });
  }

  /* ── 종료 ───────────────────────────────────────────────────── */

  async function close() {
    for (const info of sessions.values()) closeSession(info);
    sessions.clear();
    /* keep-alive 소켓 때문에 close 콜백이 늦어져 앱 종료가 멈추지 않게 연결을 끊고 1.5초 뒤 포기한다 */
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      try { server.close(finish); } catch (e) { finish(); }
      if (typeof server.closeAllConnections === 'function') {
        try { server.closeAllConnections(); } catch (e) { /* 이미 닫힘 */ }
      }
      const timer = setTimeout(finish, 1500);
      if (timer.unref) timer.unref();
    });
  }

  return {
    server, port, origin, host, token, version: VERSION,
    webRoot, workRoot, openDir, editDir,
    get libraryDir() { return String(libraryDirOf() || ''); },
    sessions, libraryCache, workspace,
    close
  };
}

module.exports = {
  VERSION,
  SERVER_NAME,
  createBridge,
  defaultLaunch,
  sendJson,
  readBody,
  sha256File,
  fingerprint,
  safePptxName: indexer.safePptxName,
  resolveInside: indexer.resolveInside,
  isZipFile: indexer.isZipFile
};
