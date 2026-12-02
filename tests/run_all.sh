#!/usr/bin/env bash
# Run the whole verification suite with the browser paths this environment needs.
set -euo pipefail
cd "$(dirname "$0")/.."

ROOT="$(cd .. && pwd)"
if [[ -d "${ROOT}/.playwright" ]]; then
  export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${ROOT}/.playwright}"
fi
if [[ -d "${ROOT}/libextract" ]]; then
  export LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}:${ROOT}/libextract/usr/lib/x86_64-linux-gnu:${ROOT}/libextract/lib/x86_64-linux-gnu"
fi

echo "── E2E (Playwright) ──────────────────────────────"
python3 tests/test_e2e.py

echo
echo "── Cloudflare Pages 루트 서빙 (Playwright) ───────"
python3 tests/test_cf_pages.py

echo
echo "── Export verification (OOXML + python-pptx) ─────"
python3 tests/test_export.py

echo
echo "── 원본 패스스루 (미수정 슬라이드 OOXML 보존) ──"
python3 tests/test_passthrough.py

echo
echo "── PPTX structure check ──────────────────────────"
python3 tests/verify_pptx.py tests/out/verify-parity.pptx \
  --slides 1 --tables 1 --charts 1 --groups 1 --gradients 1 \
  --notes "발표자 노트입니다" --text "표 · 차트 · 그룹"

echo
echo "── MCP server (stdio + HTTP) ─────────────────────"
python3 tests/test_mcp.py

echo
echo "── Slide library bridge (HTTP) ───────────────────"
python3 tests/test_library_bridge.py

echo
echo "── 한 장 PowerPoint 왕복 — 브리지 라우트 (HTTP) ──"
python3 tests/test_slide_bridge.py

echo
echo "── 한 장 PowerPoint 왕복 — 1장 추출·교체·자동 반영 (E2E) ──"
python3 tests/test_slide_io.py

echo
echo "── 데스크톱 내장 브리지 · 자료함 색인 (Node) ──"
NODE_BIN="${NODE_BIN:-}"
if [[ -z "${NODE_BIN}" ]]; then
  if command -v node >/dev/null 2>&1; then
    NODE_BIN="$(command -v node)"
  elif [[ -x "${ROOT}/.tools/node/bin/node" ]]; then
    NODE_BIN="${ROOT}/.tools/node/bin/node"
  fi
fi
if [[ -n "${NODE_BIN}" ]]; then
  (cd desktop && "${NODE_BIN}" --test test/*.test.js)
  if [[ "${XYNX_DESKTOP_SMOKE:-}" == "1" && -x desktop/node_modules/.bin/electron ]]; then
    echo
echo "── 데스크톱 실제 창 스모크 (Electron) ──"
    (cd desktop && ./node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless test/smoke-main.js)
  fi
else
  echo "건너뜀 — node 를 찾지 못했습니다 (desktop 테스트)"
fi
