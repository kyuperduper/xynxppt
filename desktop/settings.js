/* XynxPPT 데스크톱 — 앱 설정 (userData/settings.json)
 *
 * 지금은 자료함 폴더와 최근 연 파일만 담습니다. 값이 깨져 있으면 기본값으로 돌아갑니다.
 */
'use strict';

const fsp = require('fs').promises;
const path = require('path');

const DEFAULTS = {
  libraryDir: '',
  lastOpenDir: '',
  windowBounds: null
};

function settingsFile(userData) {
  return path.join(userData, 'settings.json');
}

async function loadSettings(userData) {
  try {
    const raw = await fsp.readFile(settingsFile(userData), 'utf8');
    const parsed = JSON.parse(raw);
    return Object.assign({}, DEFAULTS, parsed && typeof parsed === 'object' ? parsed : {});
  } catch (e) {
    return Object.assign({}, DEFAULTS);
  }
}

async function saveSettings(userData, patch) {
  const current = await loadSettings(userData);
  const next = Object.assign({}, current, patch || {});
  const file = settingsFile(userData);
  const tmp = file + '.tmp-' + process.pid;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
  await fsp.rename(tmp, file);
  return next;
}

module.exports = { DEFAULTS, settingsFile, loadSettings, saveSettings };
