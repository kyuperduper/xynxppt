#!/usr/bin/env node
/* 앱을 패키징하기 전에 저장소의 web/ 을 desktop/web 으로 복사합니다.
 * (electron-builder 는 앱 폴더 밖의 파일을 담지 못하므로, 빌드 직전에 한 번 동기화합니다.)
 * desktop/web 은 생성물이라 .gitignore 에 들어 있습니다 — 웹은 저장소 루트 web/ 하나만 고칩니다.
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const src = path.resolve(__dirname, '..', '..', 'web');
const dest = path.resolve(__dirname, '..', 'web');

const SKIP = new Set(['.DS_Store', 'Thumbs.db', 'node_modules']);

async function copyDir(from, to) {
  await fsp.mkdir(to, { recursive: true });
  const entries = await fsp.readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP.has(entry.name)) continue;
    if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fsp.copyFile(s, d);
  }
}

async function main() {
  if (!fs.existsSync(path.join(src, 'index.html'))) {
    throw new Error('web/index.html 을 찾을 수 없습니다: ' + src);
  }
  await fsp.rm(dest, { recursive: true, force: true });
  await copyDir(src, dest);
  let files = 0;
  async function count(dir) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) await count(path.join(dir, e.name));
      else files++;
    }
  }
  await count(dest);
  console.log(`web → desktop/web · ${files}개 파일`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
