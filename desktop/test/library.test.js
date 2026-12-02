/* 자료함 OOXML 색인 · 경로 안전 단위 테스트 (node --test) */
'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const test = require('node:test');

const indexer = require('../library-index');
const { makePptx } = require('./fixtures');

async function tempDir(prefix) {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix || 'xynx-lib-'));
}

test('safePptxName — 디렉터리 탈출·제어문자·금지 문자를 걷어낸다', () => {
  assert.equal(indexer.safePptxName('../../evil.pptx'), 'evil.pptx');
  assert.equal(indexer.safePptxName('a/b/c.pptx'), 'c.pptx');
  assert.equal(indexer.safePptxName('..'), 'xynxppt.pptx');
  assert.equal(indexer.safePptxName(''), 'xynxppt.pptx');
  assert.equal(indexer.safePptxName('보고서 최종 (v2).pptx'), '보고서 최종 (v2).pptx');
  assert.equal(indexer.safePptxName('a<b>c?.pptx'), 'a_b_c_.pptx');
  assert.equal(indexer.safePptxName('x'.repeat(200) + '.pptx').length, 85);
  assert.equal(indexer.safePptxName('deck.PPTX'), 'deck.pptx');
  assert.equal(indexer.safePptxName('C:\\Users\\me\\발표.pptx'), '발표.pptx');
});

test('resolveInside — 폴더 밖 경로·다른 확장자를 막는다', () => {
  const root = path.join(os.tmpdir(), 'xynx-lib-root');
  assert.equal(indexer.resolveInside(root, 'a/b.pptx'), path.join(root, 'a', 'b.pptx'));
  assert.equal(indexer.resolveInside(root, '/abs/c.pptx'), path.join(root, 'abs', 'c.pptx'));
  for (const bad of ['../etc/passwd', 'a/../../b.pptx', '..\\..\\b.pptx']) {
    assert.throws(() => indexer.resolveInside(root, bad), /허용되지 않은 경로/);
  }
  assert.throws(() => indexer.resolveInside(root, 'a.txt', { ext: '.pptx' }), /허용되지 않은 파일 형식/);
  assert.throws(() => indexer.resolveInside('', 'a.pptx'), /자료함 폴더/);
});

test('isZipFile — .pptx(zip) 시그니처 확인', async () => {
  const buf = await makePptx([{ title: 'x' }]);
  assert.equal(indexer.isZipFile(buf), true);
  assert.equal(indexer.isZipFile(Buffer.from('not a zip at all')), false);
  assert.equal(indexer.isZipFile(Buffer.alloc(0)), false);
});

test('indexPptxFile — 제목·본문·표/차트·노트·슬라이드 순서·크기', async () => {
  const dir = await tempDir();
  const buf = await makePptx([
    { title: '분기 실적', body: '매출이 늘었습니다', table: [['항목', '값'], ['매출', '120']], notes: '발표자 노트입니다' },
    { title: '두 번째 장', chart: true, name: '차트 장' }
  ], { cx: 12192000, cy: 6858000 });
  const file = path.join(dir, '보고서.pptx');
  await fsp.writeFile(file, buf);

  const res = await indexer.indexPptxFile(file, '보고서.pptx');
  assert.equal(res.slideCount, 2);
  assert.equal(res.slideW, 1280);
  assert.equal(res.slideH, 720);
  assert.equal(res.items.length, 2);

  const [first, second] = res.items;
  assert.equal(first.slideIndex, 0);
  assert.equal(first.title, '분기 실적');
  assert.equal(first.hasTable, true);
  assert.equal(first.hasChart, false);
  assert.match(first.searchText, /매출이 늘었습니다/);
  assert.match(first.searchText, /발표자 노트입니다/);
  assert.equal(first.sourceFile, '보고서.pptx');
  assert.equal(first.fileName, '보고서.pptx');
  assert.equal(first.deckTitle, '보고서');
  assert.equal(first.bridge, true);
  assert.ok(/^g[0-9a-f]{10}$/.test(first.groupKey));
  assert.ok(/^libb_[0-9a-f]{8}_0$/.test(first.id));
  assert.ok(!Number.isNaN(Date.parse(first.modifiedAt)));

  assert.equal(second.slideIndex, 1);
  assert.equal(second.title, '두 번째 장');
  assert.equal(second.hasChart, true);
  assert.equal(second.hasTable, false);
  assert.equal(second.slideCount, 2);
});

test('indexPptxFile — 4:3 크기도 EMU에서 px로 환산', async () => {
  const dir = await tempDir();
  const file = path.join(dir, '4x3.pptx');
  await fsp.writeFile(file, await makePptx([{ title: '4:3' }], { cx: 9144000, cy: 6858000 }));
  const res = await indexer.indexPptxFile(file, '4x3.pptx');
  assert.equal(res.slideW, 960);
  assert.equal(res.slideH, 720);
});

test('indexPptxFile — .pptx 가 아니면 거부', async () => {
  const dir = await tempDir();
  const file = path.join(dir, 'broken.pptx');
  await fsp.writeFile(file, Buffer.from('not a zip'));
  await assert.rejects(() => indexer.indexPptxFile(file, 'broken.pptx'));
});

test('listPptxFiles — 하위 폴더 포함, 숨김·opened·~$ 제외', async () => {
  const dir = await tempDir();
  await fsp.mkdir(path.join(dir, 'sub'), { recursive: true });
  await fsp.mkdir(path.join(dir, '.hidden'), { recursive: true });
  await fsp.mkdir(path.join(dir, 'opened'), { recursive: true });
  const buf = await makePptx([{ title: 'x' }]);
  await fsp.writeFile(path.join(dir, 'a.pptx'), buf);
  await fsp.writeFile(path.join(dir, 'sub', 'b.pptx'), buf);
  await fsp.writeFile(path.join(dir, '.hidden', 'c.pptx'), buf);
  await fsp.writeFile(path.join(dir, 'opened', 'd.pptx'), buf);
  await fsp.writeFile(path.join(dir, '~$lock.pptx'), buf);
  await fsp.writeFile(path.join(dir, 'note.txt'), 'x');

  const files = await indexer.listPptxFiles(dir);
  assert.deepEqual(files.map((f) => f.rel).sort(), ['a.pptx', 'sub/b.pptx']);
});

test('샘플 덱(sample-deck.pptx)도 그대로 색인된다', async () => {
  const file = path.resolve(__dirname, '..', '..', 'sample-deck.pptx');
  if (!fs.existsSync(file)) return;
  const res = await indexer.indexPptxFile(file, 'sample-deck.pptx');
  assert.equal(res.slideCount, 3);
  assert.equal(res.slideW, 1280);
  assert.ok(res.items[0].title.length > 0);
  assert.ok(res.items[0].searchKey.length > 0);
});
