# XynxPPT 아키텍처

## 1. 개요

의존성 없는 정적 웹앱. 빌드 도구 없이 `web/index.html`이 스크립트를 순서대로 로드하고,
각 파일이 `window.FD` 네임스페이스에 기능을 붙입니다. (`js/*.js`는 클래식 스크립트, ES 모듈 아님)

```
index.html
  ├─ vendor/jszip.min.js        JSZip 3.10.1 (오프라인 번들, Import/후처리용)
  ├─ vendor/pptxgen.bundle.js   PptxGenJS 3.12.0 (오프라인 번들)
  ├─ js/util.js                 아이콘·색·도형 경로·다운로드·토스트
  ├─ js/store.js                IndexedDB(xynxppt-db, v3) + localStorage v1 마이그레이션·폴백 · 원본 .pptx 스토어
  ├─ js/chart.js                차트 지오메트리 → SVG 미리보기 / canvas 페인터 / pptx 데이터
  ├─ js/model.js                문서 모델(그룹·표·차트), 선택 상태, undo/redo, 레이아웃 프리셋
  ├─ js/view.js                 렌더러(포커스·그리드·썸네일·레이어·노트바·다중선택 박스), 이벤트 버스
  ├─ js/inspector.js            인스펙터 DOM ↔ 모델 바인딩(채우기·그라데이션·섀도·표·차트·그룹)
  ├─ js/interact.js             포인터 상태머신(선택·이동·리사이즈·다중리사이즈·회전·생성·스냅·셀/도형 텍스트 편집)
  ├─ js/raster.js               슬라이드 → canvas(PNG) / JPEG 페이지 PDF 직접 생성
  ├─ js/passthrough.js          원본 .pptx 보관 · 수정 판정(digest) · 미수정 슬라이드 OOXML 병합 내보내기
  ├─ js/exporter.js             PptxGenJS 매핑 + OOXML 후처리(그룹·그라데이션) + 원본 병합 + JSON
  ├─ js/importer.js             .pptx(OOXML) → 문서 모델 (JSZip + DOMParser, 레이아웃 좌표 상속)
  ├─ js/gdrive.js               Google Identity Services + Drive v3 백업/복원, Google Slides 양방향 연동 + 모달
  ├─ js/local.js               로컬 브리지(localhost:4790) — POST /open-pptx 로 열기 · /edit-slide 세션으로 한 장 왕복 편집
  └─ js/app.js                  툴바·단축키·발표 모드·레이아웃 메뉴·붙여넣기·드래그&드롭·launchQueue·window.FigDeck API
```

`local/`은 같은 JSON 스키마를 쓰는 Python 도구 모음입니다(에디터와 분리 실행).

```
local/
  ├─ deck.py        .figdeck.json 모델 + 네이티브 .pptx export/import (python-pptx)
  ├─ mcp_server.py  MCP stdio 서버 (JSON-RPC 2.0, 도구 12종)
  └─ server.py      MCP HTTP 서버 (POST /mcp) + 로컬 PowerPoint 브리지 (POST /open-pptx, /edit-slide, 기본 4790)
```

`manifest.webmanifest` + `sw.js` + `icons/`로 PWA(설치·오프라인 앱 셸, `.pptx`/`.figdeck.json` 파일 연결)를 제공합니다.

## 2. 데이터 모델

```js
doc = {
  app: 'figdeck', version: 2, title, aspect: '16:9' | '4:3',
  slideW: 1280 | 960, slideH: 720,
  slides: [{
    id, name, background: '#RRGGBB',
    notes: '',                       // 발표자 노트 (pptx notesSlide)
    transition: 'none'|'fade'|'slide',
    elements: [el, ...]              // 배열 순서 = z-order(뒤 → 앞)
  }]
}

el = {
  id, type: 'rect'|'ellipse'|'line'|'text'|'image'|'table'|'chart'|'group', name,
  x, y, w, h,                        // 슬라이드 px. line은 바운딩 박스
  rotation, opacity,
  fill, fillType: 'solid'|'gradient',
  gradient: { from, to, angle },     // CSS 기준 각도(0=위, 90=오른쪽)
  shape: 'rect'|'triangle'|'diamond'|'star'|'pentagon'|'hexagon',
  shadow: { on, color, opacity, blur, dx, dy },
  stroke, strokeWidth, radius,
  text, fontFamily, fontSize, fontWeight, align, valign, color, lineHeight,
  letterSpacing, bullet,            // 자간(px), 글머리 기호
  src, arrow, flipX, flipY, locked, visible,

  /* table */ rows, cols, headerRow, headerFill, headerColor, borderColor, borderWidth,
  cells: [[{ text, fill, color, bold, align }]],
  /* chart */ chartType: 'bar'|'line'|'pie', labels[], values[], seriesName, chartTitle, showLegend, palette,
  /* group */ children: [el, ...]   // 그룹 좌상단 기준 로컬 좌표
}
```

- **좌표계**: 슬라이드 픽셀. 16:9 = 1280×720, 4:3 = 960×720(높이 고정, 폭만 변경).
  화면 좌표 ↔ 슬라이드 좌표 변환은 항상 `canvas.getBoundingClientRect()`의 실제 폭으로 나눠 구합니다
  (`FD.view.toSlide`). CSS `transform: scale()`을 써도 정확한 이유입니다.
- **선**: `x,y,w,h`는 항상 양수 바운딩 박스, 방향은 `flipX/flipY`.
- **그룹**: 자식 좌표는 그룹 박스 기준 **로컬**. 이동은 `group.x/y`만 바꾸면 되고,
  리사이즈는 자식 좌표를 `sx/sy`로 스케일, 회전은 컨테이너 `rotate`로 처리합니다.
  그룹 해제 시에만 회전을 자식에 구워 넣어(중심 회전 + 자식 rotation 합산) 위치를 보존합니다.
- **표**: `cells[r][c]`가 진실원본이고 `rows/cols`는 파생값. 셀 채우기/글자색/굵기/정렬은 셀 단위 오버라이드.

## 3. 상태와 이벤트

```
FD.state = { mode, currentSlideId, selection[], cellSel, tool, zoom, pan, spaceDown, notesOpen, openGroups{} }
FD.bus   = 미니 이벤트 버스
   'doc'       문서 구조/내용 변경 → 전체 렌더
   'slide'     현재 슬라이드 변경 → 전체 렌더
   'selection' 선택 변경 → 선택 클래스·다중선택 박스·인스펙터만 갱신
   'saved'     IndexedDB 저장 완료 → 배지 표시
```

`render()` 순서: 뷰포트(포커스 or 그리드) → 썸네일 → 레이어 → 노트바 → 크롬 → 선택 표시 → 인스펙터.
드래그 중에는 `render()`를 호출하지 않고 대상 요소의 `style`만 직접 갱신합니다.
포인터업에서 한 번만 커밋 + 렌더.

## 4. 렌더링

- **포커스**: `#stage`(자연 크기 1280×720)에 캔버스 1장, `transform: translate(pan) scale(zoom)`.
- **그리드**: `#grid`가 `display:grid`, 셀 폭에서 `scale = cellW / slideW`.
  같은 캔버스 빌더(`buildCanvas`)를 포커스·그리드·썸네일·발표가 공유합니다.
- **요소 DOM**: `.el[data-el]` 래퍼(위치·크기·회전·투명도) > `.el-face`(채우기/테두리/클립패스) + `.el-text`/`img`/선분.
  - 다각형은 `clip-path: polygon(...)` (`FD.shapePoints`)
  - 그라데이션은 `linear-gradient(<angle>deg, from, to)`, 섀도는 `box-shadow`(다각형은 `filter: drop-shadow`)
  - 표는 셀별 절대배치 div (`.tbl-cell[data-r][data-c]`), 차트는 인라인 SVG(`FD.chart.svg`)
  - 그룹은 컨테이너 `.el-group` 안에 자식을 로컬 좌표로 그림 (자식은 장식용이라 `data-el` 없음)
- **썸네일**: 같은 빌더 + `isThumb` → 핸들·`data-el` 없이 그림만.
- **다중 선택**: 선택이 2개 이상이면 캔버스에 `.multibox`(합집합 박스 + 8핸들)를 덧붙입니다.

## 5. 상호작용 상태머신 (`interact.js`)

`pointerdown`에서 대상에 따라 분기해 `drag` 객체 하나를 만듭니다.

| type | 시작 조건 | move | up |
|---|---|---|---|
| `pan` | Space+드래그 | pan 누적 | - |
| `move` | 요소 본문 | 슬라이드 좌표로 환산해 이동(+스냅, 슬라이드 넘나들기) | 커밋·렌더 |
| `resize` | 핸들 n/s/e/w/ne/... | 잡은 변 이동(+스냅, Shift 비율). 그룹이면 자식도 스케일 | 커밋·렌더 |
| `mresize` | `.multibox` 핸들 | 합집합 박스를 sx/sy로 스케일 → 선택 요소 전체 확대/축소 | 커밋·렌더 |
| `rotate` | 회전 핸들 | 중심 기준 각도(Shift 15° 스냅) | 커밋·렌더 |
| `lineEnd` | 선의 p1/p2 | 끝점 이동 → 박스/플립 재계산 | 커밋·렌더 |
| `create` | 도형/텍스트/표/차트 도구 | 드래그 사각형으로 크기 결정 | 클릭이면 기본 크기 |
| `marquee` | 빈 캔버스 드래그 | 교차하는 요소 선택 | 박스 제거 |

- **도구 우선순위**: 도형 도구가 켜져 있으면 기존 요소/핸들 위에서도 새 도형을 그립니다(피그마식).
- **뷰포트 오버레이**(줌바·노트바·팝오버·모달) 클릭은 캔버스 이벤트가 아니므로 무시합니다.
- **슬라이드 간 이동**: 포인터의 슬라이드 좌표 + 요소 내부 오프셋(`offX/offY`)을 유지한 채 `moveToSlide`.
- **더블클릭 편집**: `setPointerCapture`가 네이티브 `dblclick` 타깃을 뷰포트로 바꾸므로,
  같은 요소를 420ms 안에 두 번 누르면 "편집 대기"로 두고 **포인터업에서 이동이 없을 때만** 편집 진입.
  텍스트 요소·도형(내부 텍스트)·표(셀) 모두 이 경로를 씁니다. 셀은 클릭 지점으로 행/열을 계산합니다.
- **스냅**: 후보선 = 다른 요소의 좌/중/우·상/중/하 + 슬라이드 0/50%/100%. 임계 6px(화면)을 슬라이드 단위로 환산.

## 6. 히스토리와 저장

- `capture()` → 변경 → `commit()`에서 달라졌을 때만 undo 스택에 push. 드래그는 pointerdown/up이 한 단계.
- undo/redo는 JSON 스냅샷 복원 후 존재하지 않는 선택을 정리.
- **저장**: `save()`(350ms 디바운스) → `FD.store.saveDoc(doc)`.
  - `FD.store`는 `indexedDB.open('xynxppt-db')`의 `kv` 스토어에 `doc`/`setting.*` 키로 저장합니다.
  - 최초 `open()`에서 `doc`이 비어 있고 `localStorage['figdeck.doc.v1']`이 있으면 그대로 옮기고 키를 지웁니다
    (`store.migrated = true`, 토스트로 알림).
  - IndexedDB를 못 쓰는 환경(사파리 프라이빗 등)은 localStorage 폴백(`fd.doc`)으로 동작합니다.
  - 이미지 data URL이 커도 5MB 한계가 없습니다(6MB 문서 E2E로 검증).
- 설정(Google client id, 토큰)은 같은 kv 스토어의 `setting.gdrive.*`에 저장합니다.

## 7. PPTX 매핑

`buildPresentation()`이 문서를 PptxGenJS 객체로 변환하고, 이어서 `FD.pptxPost`가 OOXML을 후처리합니다.

| 요소 | PptxGenJS 호출 |
|---|---|
| rect/ellipse/다각형 | `addShape(rect\|roundRect\|ellipse\|triangle\|diamond\|star5, {fill, line, shadow, objectName})` |
| text | `addText(text\|runs, {fontSize: px*0.75, bold, color, align, valign, lineSpacing, charSpacing, objectName})` |
| 글머리 | 줄마다 `{text, options:{bullet:true}}` run으로 쪼개 `addText` |
| line | `addShape(line, {x,y,w,h, flipH, flipV, line:{...,endArrowType}})` |
| image | `addImage({data: dataURL, x,y,w,h, rotate})` — SVG는 벡터로 임베드 |
| 표 | `addTable(rows[][], {colW, rowH, border:{color,pt}, fontSize, valign, margin, objectName})` |
| 차트 | `addChart(ChartType.bar\|line\|pie, [{name, labels, values}], {legendPos, chartColors, showTitle…})` |
| 노트 | `slide.addNotes(text)` |
| 배경 | `slide.background = {color}` |

**OOXML 후처리** (PptxGenJS가 직접 못 하는 것):
- 도형마다 `objectName="fd-<el.id>"`를 붙여 두고, `pptx.write({outputType:'blob'})` 후 JSZip으로 슬라이드 XML을 열어
  `DOMParser`로 조작합니다.
- **그라데이션** → `<a:gradFill><a:gsLst>(2 stop)</a:gsLst><a:lin ang=…/></a:gradFill>` 교체.
  CSS 각도(0=위) → OOXML(시계방향, 3시 기준) 변환은 `(angle - 90 + 360) % 360`, `×60000`.
- **그룹** → 자식 도형들을 감싸는 `<p:grpSp>` 생성. `off/ext` = 그룹 박스, `chOff=0,0`, `chExt=그룹 크기`,
  `rot` = 그룹 회전(×60000). 자식 좌표는 로컬이라 그대로 들어갑니다. python-pptx에서 `GROUP` + 자식으로 읽힙니다.
- 슬라이드 크기는 `LAYOUT_WIDE`(13.333×7.5in) / `LAYOUT_4x3`(10×7.5in), 1280px ↔ 13.333in, 960px ↔ 10in (96dpi).

## 8. PNG / PDF (`raster.js`)

- `renderSlide(slide, scale)`이 슬라이드를 **canvas 2D로 다시 그립니다**(DOM 캡처 아님 → 폰트·이미지 일관성).
  도형은 `FD.shapePoints` 경로, 그라데이션은 `createLinearGradient`, 텍스트는 줄바꿈·정렬·자간·글머리를 직접 계산,
  표/차트는 각각 `drawTable`/`FD.chart.draw`.
- **PNG**: 현재 슬라이드 = 2배(2560×1440) 파일 1장, 전체 = JSZip으로 묶어 zip.
- **PDF**: 서드파티 없이 직접 생성. 슬라이드마다 JPEG(`toDataURL('image/jpeg', 0.92)`)를 만들어
  `/DCTDecode` 이미지 XObject 1장 + `q W 0 0 H 0 0 cm /Im0 Do Q` 콘텐츠 스트림으로 넣고, xref/trailer를 손으로 씁니다.
  페이지 크기는 16:9 → 960×540pt, 4:3 → 720×540pt.

## 9. PWA (`manifest.webmanifest`, `sw.js`)

- manifest: `display: standalone`, 192/512/maskable 아이콘, `start_url ./index.html`, scope `./`.
- **`file_handlers`** — `application/vnd.openxmlformats-officedocument.presentationml.presentation`(`.pptx`)와
  `application/json`(`.json`, `.figdeck.json`)를 `./index.html`로 연결합니다. 설치된 PWA에서 `.pptx`를 열면
  앱이 뜨고 `app.js`의 `launchQueue.setConsumer()`가 넘어온 `File`을 `importer.openFile()`로 바로 엽니다.
- 서비스 워커: 설치 시 앱 셸(HTML/CSS/12개 JS/`pptxgen.bundle.js`/아이콘)을 `caches`에 프리캐시,
  `activate`에서 구버전 캐시 삭제, `fetch`는 same-origin GET만 캐시 우선 + 백그라운드 갱신.
  Drive·GIS·로컬 브리지 등 외부 도메인 요청은 그대로 네트워크로 보냅니다.
- `file://`에서는 등록을 건너뜁니다(로컬 파일로 열 때 콘솔 에러 방지).

## 10. Google Drive · Google Slides (`gdrive.js`)

- **인증**: Google Identity Services `initTokenClient({client_id, scope:'drive.file'})` → `requestAccessToken()`.
  GIS 스크립트는 첫 "로그인" 클릭에서 지연 로드합니다(앱 부팅 시 네트워크 요청 없음).
  토큰은 만료 시각·승인 범위와 함께 IndexedDB 설정에 저장해 새로고침 후에도 재사용합니다.
  모달의 “Drive 전체 Slides 보기”를 체크하고 연결하면 `drive.file`에 `drive.readonly`를 더해 요청합니다
  (drive.file은 앱이 만든 파일만 보이므로, Drive 전체 프레젠테이션 목록에는 읽기 전용 범위가 필요).
- **Client ID**: `gdrive.js`의 `DEFAULT_CLIENT_ID`(공용 슬롯)와 IndexedDB에 저장된 사용자 값 중
  비어 있지 않은 쪽을 `effectiveClientId()`로 씁니다 — 기본 값이 채워져 있으면 사용자는 입력 없이
  모달의 **“Google로 로그인”**만 누르면 됩니다. 직접 넣는 칸은 `<details>` “고급 설정: 직접 Client ID 입력”
  안에 접혀 있고, 값이 없으면 로그인 클릭 시 고급 설정을 펼쳐 안내합니다.
- **폴더**: `files?q=name='XynxPPT Backups' and mimeType='application/vnd.google-apps.folder'` 조회 후 없으면 POST 생성.
  Slides 변환 파일은 `XynxPPT Slides` 폴더를 따로 씁니다.
- **백업**: 같은 이름 파일이 있으면 `PATCH /upload/drive/v3/files/{id}?uploadType=media`,
  없으면 `multipart/related` POST로 `parents:[folderId]`와 함께 업로드. `.json`은 항상, `.pptx`는 체크 시.
- **복원**: 목록(`'<folderId>' in parents`) → `files/{id}?alt=media` 텍스트를 `loadJsonText()`로 로드.
- **Slides로 내보내기**: `FD.exporter.buildBlob()`의 `.pptx`를 `multipart/related`로
  `POST /upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink`에 올리되,
  메타데이터 `mimeType: 'application/vnd.google-apps.presentation'`으로 **변환 업로드**합니다.
  응답의 `webViewLink`는 모달의 “Google Slides에서 열기 ↗” 링크(새 탭)가 됩니다.
- **Slides 불러오기**: `q=mimeType='application/vnd.google-apps.presentation' and trashed=false` 목록 →
  선택 시 `files/{id}/export?mimeType=application/vnd.openxmlformats-officedocument.presentationml.presentation`을
  `arrayBuffer()`로 받아 `FD.importer.importArrayBuffer()` → `applyDoc(doc, mode)`.
  모드 `replace`는 덮어쓰기, `merge`는 현재 덱 끝에 슬라이드·노트·컴포넌트까지 이어 붙입니다.
- **E2E**: GIS 스크립트와 `www.googleapis.com`을 `page.route`로 모킹해 폴더 생성 → 업로드 → 목록 → 복원,
  Slides 변환 업로드(메타데이터 `mimeType`·`parents`·`webViewLink`)와 export 다운로드 → 새로 열기/병합을 검증합니다.

## 11. 로컬 PowerPoint 브리지 (`local/server.py` + `js/local.js`)

- 브리지는 MCP HTTP 서버와 같은 프로세스입니다(`python3 local/server.py`, 기본 `127.0.0.1:4790`).
- **`POST /open-pptx`** — 본문은 ① JSON `{name, data:<base64>, dryRun?}` 또는 ② raw `.pptx` 바이트 +
  `X-Filename` 헤더. 최대 64MB. `PK` 시그니처를 확인해 `.pptx(zip)`가 아니면 400을 돌려줍니다.
- **파일명** — `safe_pptx_name()`이 경로 구분자·제어문자·금지 문자를 걷어내고 `.pptx`를 강제합니다
  (`../../etc/x.pptx` → `x.pptx`). 저장 위치는 `--open-dir`(기본 `<root>/opened`)이고 같은 이름은 덮어씁니다.
- **실행** — `Darwin: open`, `Windows: os.startfile`, `Linux: xdg-open`. 실행 결과는 `launch:{launched, method|reason}`로
  돌려주고, `XYNXPPT_NO_LAUNCH=1` 또는 `--no-launch`, 요청의 `dryRun:true`면 저장만 합니다(테스트·헤드리스).
- **웹 UI** — 내보내기 메뉴의 “PowerPoint 앱으로 열기 (로컬)”이 `js/local.js`로 현재 덱을 `.pptx`로 만들어 POST합니다.
  먼저 `GET /health`로 연결을 확인하고, 미연결이면 실행 명령(`python3 local/server.py`)을 안내하는 모달을 띄웁니다.
- **한 장 왕복 편집 (2.8)** — `POST /edit-slide`(본문 규칙은 `/open-pptx`와 같습니다)가
  `<root>/edit-sessions/<sessionId>/<name>.pptx`에 1장 덱을 저장하고 `launch` 결과와 `baseline{size, mtime, sha256}`을
  돌려줍니다. `GET /edit-slide/<id>/status`는 응답 전 0.22초 간격으로 두 번 `stat`해 쓰는 중(`writing`)을 걸러내고,
  SHA-256이 기준값과 다르면 `changed:true`; `GET …/file`은 zip 시그니처까지 확인해 반쯤 쓰인 파일을 409로 거절합니다.
  `DELETE …/<id>`가 임시 폴더를 지우고, 세션은 8개·24시간까지만 남깁니다(오래된 것부터 정리).
  웹은 `js/local.js`의 `startSlideEdit` → 폴링 → `FD.importer.replaceSlideFromPptx`로 그 슬라이드만 교체하고 세션을 지웁니다.
  교체는 모델을 갱신하면서 **새 원본 아카이브를 그 장의 `passthrough`로 묶고 digest를 다시 계산**하므로, 이후 전체 덱
  내보내기에서도 PowerPoint가 저장한 SmartArt·서식이 원본 XML째로 나가고 `Ctrl+Z` 한 번으로 되돌아갑니다.
- **테스트** — `tests/test_mcp.py`가 실제 HTTP로 저장·파일명 정리·dry_run·오류 응답을, `tests/test_e2e.py`가
  실제 브리지 프로세스를 띄워 메뉴 클릭 → 저장된 `.pptx`(zip) 확인 → 미연결 안내 모달까지 검증합니다.
  `tests/test_slide_bridge.py`(라우트·토큰/출처 가드·저장 감지·정리·세션 상한)와
  `tests/test_slide_io.py`(1장 추출 → 교체 → 전체 덱 원본 XML 보존 → Ctrl+Z → 우클릭 메뉴 → 브리지 자동 반영)가 2.8 동작을 고정합니다.

## 12. 데스크톱 앱 (`desktop/`)

웹 앱을 고치지 않고 그대로 창에 담되, Python 브리지가 하던 일을 Electron 메인 프로세스가 대신합니다.

```
desktop/
  ├─ main.js         창·메뉴·파일 연결(argv · open-file · second-instance) · IPC · 내장 브리지 기동 · --selftest
  ├─ preload.js      contextIsolation/sandbox 유지 — bridgeBase·bridgeToken, onOpenFile/onCommand/onLibraryChanged, 폴더 선택 IPC
  ├─ bridge-core.js  내장 HTTP 브리지 (Electron 비의존 — Node 테스트가 이 파일을 그대로 띄운다)
  ├─ library-index.js .pptx OOXML 색인 (JSZip — 제목·본문·표/차트 유무·노트·슬라이드 크기)
  ├─ web-vendor.js   web/ 위치 해석 (저장소 ../web ↔ 패키징된 asar 안 web/)
  ├─ settings.js     userData/settings.json (자료함 폴더 · 최근 폴더 · 창 크기)
  ├─ scripts/sync-web.js  web/ → desktop/web 복사 (electron-builder 는 앱 폴더 밖 파일을 담지 못한다)
  └─ test/           node --test (브리지·색인) + smoke-main.js (실제 Electron 창)
```

**같은 출처 설계.** 브리지가 `web/` 정적 파일과 API를 한 포트(`127.0.0.1:<랜덤>`)에서 함께 서빙하고, 창은
`http://127.0.0.1:<port>/index.html`을 엽니다. 그래서 CORS 문제가 없고, 페이지는 preload가 준
`window.xynxDesktop.bridgeBase`만으로 `js/local.js`의 기본 주소를 바꿔 내장 브리지를 자동 사용합니다(토큰 입력 없음).

**보안.** `127.0.0.1`에만 바인딩, Host 헤더 화이트리스트(DNS 리바인딩 방지), `/health`·정적 파일을 뺀 모든 API에
실행마다 새로 만든 토큰(`X-Xynx-Token` — preload가 자동 주입) 요구, 브라우저 `Origin`이 있으면 이 서버 출처만 허용,
정적·자료함 경로는 루트 밖으로 나가면 403/400. 창은 `contextIsolation:true, nodeIntegration:false, sandbox:true`이고
preload는 contextBridge로 필요한 함수만 넘깁니다. 외부 링크는 기본 브라우저로 보내고, 권한 요청은 클립보드 외에는 거부합니다.

**라우트.** `local/server.py`와 같은 계약입니다 — `/open-pptx`, `/edit-slide`(+`/status`·`/file`·DELETE), `/library/scan`,
`/library/search`, `/health`. 한 가지 다른 점은 `/library/slide`: Python 브리지는 슬라이드를 문서 JSON으로 만들어 주지만,
데스크톱은 **원본 .pptx 바이트를 base64로 돌려주고**(`raw:true`) 웹의 `importer`가 그 자리에서 슬라이드 JSON으로 읽습니다.
웹의 OOXML 해석기를 두 번 구현하지 않기 위한 선택이며, 그래서 두 모드의 삽입 결과가 같습니다.
데스크톱 색인은 JSZip으로 제목·본문 텍스트·표/차트 유무·노트만 뽑습니다(원본 본문은 색인에 담지 않음).

**저장 감지.** `POST /edit-slide`가 임시 폴더에 1장 덱을 쓰고 `fs.watch`로 폴더를 지켜본 뒤, `status`는 0.22초 간격 두 번
stat + SHA-256 비교로 `writing`/`changed`를 판정합니다. `/file`은 zip EOCD 시그니처까지 확인해 반쯤 쓰인 파일을 409로
거절합니다. 웹은 기존 폴링 코드 그대로 `replaceSlideFromPptx`로 슬라이드를 교체합니다.

**파일 연결.** `app.on('open-file')`(macOS), `second-instance`(Windows/Linux argv), 메뉴 “열기…”가 모두
`xynx:open-file` IPC로 `{name, data|text}`를 보내고, `js/desktop.js`가 `FigDeck.openFileBuffer()`로 기존 불러오기 경로를 탑니다.

**패키징.** `npm run sync-web` 후 electron-builder(`mac: dmg+zip x64/arm64`, `win: nsis+portable x64`, `linux: AppImage`).
`.github/workflows/desktop-build.yml`이 태그(`v*`)·수동 실행에서 두 OS를 빌드해 아티팩트와 릴리스에 올리고,
macOS 러너에서는 `npx electron test/smoke-main.js`로 실제 창 스모크까지 돌립니다.

## 13. 테스트 전략

- `tests/test_e2e.py` — 실제 크로미움에서 UI를 조작하고 DOM과 `window.FigDeck` 모델을 함께 검증. **84 케이스**.
  기존 27(포커스/그리드·이동·인스펙터·Undo·스냅·발표·JSON·자동저장·다운로드) +
  1차 확장 19(다각형, 그라데이션/섀도, 그룹/그룹해제/그룹 슬라이드 이동, 다중선택 리사이즈, 표 편집·행열, 차트 타입·데이터,
  노트·전환, 레이아웃 프리셋, PNG, PDF, 클립보드 붙여넣기, SVG 삽입, 자간·글머리·도형 텍스트,
  PWA manifest/SW 캐시, IndexedDB 마이그레이션, 6MB 문서, Drive 백업/복원, client id 유지) +
  3차 확장(우클릭 메뉴·프레임·컴포넌트·슬라이드 다중 복붙·이미지 복사·병합) +
  4차 확장 4(Google Slides 변환 업로드+export 다운로드, drive.readonly 범위 전환,
  로컬 브리지 실제 HTTP 저장, manifest `file_handlers` + launchQueue 파일 열기).
- `tests/test_export.py` — 결정적 문서(기본 + 1차 패리티)를 만들어 툴바로 내보내고
  `zipfile` + `ElementTree`(OOXML)와 `python-pptx`로 두 번 확인.
  표/차트/그룹/노트/그라데이션/글머리/자간/섀도를 개별 검증.
- `tests/verify_pptx.py` — 범용 구조 검사기(`--tables --charts --groups --gradients --notes`).
- `tests/run_all.sh` — 이 환경의 브라우저 경로를 잡고 전체 스위트 실행.
- `desktop/test/` — `node --test`로 내장 브리지 라우트(토큰·출처·Host·경로 탈출·세션 상한·저장 감지)와 자료함 색인을 검증하고,
  `smoke-main.js`는 실제 Electron 창에서 `window.xynxDesktop` → 내장 브리지 연결 → 자료함 스캔 → 바로 열기 →
  한 장 왕복 → OS 파일 열기까지 한 번에 확인합니다(헤드리스 Linux는 `--headless --ozone-platform=headless`).
- 자동화를 위해 `window.FigDeck`(`getDoc`, `storeInfo`, `group/ungroup`, `gdrive.*`, `localBridge.*`, `launch.*` 등)을 노출합니다.

## 14. 성능·한계

- 렌더는 전체 재구성이지만 슬라이드 수십 장 규모에서 충분합니다(드래그 중 재구성 없음).
- 텍스트는 브라우저 폰트로 렌더되고 PPTX에는 폰트 이름만 기록됩니다 → 대상 PC에 폰트가 없으면 대체됩니다.
- 부분 서식(문단 일부만 굵게/색)은 미지원. 표는 균등 열 너비. 애니메이션 없음(전환 2종).
- Drive 토큰은 refresh token 없이 만료 전까지만 유효합니다.
