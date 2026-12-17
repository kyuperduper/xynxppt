/* 내장 브리지 HTTP 통합 테스트 (node --test) — Electron 없이 Node 만으로 띄웁니다. */
'use strict';

const assert = require('node:assert/strict');
const fsp = require('fs').promises;
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const test = require('node:test');

const { createBridge, VERSION } = require('../bridge-core');
const { makePptx } = require('./fixtures');

const TOKEN = 'test-token-0123456789abcd';

function request(base, method, pathname, opts) {
  const o = opts || {};
  const url = new URL(pathname, base);
  const body = o.body == null ? null : (Buffer.isBuffer(o.body) ? o.body : Buffer.from(o.body));
  const headers = Object.assign({}, o.headers || {});
  if (body) headers['Content-Length'] = body.length;
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        if (String(res.headers['content-type'] || '').includes('application/json')) {
          try { json = JSON.parse(raw.toString('utf8')); } catch (e) { json = null; }
        }
        resolve({ status: res.statusCode, headers: res.headers, body: raw, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function auth(extra) {
  return Object.assign({ 'X-Xynx-Token': TOKEN }, extra || {});
}

function b64(buf) {
  return Buffer.from(buf).toString('base64');
}

async function waitForStatus(base, sid, predicate, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 4000);
  let last = null;
  while (Date.now() < deadline) {
    const res = await request(base, 'GET', '/edit-slide/' + sid + '/status', { headers: auth() });
    assert.equal(res.status, 200, 'status route: ' + JSON.stringify(res.json));
    last = res.json;
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 120));
  }
  return last;
}

test('내장 브리지 — 상태 · 정적 파일 · 경로 탈출 · 토큰 · 출처', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'xynx-bridge-'));
  const webRoot = path.resolve(__dirname, '..', '..', 'web');
  const bridge = await createBridge({
    webRoot, workRoot: tmp,
    openDir: path.join(tmp, 'opened'),
    editDir: path.join(tmp, 'edit'),
    libraryDir: path.join(tmp, 'library'),
    token: TOKEN,
    launch: async () => ({ launched: true, method: 'stub' })
  });
  t.after(async () => {
    await bridge.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  const base = bridge.origin;

  await t.test('/health 은 토큰 없이 열리고 데스크톱 정보를 준다', async () => {
    const res = await request(base, 'GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.desktop, true);
    assert.equal(res.json.version, VERSION);
    assert.equal(res.json.bridge, base);
    assert.ok(res.json.open_dir.includes('opened'));
    assert.equal(res.json.token_required, true);
  });

  await t.test('웹 앱을 같은 출처에서 서빙한다', async () => {
    const res = await request(base, 'GET', '/index.html');
    assert.equal(res.status, 200);
    assert.match(String(res.headers['content-type']), /text\/html/);
    assert.match(res.body.toString('utf8'), /XynxPPT/);
    const vendor = await request(base, 'GET', '/vendor/jszip.min.js');
    assert.equal(vendor.status, 200);
    assert.ok(vendor.body.length > 1000);
  });

  await t.test('인코딩된 경로 탈출은 403', async () => {
    const res = await request(base, 'GET', '/%2e%2e%2fpackage.json');
    assert.equal(res.status, 403);
    const res2 = await request(base, 'GET', '/..%2f..%2fetc%2fpasswd');
    assert.equal(res2.status, 403);
  });

  await t.test('Host 헤더가 다르면 403 (DNS 리바인딩 방지)', async () => {
    const res = await request(base, 'GET', '/health', { headers: { Host: 'evil.example' } });
    assert.equal(res.status, 403);
  });

  await t.test('쓰기 라우트는 토큰이 없으면 401', async () => {
    const pkg = await makePptx([{ title: 'x' }]);
    const res = await request(base, 'POST', '/open-pptx', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x.pptx', data: b64(pkg) })
    });
    assert.equal(res.status, 401);
  });

  await t.test('다른 출처(브라우저)의 요청은 403', async () => {
    const pkg = await makePptx([{ title: 'x' }]);
    const res = await request(base, 'POST', '/open-pptx', {
      headers: auth({ 'Content-Type': 'application/json', Origin: 'https://evil.example' }),
      body: JSON.stringify({ name: 'x.pptx', data: b64(pkg) })
    });
    assert.equal(res.status, 403);
  });

  await t.test('자기 출처(앱 페이지)의 요청은 통과', async () => {
    const pkg = await makePptx([{ title: 'x' }]);
    const res = await request(base, 'POST', '/open-pptx', {
      headers: auth({ 'Content-Type': 'application/json', Origin: base }),
      body: JSON.stringify({ name: 'origin-ok.pptx', data: b64(pkg) })
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
  });
});

test('내장 브리지 — PowerPoint 바로 열기 · 한 장 왕복 세션', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'xynx-bridge-'));
  const launched = [];
  const bridge = await createBridge({
    webRoot: path.resolve(__dirname, '..', '..', 'web'),
    workRoot: tmp,
    openDir: path.join(tmp, 'opened'),
    editDir: path.join(tmp, 'edit'),
    libraryDir: path.join(tmp, 'library'),
    token: TOKEN,
    launch: async (file) => { launched.push(file); return { launched: true, method: 'stub' }; }
  });
  t.after(async () => {
    await bridge.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  });
  const base = bridge.origin;
  const pkg = await makePptx([{ title: '왕복', body: '본문' }]);

  await t.test('/open-pptx — 안전한 이름으로 저장하고 기본 앱으로 연다', async () => {
    const res = await request(base, 'POST', '/open-pptx', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: '../../탈출 시도.pptx', data: b64(pkg) })
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.filename, '탈출 시도.pptx');
    assert.equal(path.dirname(res.json.path), bridge.openDir);
    assert.ok(fs.existsSync(res.json.path));
    assert.deepEqual(await fsp.readFile(res.json.path), pkg);
    assert.equal(res.json.bytes, pkg.length);
    assert.equal(res.json.launch.launched, true);
    assert.deepEqual(launched, [res.json.path]);
  });

  await t.test('/open-pptx — zip 이 아니면 400', async () => {
    const res = await request(base, 'POST', '/open-pptx', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: 'x.pptx', data: Buffer.from('nope').toString('base64') })
    });
    assert.equal(res.status, 400);
  });

  await t.test('/edit-slide — 세션 생성 · 저장 감지 · 수정본 · 정리', async () => {
    const start = await request(base, 'POST', '/edit-slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: '덱-slide-1.pptx', data: b64(pkg) })
    });
    assert.equal(start.status, 200, JSON.stringify(start.json));
    const sid = start.json.sessionId;
    assert.ok(sid);
    assert.ok(fs.existsSync(start.json.path));
    assert.equal(start.json.baseline.sha256.length, 64);
    assert.equal(start.json.launch.launched, true);

    // macOS may deliver the initial atomic write's folder event after watch()
    // attaches. Wait for settling, as the editor does, instead of assuming one poll.
    const before = await waitForStatus(base, sid, (status) => status.writing === false);
    assert.equal(before.changed, false);
    assert.equal(before.writing, false);

    const file = await request(base, 'GET', '/edit-slide/' + sid + '/file', { headers: auth() });
    assert.equal(file.status, 200);
    assert.match(String(file.headers['content-type']), /presentationml/);
    assert.deepEqual(file.body, pkg);

    /* PowerPoint 가 저장한 것처럼 파일을 바꾼다 */
    const edited = await makePptx([{ title: '왕복', body: 'PowerPoint에서 고침' }]);
    await fsp.writeFile(start.json.path, edited);

    const after = await waitForStatus(base, sid, (s) => s.changed === true);
    assert.equal(after.changed, true);
    const editedFile = await request(base, 'GET', '/edit-slide/' + sid + '/file', { headers: auth() });
    assert.equal(editedFile.status, 200);
    assert.deepEqual(editedFile.body, edited);

    const del = await request(base, 'DELETE', '/edit-slide/' + sid, { headers: auth() });
    assert.equal(del.status, 200);
    assert.equal(del.json.removed, true);
    assert.ok(!fs.existsSync(start.json.dir));

    const gone = await request(base, 'GET', '/edit-slide/' + sid + '/status', { headers: auth() });
    assert.equal(gone.status, 404);
  });

  await t.test('저장 중(깨진 zip) 파일은 409로 거절하고 다음 폴링에서 다시 시도', async () => {
    const start = await request(base, 'POST', '/edit-slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name: 'saving.pptx', data: b64(pkg) })
    });
    const sid = start.json.sessionId;
    await fsp.writeFile(start.json.path, Buffer.from('PK\x03\x04half-written'));
    const res = await request(base, 'GET', '/edit-slide/' + sid + '/file', { headers: auth() });
    assert.equal(res.status, 409);
    await request(base, 'DELETE', '/edit-slide/' + sid, { headers: auth() });
  });

  await t.test('편집 세션은 최대 8개까지만 남는다', async () => {
    const ids = [];
    for (let i = 0; i < 10; i++) {
      const res = await request(base, 'POST', '/edit-slide', {
        headers: auth({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ name: 'many-' + i + '.pptx', data: b64(pkg), dryRun: true })
      });
      assert.equal(res.status, 200);
      ids.push(res.json.sessionId);
    }
    assert.ok(bridge.sessions.size <= 8, 'sessions=' + bridge.sessions.size);
    assert.ok(!bridge.sessions.has(ids[0]));
    assert.ok(bridge.sessions.has(ids[ids.length - 1]));
    const dirs = await fsp.readdir(bridge.editDir);
    assert.ok(dirs.length <= 8);
    for (const sid of [...bridge.sessions.keys()]) {
      await request(base, 'DELETE', '/edit-slide/' + sid, { headers: auth() });
    }
  });
});

test('내장 브리지 — 자료함 스캔 · 검색 · 슬라이드 바이트 · 경로 탈출', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'xynx-bridge-'));
  const libraryDir = path.join(tmp, 'library');
  await fsp.mkdir(path.join(libraryDir, 'sub'), { recursive: true });
  const deckA = await makePptx([
    { title: '분기 실적', body: '매출 요약', table: [['항목', '값'], ['매출', '120']], notes: '노트' },
    { title: '차트 장', chart: true }
  ]);
  const deckB = await makePptx([{ title: '다른 덱', body: '인사말' }]);
  await fsp.writeFile(path.join(libraryDir, 'report.pptx'), deckA);
  await fsp.writeFile(path.join(libraryDir, 'sub', 'hello.pptx'), deckB);
  await fsp.writeFile(path.join(libraryDir, '메모.txt'), 'not a deck');

  const bridge = await createBridge({
    webRoot: path.resolve(__dirname, '..', '..', 'web'),
    workRoot: tmp,
    openDir: path.join(tmp, 'opened'),
    editDir: path.join(tmp, 'edit'),
    libraryDir,
    token: TOKEN,
    launch: async () => ({ launched: true })
  });
  t.after(async () => {
    await bridge.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  });
  const base = bridge.origin;

  await t.test('POST /library/scan — 폴더 전체를 .pptx 만 색인', async () => {
    const res = await request(base, 'POST', '/library/scan', {
      headers: auth({ 'Content-Type': 'application/json' }), body: '{}'
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.dir, libraryDir);
    assert.equal(res.json.count, 3);
    assert.equal(res.json.files, 2);
    const table = res.json.items.find((i) => i.title === '분기 실적');
    assert.ok(table);
    assert.equal(table.hasTable, true);
    assert.equal(table.sourceFile, 'report.pptx');
    assert.equal(table.slideIndex, 0);
    const nested = res.json.items.find((i) => i.title === '다른 덱');
    assert.equal(nested.sourceFile, 'sub/hello.pptx');
  });

  await t.test('GET /library/search — q · table · chart 필터', async () => {
    const q = await request(base, 'GET', '/library/search?q=' + encodeURIComponent('매출'), { headers: auth() });
    assert.equal(q.status, 200);
    assert.equal(q.json.count, 1);
    assert.equal(q.json.items[0].title, '분기 실적');

    const table = await request(base, 'GET', '/library/search?table=1', { headers: auth() });
    assert.equal(table.json.count, 1);

    const chart = await request(base, 'GET', '/library/search?chart=1', { headers: auth() });
    assert.equal(chart.json.count, 1);
    assert.equal(chart.json.items[0].title, '차트 장');
  });

  await t.test('POST /library/slide — 원본 .pptx 바이트를 그대로 준다', async () => {
    const res = await request(base, 'POST', '/library/slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ file: 'report.pptx', index: 1 })
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.raw, true);
    assert.equal(res.json.index, 1);
    assert.equal(res.json.slideW, 1280);
    assert.deepEqual(Buffer.from(res.json.data, 'base64'), deckA);
  });

  await t.test('POST /library/slide — 폴더 밖 경로·다른 확장자는 400', async () => {
    const outside = await request(base, 'POST', '/library/slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ file: '../outside.pptx', index: 0 })
    });
    assert.equal(outside.status, 400);
    const txt = await request(base, 'POST', '/library/slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ file: '메모.txt', index: 0 })
    });
    assert.equal(txt.status, 400);
    const missing = await request(base, 'POST', '/library/slide', {
      headers: auth({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ file: 'nope.pptx', index: 0 })
    });
    assert.equal(missing.status, 404);
  });
});

test('내장 브리지 — 자료함 폴더가 없으면 409 로 안내', async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'xynx-bridge-'));
  const bridge = await createBridge({
    webRoot: path.resolve(__dirname, '..', '..', 'web'),
    workRoot: tmp, libraryDir: '', token: TOKEN,
    launch: async () => ({ launched: true })
  });
  t.after(async () => {
    await bridge.close();
    await fsp.rm(tmp, { recursive: true, force: true });
  });
  const scan = await request(bridge.origin, 'POST', '/library/scan', { headers: auth(), body: '{}' });
  assert.equal(scan.status, 409);
  assert.match(scan.json.error, /자료함 폴더/);
  const health = await request(bridge.origin, 'GET', '/health');
  assert.equal(health.json.library.enabled, false);
});
