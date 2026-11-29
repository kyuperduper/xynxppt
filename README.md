# XynxPPT

피그마처럼 조작하고, 결과물은 **네이티브 `.pptx`** 로 나오는 웹 슬라이드 에디터.
**기존 `.pptx`도 브라우저로 그대로 불러와** 고칠 수 있고, **MCP 서버**로 Claude Code·Cursor 같은
AI 도구가 덱을 만들고 `.pptx`까지 내보낼 수 있습니다. 브라우저만 있으면 되고 서버·계정·설치가 필요 없습니다
(**PWA로 설치**하면 오프라인에서도 열립니다).

> 내부 코드명은 `figdeck`입니다(문서 JSON의 `app` 태그·`window.FigDeck` API는 그대로).

**라이브** — https://kyuperduper.github.io/xynxppt/ (루트는 `./web/`으로 이동)

![포커스 뷰](screenshots/01-focus.png)

## 무엇이 되나

**캔버스**
- **포커스 뷰** — 슬라이드 하나를 크게 띄워 정밀 편집. 줌(휠/버튼), Space+드래그 패닝,
  스마트 스냅 가이드, 픽셀 단위 이동·리사이즈·회전, 인라인 텍스트 편집.
- **그리드 뷰** (`G`) — 모든 슬라이드가 아트보드처럼 펼쳐짐. **여기서도 요소를 직접 선택**하고
  슬라이드 A에서 B로 드래그 이동, `Alt+드래그` 또는 `Ctrl+C · Ctrl+V`로 즉시 복제. 그룹도 통째로 이동합니다.
- **다중 선택** — `Shift`+클릭/마퀴로 여러 요소를 잡고 **바운딩 박스로 한 번에 이동·리사이즈**,
  좌/중/우·상/중/하 정렬, 가로/세로 간격 균등 배분.

**객체**
- **그룹** — `Ctrl+G` / `Ctrl+Shift+G`. 그룹 이동·리사이즈·회전·복제·삭제, 슬라이드 간 드래그까지 지원하고
  `.pptx`에서는 **진짜 `<p:grpSp>` 그룹**으로 나가 자식 좌표가 그대로 보존됩니다.
- **표** — 툴바 `B`. 행/열 추가·삭제, 셀 더블클릭 편집, 머리글 강조, 셀 채우기·글자색, 테두리 색/두께.
  내보내면 `slide.addTable()` 기반 **네이티브 `<a:tbl>`**.
- **차트** — 툴바 `C`. 막대/꺾은선/원형 전환, 라벨·값 편집, 시리즈·제목·범례. 편집기는 선명한 SVG 미리보기,
  내보내면 `slide.addChart()` 기반 **네이티브 `<c:chart>`**(엑셀 데이터 임베드 포함).
- **도형** — 사각형·원·삼각형·다이아몬드·별(+오각형/육각형 내부 지원), 모서리 둥글기,
  **그라데이션 채우기**(2색·각도, OOXML `<a:gradFill>`로 매핑), **드롭 섀도**(색·오프셋·블러·농도 → `<a:outerShdw>`).
- **텍스트** — 줄간격·**자간**(`charSpacing`), **글머리 기호**(`buChar`), 정렬·색·폰트,
  **도형 안 텍스트**(사각형/원/다각형 더블클릭 → 도형 내부에 바로 입력, PPTX에서 도형 텍스트로 유지).
- **이미지** — 파일 삽입, **SVG 파일 삽입**(벡터 유지), **클립보드 이미지 붙여넣기**(`Ctrl+V`로 PNG/JPEG 바로 삽입).

**덱**
- **레이아웃 템플릿** — 빈 슬라이드 / 제목+부제 / 제목+본문 / 2단 비교 / 표+요약 / 차트 6종.
- **발표자 노트** — 포커스 뷰 하단 접이식 노트 패널(`N`), 발표 모드 오버레이(`N`), `.pptx` `notesSlide` 매핑.
- **슬라이드 전환** — 없음/페이드/슬라이드, 발표 모드에서 실제 CSS 전환.
- **발표 모드** — 전체화면 쇼, `←` `→` 이동, `ESC` 종료.

**저장·내보내기**
- **`.pptx` 불러오기 (Import)** — 툴바의 `.pptx 열기` 또는 창에 파일을 **끌어다 놓으면** 바로 편집합니다.
  OOXML을 직접 읽어 슬라이드 크기(16:9·4:3 자동)·배경색·텍스트 상자·도형(사각형/둥근 사각형/원/삼각형/다이아몬드/별/선·화살표)·
  단색·그라데이션 채우기·테두리·투명도·회전·글머리·정렬·폰트 크기/색·이미지(`ppt/media/*`)·표·차트·그룹·발표자 노트를 복원합니다.
  JSZip은 저장소에 번들되어 있어 **오프라인에서도** 동작합니다(CDN 의존 없음).
- **IndexedDB 자동 저장** (`xynxppt-db`) — 문서와 큰 이미지 data URL을 5MB localStorage 한계 없이 보관.
  예전 `localStorage` 문서는 첫 실행에서 자동으로 옮겨옵니다(마이그레이션).
- **PWA** — `manifest.webmanifest` + 서비스 워커. 앱 셸과 PptxGenJS 번들을 캐시해 **오프라인 실행**.
- **Google Drive 백업/복원** — GIS(Google Identity Services) + Drive API v3 `drive.file` 스코프.
  `XynxPPT Backups` 폴더에 `.json`(+옵션 `.pptx`)을 올리고 목록에서 복원.
- **내보내기** — `.pptx`(네이티브 객체), **PNG**(현재 슬라이드 2배 해상도 / 전체 zip), **PDF**(전체 슬라이드, 16:9·4:3 페이지),
  `.json`(원본). 모두 브라우저에서 생성됩니다.

| 표 | 차트 |
|---|---|
| ![표](screenshots/06-table.png) | ![차트](screenshots/07-chart.png) |

| 그룹 + 발표자 노트 | Google Drive 백업 |
|---|---|
| ![그룹·노트](screenshots/08-group-notes.png) | ![드라이브](screenshots/09-drive.png) |

![.pptx 불러오기](screenshots/11-pptx-import.png)

_기존 발표자료를 그대로 불러와 편집합니다 — 슬라이드·도형·텍스트·배경·발표자 노트까지 복원._

## 실행

정적 파일이라 아무 정적 서버로 띄우면 됩니다.

```bash
cd figdeck
python3 serve.py            # → http://localhost:8000  (web/ 서빙)
# 또는
python3 -m http.server 8000 --directory web
```

`web/vendor/pptxgen.bundle.js` (PptxGenJS 3.12.0)와 `web/vendor/jszip.min.js` (JSZip 3.10.1)가 저장소에 들어 있어
**오프라인에서도** `.pptx` 내보내기·불러오기가 됩니다. 서비스 워커는 `http(s)`에서만 등록되므로 `file://`로 열면 PWA 기능만 빠집니다.

## MCP 서버 (Claude Code · Cursor)

`local/`의 MCP 서버가 `.figdeck.json` 덱을 읽고 쓰며, `export_pptx`로 **실제 네이티브 `.pptx`** 를 만들고
`import_pptx`로 기존 `.pptx`를 덱으로 가져옵니다. 웹 에디터와 **같은 JSON 스키마**라서 서로 열고 이어서 편집할 수 있습니다.

```bash
pip install python-pptx                 # .pptx 읽기/쓰기

# 1) stdio (Claude Code·Cursor가 프로세스를 직접 띄우는 방식)
python3 local/mcp_server.py --root ./decks --deck deck.figdeck.json

# 2) HTTP (POST /mcp, 기본 포트 4790)
python3 local/server.py --port 4790 --root ./decks
curl -s localhost:4790/health | python3 -m json.tool
```

**Claude Code 등록**

```bash
# stdio
claude mcp add xynxppt -- python3 /path/to/xynxppt/local/mcp_server.py --root /path/to/decks

# HTTP
claude mcp add --transport http xynxppt http://localhost:4790/mcp
```

**Cursor** — `~/.cursor/mcp.json`(또는 프로젝트 `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "xynxppt": {
      "command": "python3",
      "args": ["/path/to/xynxppt/local/mcp_server.py", "--root", "/path/to/decks"]
    }
  }
}
```

**도구 12종** — `create_deck`, `get_deck`, `add_slide`, `add_text`, `add_shape`, `add_table`, `add_chart`,
`set_notes`, `update_element`, `delete_element`, `import_pptx`, `export_pptx`.
좌표·글자 크기는 웹 에디터와 같은 **px 단위**(16:9 = 1280×720, 4:3 = 960×720)입니다.

```jsonc
// tools/call 예시
{"name": "create_deck", "arguments": {"deck": "pitch.figdeck.json", "title": "시리즈 A", "aspect": "16:9"}}
{"name": "add_text",   "arguments": {"deck": "pitch.figdeck.json", "slide": 1, "text": "한 줄 소개", "x": 80, "y": 70, "w": 700, "h": 90, "font_size": 44, "bold": true}}
{"name": "add_chart",  "arguments": {"deck": "pitch.figdeck.json", "slide": 1, "chart_type": "bar", "labels": ["Q1","Q2"], "values": [120, 185], "x": 700, "y": 320}}
{"name": "export_pptx","arguments": {"deck": "pitch.figdeck.json", "pptx_path": "pitch.pptx"}}
```

MCP가 만든 덱 파일은 웹 에디터의 **JSON 불러오기**로도 바로 열립니다.

## Google Drive 백업 설정

1. <https://console.cloud.google.com> → 새 프로젝트 → **API 및 서비스** 에서 **Google Drive API** 사용 설정
2. **OAuth 동의 화면** → 외부 → 앱 이름/이메일 입력
3. **사용자 인증 정보** → **OAuth 클라이언트 ID 만들기** → 애플리케이션 유형 **웹 애플리케이션**
4. **승인된 자바스크립트 원본**에 `https://kyuperduper.github.io` (로컬 테스트는 `http://localhost:8000`) 추가
5. 앱 상단 **Drive 아이콘** → 1번 칸에 클라이언트 ID 붙여넣기 → 저장 → **Google 계정 연결** → **지금 Drive에 백업**

클라이언트 ID는 IndexedDB 설정에 저장되어 다음 방문에도 유지됩니다. 토큰은 만료 전까지만 재사용하고,
만료되면 다시 연결하면 됩니다. 요청 스코프는 `drive.file`이라 **앱이 만든 파일 외에는 접근하지 않습니다**.

## 배포

정적 파일이라 GitHub Pages에 그대로 올리면 됩니다. 이 저장소는 `main` 브랜치 **`/ (root)`** 에서 서빙되며,
루트 `index.html`이 `./web/`으로 보냅니다.

- 라이브: https://kyuperduper.github.io/xynxppt/
- 저장소: https://github.com/kyuperduper/xynxppt

## 단축키

| 키 | 동작 | 키 | 동작 |
|---|---|---|---|
| `V` | 선택 도구 | `Ctrl/⌘ + Z` | 실행 취소 |
| `R` | 사각형 | `Ctrl/⌘ + Y` / `⇧⌘Z` | 다시 실행 |
| `O` | 원 | `Ctrl/⌘ + G` | 그룹 |
| `L` | 선/화살표 | `Ctrl/⌘ + ⇧ + G` | 그룹 해제 |
| `T` | 텍스트 | `Ctrl/⌘ + D` | 복제 |
| `B` | 표 | `Ctrl/⌘ + C` / `V` | 복사 / 붙여넣기(이미지 포함) |
| `C` | 차트 | `Ctrl/⌘ + S` | 지금 저장 |
| `G` | 포커스 ↔ 그리드 | `Delete` / `Backspace` | 삭제 |
| `P` | 발표 모드 | `←↑→↓` | 1px 이동 (`Shift` 10px) |
| `N` | 발표자 노트 | `Ctrl/⌘ + 0` / `=` / `-` | 화면 맞춤 / 확대 / 축소 |
| `Space + 드래그` | 패닝 | `Enter` | 선택한 텍스트 편집 |
| `Alt + 드래그` | 드래그 복제 | `ESC` | 선택 해제 / 편집 종료 / 발표 종료 |

더블클릭으로 텍스트(도형 안 텍스트 포함)와 표 셀을 편집합니다.

## 검증

```bash
./tests/run_all.sh            # E2E 53 + 내보내기 검증 + MCP 테스트 전부
python3 tests/test_e2e.py     # E2E만 (53 케이스, 그중 .pptx Import 6 + MCP 덱 호환 1)
python3 tests/test_export.py  # 다운로드 → OOXML/python-pptx 내부 검증
python3 tests/test_mcp.py     # MCP stdio·HTTP 핸드셰이크 + 도구 12종 + export/import 라운드트립
python3 tests/verify_pptx.py tests/out/verify-parity.pptx --tables 1 --charts 1 --groups 1 \
        --notes "발표자 노트입니다" --text "매출"
python3 tests/make_external_pptx.py        # python-pptx로 만든 '외부' 4:3 덱 (Import 검증용)
python3 tests/make_screenshots.py          # screenshots/ 재생성
```

E2E는 `PLAYWRIGHT_BROWSERS_PATH` / `LD_LIBRARY_PATH` 로 크로미움을 찾습니다.
`tests/run_all.sh`가 이 환경 경로를 자동으로 잡아 줍니다.

검증 항목(2차 확장):

- **`.pptx` Import 라운드트립** — XynxPPT가 내보낸 덱을 브라우저에서 다시 Import해
  슬라이드·배경·텍스트·그라데이션·투명도·회전·별/선 화살표·이미지(data URL)·표(2×3)·차트(값·제목)·그룹(자식 2)·노트가 그대로인지 확인
- **외부 `.pptx`** — python-pptx로 만든 4:3 발표자료(그라데이션·투명도·회전 15°·화살표 선·사진·표 3×4·그룹·글머리·노트)를
  툴바 버튼과 **드래그&드롭** 두 경로로 Import
- **되돌리기** — Import 직후 `Ctrl+Z`로 이전 덱 복구, **잘못된 파일**은 덱을 건드리지 않고 오류 토스트
- **MCP** — `initialize`/`tools/list`(12개)/각 도구 호출, `export_pptx` 결과를 `verify_pptx`로 구조 검증,
  `import_pptx`로 되가져와 표·차트·노트 재확인, 없는 덱·알 수 없는 도구의 JSON-RPC 오류 처리, HTTP `POST /mcp`·`GET /health`

검증 항목(1차 확장):

- **표** — `<a:tbl>` 존재, python-pptx `TABLE` 3×3, 셀 텍스트·머리글 굵게·셀 채우기·좌표
- **차트** — `<c:chart>` 존재, `COLUMN_CLUSTERED`, 값 4개, 카테고리 라벨
- **그룹** — `<p:grpSp>` 존재, python-pptx `GROUP` + 자식 2개/자식 텍스트
- **노트** — `notesSlide` 파트 + 텍스트
- **그라데이션/섀도/글머리/자간** — `<a:gradFill>`(2 stop + `<a:lin ang>`), `<a:outerShdw>`, `<a:buChar>`, `spc`
- **PWA** — manifest 파싱, 서비스 워커 활성·`sw.js` 스코프, `pptxgen.bundle.js` 캐시
- **IndexedDB** — localStorage v1 자동 마이그레이션, 6MB 문서 저장·새로고침 복원
- **Drive** — GIS 연결(모킹) → 폴더 생성 → 멀티파트 업로드 → 목록 → 복원

## 구조

```
figdeck/                  # 저장소 이름은 xynxppt
├─ index.html             # 루트 — ./web/으로 바로 이동 (GitHub Pages 엔트리)
├─ serve.py               # 로컬 서버 (web/ 서빙, 캐시 없음)
├─ sample-deck.pptx       # 데모 덱을 실제로 내보낸 결과물
├─ local/
│  ├─ deck.py             # .figdeck.json 모델 + 네이티브 .pptx 내보내기/불러오기 (python-pptx)
│  ├─ mcp_server.py       # MCP 서버 (stdio JSON-RPC) + 도구 12종
│  └─ server.py           # MCP HTTP 서버 (POST /mcp, 기본 포트 4790)
├─ web/
│  ├─ index.html          # 툴바 · 사이드바 · 인스펙터 · 노트바 · 발표/Drive 모달 마크업
│  ├─ manifest.webmanifest
│  ├─ sw.js               # 오프라인 앱 셸 캐시
│  ├─ icons/              # PWA 아이콘 (192/512/maskable/svg)
│  ├─ css/app.css         # 다크 툴 톤 디자인 시스템
│  ├─ js/util.js          # 헬퍼, 커스텀 SVG 아이콘, 도형 경로, 토스트
│  ├─ js/store.js         # IndexedDB 저장소 + localStorage 마이그레이션/폴백
│  ├─ js/model.js         # 문서 모델(그룹·표·차트) · 선택 · undo/redo · 프리셋
│  ├─ js/view.js          # 포커스/그리드 렌더러, 썸네일, 레이어, 다중선택 박스
│  ├─ js/chart.js         # 차트 지오메트리 + SVG 미리보기 + canvas 페인터
│  ├─ js/interact.js      # 포인터 상태머신: 선택/이동/리사이즈/회전/그룹/셀편집/붙여넣기
│  ├─ js/inspector.js     # 인스펙터 바인딩(채우기·그라데이션·섀도·표·차트), 정렬
│  ├─ js/raster.js        # 슬라이드 → canvas(PNG) / JPEG 페이지 PDF 생성
│  ├─ js/exporter.js      # PptxGenJS 매핑 + OOXML 후처리(그룹·그라데이션) + JSON
│  ├─ js/importer.js      # .pptx → 문서 모델 (JSZip + DOMParser, OOXML 직접 파싱)
│  ├─ js/gdrive.js        # GIS 로그인 + Drive v3 백업/복원 + 모달 UI
│  ├─ js/app.js           # 툴바·단축키·발표 모드·레이아웃 메뉴·드래그&드롭·window.FigDeck API
│  ├─ vendor/pptxgen.bundle.js
│  └─ vendor/jszip.min.js # 오프라인용 로컬 번들 (CDN 미사용)
├─ tests/                 # E2E(53), 내보내기 검증, MCP, PPTX 구조 검사, 스크린샷·아이콘·외부덱 생성
├─ screenshots/
└─ docs/PRD.md, docs/ARCHITECTURE.md
```

## 설계 메모

- 다른 프로젝트 코드를 재사용하지 않고 이 문서용으로 새로 작성했습니다(의존성은 PptxGenJS 하나, 런타임 JSZip 동봉).
- 렌더링은 DOM 기반입니다. 캔버스 대신 DOM을 쓰면 텍스트 편집·접근성·스냅 계산을 브라우저에 맡기면서도
  `transform: scale()`로 무손실 확대가 가능합니다. (PNG/PDF만 canvas로 다시 그립니다.)
- 좌표는 슬라이드 픽셀(16:9 = 1280×720, 4:3 = 960×720)로 저장하고, 내보낼 때 `px / 96 = inch`,
  `px × 0.75 = pt` 로 변환합니다. 그래서 PowerPoint에서 위치·크기·글자 크기가 정확히 맞습니다.
- 그룹 자식은 그룹 좌상단 기준 **로컬 좌표**로 저장합니다. 내보낼 때 `<p:grpSp>`의 `chOff=0,0`,
  `chExt=그룹 크기`로 두어 자식 좌표가 그대로 매핑됩니다.
- PptxGenJS가 지원하지 않는 두 가지(그룹, 그라데이션)는 내보낸 뒤 **OOXML 후처리 패스**(DOM 파서 + JSZip)로
  `<p:grpSp>`/`<a:gradFill>`을 주입합니다. 도형은 `objectName="fd-<id>"`로 표식해 찾습니다.
- PDF는 서드파티 없이 직접 만듭니다: 슬라이드를 JPEG로 렌더해 `/DCTDecode` 이미지 XObject 1장/페이지로 넣습니다.
- `.pptx` Import는 PptxGenJS로 다시 열지 않고 **OOXML을 직접 해석**합니다(`JSZip` + `DOMParser`).
  네임스페이스 프리픽스에 의존하지 않고 `localName`으로 매칭하며, `p:xfrm`이 없는 플레이스홀더는
  슬라이드 레이아웃 → 마스터 순으로 좌표를 상속받아 옵니다. 그룹은 `chOff/chExt` 비율로 자식 좌표를 환산하고,
  차트는 `c:barChart|c:lineChart|c:pieChart` 계열의 `strCache/numCache`에서 라벨·값을 복원합니다.
  내보낼 때 쓴 `fd-<id>` 이름은 편집용으로 되살리지 않고 내용 기반 이름으로 다시 붙입니다.
- MCP 서버는 표준 라이브러리 + `python-pptx`만 씁니다. stdio는 줄 단위 JSON-RPC(LSP식 `Content-Length`도 허용),
  HTTP는 `POST /mcp`에 `application/json`으로 응답합니다. 덱 파일은 웹 에디터와 같은 스키마입니다.

## 알려진 한계

- 애니메이션은 없습니다(전환은 페이드/슬라이드 2종).
- 부분 서식(한 문단 안 일부 글자만 굵게/색)은 아직 없습니다. 도형 안 텍스트는 도형 전체 서식으로 적용됩니다.
- 표는 균등 열 너비/행 높이입니다. 열 너비 드래그 조절은 다음 단계.
- 발표자 노트는 슬라이드 단위 텍스트만 지원합니다.
- 회전된 요소의 리사이즈는 축 정렬 기준으로 계산합니다(피그마와 동일한 단순화).
- Drive 토큰은 브라우저 세션 만료 전까지만 유지되며 refresh token은 쓰지 않습니다(다시 연결).
- `.pptx` Import는 **보이는 것을 복원**하는 데 집중합니다. 한 문단 안의 부분 서식(일부 글자만 굵게/색)은
  첫 런 스타일로 단순화되고, 표 열 너비·행 높이는 균등으로 펴지며, SmartArt·애니메이션·전환은 무시됩니다.
  프리셋 도형 외 모양(화살표·쉐브론·프리스폼 등)은 사각형으로 근사합니다.
- MCP `export_pptx`는 그룹을 **자식 위치를 유지한 채 평탄화**합니다(그룹 개체 자체는 내보내지 않음).
