/* web/ 위치 해석 — 저장소에서 실행할 때(../web)와 패키징된 앱(asar 안 web/) 모두 같은 코드로 찾는다. */
'use strict';

const fs = require('fs');
const path = require('path');

const CANDIDATES = [
  path.join(__dirname, 'web'),          // 패키징된 앱 (desktop/web 이 앱 루트)
  path.join(__dirname, '..', 'web')     // 저장소에서 직접 실행 (figdeck/web)
];

function webDir() {
  for (const dir of CANDIDATES) {
    try {
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch (e) { /* asar 안 접근 실패는 다음 후보로 */ }
  }
  return CANDIDATES[CANDIDATES.length - 1];
}

function jszipPath() {
  return path.join(webDir(), 'vendor', 'jszip.min.js');
}

module.exports = { webDir, jszipPath, CANDIDATES };
