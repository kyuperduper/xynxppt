# XynxPPT

피그마처럼 조작하고, 결과물은 **네이티브 `.pptx`** 로 나오는 웹 슬라이드 에디터.
브라우저만 있으면 되고, 서버·계정·설치가 필요 없습니다.

> 내부 코드명은 `figdeck`입니다(문서 JSON의 `app` 태그·`localStorage` 키·`window.FigDeck` API는 그대로).

**라이브** — https://kyuperduper.github.io/xynxppt/ (루트는 `./web/`으로 이동)

![포커스 뷰](screenshots/01-focus.png)

## 무엇이 되나

- **포커스 뷰** — 슬라이드 하나를 크게 띄워 정밀 편집. 줌(휠/버튼), Space+드래그 패닝,
  스마트 스냅 가이드, 픽셀 단위 이동·리사이즈·회전, 인라인 텍스트 편집.
- **그리드 뷰** (`G`) — 모든 슬라이드가 아트보드처럼 펼쳐짐. **여기서도 요소를 직접 선택**하고
  슬라이드 A에서 B로 드래그 이동, `Alt+드래그` 또는 `Ctrl+C · Ctrl+V`로 즉시 복제.
- **인스펙터** — X/Y/W/H, 회전, 투명도, 채우기/테두리(색·두께), 모서리 둥글기,
  폰트·크기·굵기·정렬·색, 좌/중/우·상/중/하 정렬, 앞/뒤 순서.
- **레이어 트리** — 선택, 가시성, 잠금, 순서(앞으로/뒤로).
- **발표 모드** — 전체화면 쇼, `←` `→` 이동, `ESC` 종료.
- **저장** — `.json` 저장/불러오기, `localStorage` 자동 저장(새로고침해도 유지).
- **내보내기** — `PptxGenJS`로 **편집 가능한 네이티브 객체**가 담긴 `.pptx` 생성
  (텍스트 상자, 사각형/원/선 도형, 이미지, 배경색, 16:9 / 4:3 슬라이드 크기, 회전·투명도·폰트까지 매핑).

## 실행

정적 파일이라 아무 정적 서버로 띄우면 됩니다. (ES 모듈·fetch를 쓰지 않아 `file://`로도 대부분 동작하지만,
`localStorage`와 다운로드를 위해 로컬 서버를 권장합니다.)

```bash
cd figdeck
python3 serve.py            # → http://localhost:8000  (web/ 서빙)
# 또는
python3 -m http.server 8000 --directory web
# → http://localhost:8000
```

`web/vendor/pptxgen.bundle.js` (PptxGenJS 3.12.0, 477KB)가 저장소에 들어 있어 **오프라인에서도** 내보내기가 됩니다.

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
| `O` | 원 | `Ctrl/⌘ + D` | 복제 |
| `L` | 선/화살표 | `Ctrl/⌘ + C` / `V` | 복사 / 붙여넣기 |
| `T` | 텍스트 | `Delete` / `Backspace` | 삭제 |
| `G` | 포커스 ↔ 그리드 | `←↑→↓` | 1px 이동 (`Shift` 10px) |
| `P` | 발표 모드 | `Ctrl/⌘ + 0` / `=` / `-` | 화면 맞춤 / 확대 / 축소 |
| `Space + 드래그` | 패닝 | `Enter` | 선택한 텍스트 편집 |
| `Alt + 드래그` | 드래그 복제 | `ESC` | 선택 해제 / 편집 종료 / 발표 종료 |

더블클릭으로도 텍스트를 편집할 수 있습니다.

## 검증

```bash
# 1) E2E — 실제 크로미움으로 UI 조작 (27 케이스)
python3 tests/test_e2e.py

# 2) 내보내기 검증 — 실제 다운로드 → OOXML/python-pptx로 파일 내부 확인
python3 tests/test_export.py

# 3) 임의의 .pptx 파일 구조 검사
python3 tests/verify_pptx.py tests/out/verify-16x9.pptx --slides 3 --text "검증 텍스트" --pictures 1
```

E2E는 `PLAYWRIGHT_BROWSERS_PATH`/`LD_LIBRARY_PATH` 로 크로미움을 찾습니다(이 환경 기준):

```bash
PLAYWRIGHT_BROWSERS_PATH=/workspace/.playwright \
LD_LIBRARY_PATH=/workspace/libextract/usr/lib/x86_64-linux-gnu:/workspace/libextract/lib/x86_64-linux-gnu \
python3 tests/test_e2e.py
```

## 구조

```
figdeck/                  # 저장소 이름은 xynxppt
├─ index.html             # 루트 — ./web/으로 바로 이동 (GitHub Pages 엔트리)
├─ serve.py               # 로컬 서버 (web/ 서빙, 캐시 없음)
├─ sample-deck.pptx      # 데모 덱을 실제로 내보낸 결과물
├─ web/
│  ├─ index.html          # 툴바 · 사이드바 · 인스펙터 · 발표 오버레이 마크업
│  ├─ css/app.css         # 다크 툴 톤 디자인 시스템
│  ├─ js/util.js          # 헬퍼, 커스텀 SVG 아이콘, 토스트
│  ├─ js/model.js         # 문서 모델 · 선택 상태 · undo/redo · 자동 저장
│  ├─ js/view.js          # 포커스/그리드 렌더러, 썸네일, 레이어, 줌
│  ├─ js/interact.js      # 포인터 상태머신: 선택/이동/리사이즈/회전/생성/스냅/편집
│  ├─ js/inspector.js     # 인스펙터 바인딩, 정렬 도구
│  ├─ js/exporter.js      # PptxGenJS 매핑, JSON 저장/불러오기
│  ├─ js/app.js           # 툴바·단축키·발표 모드·부트스트랩 (window.FigDeck API)
│  └─ vendor/pptxgen.bundle.js
├─ tests/                 # E2E, 내보내기 검증, PPTX 구조 검사
├─ screenshots/
└─ docs/PRD.md, docs/ARCHITECTURE.md
```

## 설계 메모

- 다른 프로젝트 코드를 재사용하지 않고 이 문서용으로 새로 작성했습니다(의존성은 PptxGenJS 하나).
- 렌더링은 DOM 기반입니다. 캔버스 대신 DOM을 쓰면 텍스트 편집·접근성·스냅 계산을 브라우저에 맡기면서도
  `transform: scale()`로 무손실 확대가 가능합니다.
- 좌표는 슬라이드 픽셀(16:9 = 1280×720, 4:3 = 960×720)로 저장하고, 내보낼 때 `px / 96 = inch`,
  `px × 0.75 = pt` 로 변환합니다. 그래서 PowerPoint에서 위치·크기·글자 크기가 정확히 맞습니다.

## 알려진 한계

- 애니메이션/전환, 표, 차트, 그룹은 지원하지 않습니다(요소 단위 편집에 집중).
- 도형 안의 텍스트는 요소 하나로 취급합니다(도형 + 텍스트 오버레이로 저장).
- 회전된 요소의 리사이즈는 축 정렬 기준으로 계산합니다(피그마와 동일한 단순화).
