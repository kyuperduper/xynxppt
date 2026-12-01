# XynxPPT PRD

## 1. 한 줄 정의

브라우저에서 피그마의 조작감으로 슬라이드를 만들고, 결과물은 PowerPoint에서 그대로 편집 가능한
네이티브 `.pptx`로 내보내는 웹 에디터.

## 2. 문제

- 웹 슬라이드 도구는 대부분 결과물을 **이미지/PDF**로 내보낸다. 받은 사람이 글자 하나 못 고친다.
- PowerPoint는 정밀한 레이아웃 편집(스냅, 픽셀 이동, 다중 슬라이드 일괄 편집)이 불편하다.
- 디자이너/1인 빌더는 "피그마처럼 그리고, PPT로 넘긴다" 흐름을 원한다.

## 3. 타깃 사용자

- 1인 빌더·소규모 팀: 제안서·피치덱을 빠르게 만들고 고객사에 **편집 가능한** 파일로 전달해야 함.
- 디자이너: Figma 감각으로 슬라이드 레이아웃을 잡고, 최종 산출물은 사내 표준(PPT)로 제출.

## 4. 목표 / 비목표

**목표**
1. 포커스 뷰에서의 정밀 편집 품질(스냅·핸들·회전·인라인 텍스트).
2. 그리드 뷰에서 **슬라이드를 넘나드는 요소 편집** — 기존 도구에 없는 차별점.
3. 내보낸 `.pptx`를 열었을 때 텍스트·도형·이미지가 **실제 객체**로 남아 있을 것.
4. 설치·계정 없이 즉시 시작(정적 파일 + 로컬 번들).

**비목표**
- 실시간 협업, 스마트아트, 애니메이션(전환은 페이드/슬라이드 2종).
- PowerPoint의 100% 기능 재현. "슬라이드 한 장을 정확히 그리는" 범위에 집중.

> 1차 확장에서 **표·차트·그룹·발표자 노트·전환·PDF/PNG·PWA·IndexedDB·Google Drive 백업**을 범위에 넣었습니다(아래 6.7).

## 5. 핵심 시나리오

| # | 시나리오 | 완료 기준 |
|---|---|---|
| S1 | 빈 슬라이드에 제목·카드 3개를 만들고 배색을 바꾼다 | 도형/텍스트 생성, 인스펙터로 색·폰트 변경, Undo로 되돌림 |
| S2 | 커버 슬라이드의 로고 도형을 2번 슬라이드로 옮긴다 | 그리드 뷰에서 드래그 → 원본에서 사라지고 대상 슬라이드 좌표로 이동 |
| S3 | 같은 도형을 여러 슬라이드에 복제한다 | `Alt+드래그` / `Ctrl+C·V` 로 원본 유지 + 사본 생성 |
| S4 | 고객에게 보낼 `.pptx`를 만든다 | 다운로드 파일을 PowerPoint/python-pptx로 열면 텍스트·도형·이미지가 편집 가능 |
| S5 | 회의에서 바로 발표한다 | `P` → 전체화면, `←→` 이동, `ESC` 종료 |

## 6. 기능 요구사항

### 6.1 뷰
- **포커스 뷰**: 선택 슬라이드 1장을 중앙에 표시. 휠/Ctrl+휠 줌(5%~400%), Space+드래그 또는 휠 패닝,
  화면 맞춤 버튼. 선택 요소에 8개 리사이즈 핸들 + 회전 핸들.
- **그리드 뷰**: 2~3열(창 폭에 따라 1~3열) 아트보드 그리드, 현재 슬라이드 강조, 셀 라벨(번호·이름·요소 수).
  모든 요소에 대해 포커스 뷰와 동일한 선택/드래그/리사이즈 동작.
- 전환: 상단 토글 또는 `G`.

### 6.2 요소
- 타입: `rect`, `ellipse`, `line`(화살표 옵션), `text`, `image`.
- 속성: x, y, w, h, rotation(deg), opacity(0~1), fill, stroke, strokeWidth, radius,
  text, fontFamily, fontSize, fontWeight, align, valign, color, lineHeight, src, arrow, locked, visible.
- 생성: 도구 선택 후 드래그(클릭만 하면 기본 크기). 텍스트는 생성 직후 인라인 편집.
- 편집: 더블클릭 인라인 편집, 인스펙터 입력, 드래그 이동, 핸들 리사이즈(Shift=비율 유지),
  회전(Shift=15° 스냅), 화살표 1px/10px 이동.
- 정렬: 요소 1개면 슬라이드 기준, 여러 개면 선택 영역 기준으로 좌/중/우/상/중/하.
- 순서: 맨 앞/맨 뒤, 레이어 트리에서 순서 확인.

### 6.3 스냅
- 이동/생성/리사이즈 시 다른 요소의 좌/중/우·상/중/하, 슬라이드 가장자리·중앙에 6px(화면 기준) 이내면 흡착.
- 흡착된 축에 핑크 가이드 라인 표시.

### 6.4 슬라이드
- 추가/복제/삭제/순서 이동, 배경색, 16:9(1280×720) ↔ 4:3(960×720) 전환(요소 x·w 비례 스케일).
- 썸네일 리스트에서 클릭으로 이동.

### 6.5 저장/내보내기
- JSON: 전체 문서 저장(다운로드) 및 불러오기(파일 선택). 상단 **열기 · 불러오기 · 저장** 라벨 버튼과
  `Ctrl+O`(.pptx 열기) / `Ctrl+S`(JSON 저장) 단축키로 바로 실행됩니다(입력창 포커스 중에는 동작하지 않음).
- Drive 모달: **“Google로 로그인”** 버튼이 전면, Client ID 입력·발급 안내는 “고급 설정” details 안에 접힘.
  `gdrive.js`의 `DEFAULT_CLIENT_ID`를 채워 두면 사용자 입력 없이 바로 로그인됩니다.
- 자동 저장: 변경 시 350ms 디바운스로 **IndexedDB**(`xynxppt-db`)에 저장. 예전 `localStorage`(`figdeck.doc.v1`) 문서는
  첫 실행에서 자동 마이그레이션.
- Google Drive: `.json`(+옵션 `.pptx`)을 `XynxPPT Backups` 폴더에 업로드, 목록에서 복원.
- Google Slides: 현재 덱을 `.pptx`로 변환 업로드(`mimeType: application/vnd.google-apps.presentation`)하고 `webViewLink`로 열기,
  Drive 프레젠테이션을 `export?mimeType=…presentationml.presentation`으로 받아 **새로 열기 / 현재 덱에 병합**.
  스코프는 `drive.file`(기본) 또는 `drive.readonly`(Drive 전체 Slides 목록), 모달에 범위를 명시.
- PowerPoint 앱으로 열기: 내보내기 메뉴 → 로컬 브리지(`local/server.py` `POST /open-pptx`) → 로컬 저장 후 OS 기본 앱 실행.
- PWA `file_handlers`: `.pptx`·`.json`·`.figdeck.json`을 설치한 앱으로 열면 `launchQueue`가 받아 자동 로드.
- PPTX: 16:9는 13.333×7.5in, 4:3은 10×7.5in. 아래 매핑 표 참고.

| 앱 | PPTX |
|---|---|
| x, y, w, h (px) | inch = px / 96 |
| fontSize (px) | pt = px × 0.75 |
| fill + opacity | solidFill + `<a:alpha val=(opacity×100000)>` |
| radius | `roundRect` + `rectRadius` |
| rotation | `rot` (도) |
| line + arrow | `line` 프리셋 + `tailEnd type="triangle"` |
| image dataURL | `<p:pic>` + media 파트 |

### 6.6 발표 모드
- 전체화면 오버레이(가능하면 Fullscreen API), 슬라이드 자동 스케일, 카운터, `←/→/Space/PageUp/Down`, `ESC`.
- 슬라이드별 전환(none/fade/slide)을 CSS 애니메이션으로 재생, `N`으로 발표자 노트 오버레이.

### 6.7 1차 패리티 확장 (PowerPoint · Figma Slides 대응)

| 영역 | 요구사항 | 완료 기준 |
|---|---|---|
| 그룹 | `Ctrl+G`/`Ctrl+Shift+G`, 그룹 이동·리사이즈·회전·복제·삭제, 그리드 슬라이드 간 드래그/복제 | `.pptx`에 `<p:grpSp>` + 자식 좌표 보존 |
| 다중 선택 | 바운딩 박스 일괄 이동·리사이즈, 정렬/간격 균등 | 두 요소를 한 핸들로 동시 스케일 |
| 도형 | 삼각형·다이아몬드·별, 그라데이션(2색·각도), 드롭 섀도 | `<a:gradFill>`, `<a:outerShdw>` |
| 텍스트 | 줄간격·자간·글머리, 도형 안 텍스트 | `lineSpacing`/`charSpacing`/`buChar`, 도형 텍스트 |
| 표 | 행/열 추가·삭제, 셀 더블클릭 편집, 머리글·셀 채우기·테두리 | 네이티브 `<a:tbl>` + python-pptx `TABLE` |
| 차트 | 막대/꺾은선/원형, 라벨·값 편집, SVG 미리보기 | 네이티브 `<c:chart>` |
| 노트 | 포커스 뷰 접이식 노트, 발표 모드 노출 | `notesSlide` + 텍스트 |
| 레이아웃 | 빈/제목+부제/제목+본문/2단 비교/표+요약/차트 6종 | 프리셋이 실제 요소를 생성 |
| 이미지 | 클립보드 PNG/JPEG 붙여넣기, SVG 파일 삽입 | `Ctrl+V`로 즉시 삽입 |
| PNG/PDF | 현재/전체 PNG, 전체 PDF(16:9·4:3 페이지) | 다운로드 파일이 유효한 PNG·PDF |
| PWA | manifest·서비스 워커·아이콘, 오프라인 앱 셸 | 오프라인에서 앱 실행, 번들 캐시 |
| 저장 | IndexedDB(`xynxppt-db`), localStorage v1 자동 마이그레이션 | 6MB 문서도 저장·복원 |
| 백업 | GIS + Drive v3 `drive.file`, `XynxPPT Backups` 폴더 업로드/복원 | 백업 목록에서 복원 성공 |
| Slides | 변환 업로드(`application/vnd.google-apps.presentation`) + `webViewLink`, `export` 다운로드 | 링크로 열기, 받은 슬라이드가 그대로 복원 |
| 로컬 열기 | `POST /open-pptx` → `--open-dir` 저장 → `open`/`os.startfile`/`xdg-open` | 저장된 `.pptx`가 zip 구조 검증 통과 |

## 7. 비기능 요구사항

- **오프라인**: CDN 의존 없음(폰트는 시스템 폰트, PptxGenJS는 로컬 번들). 서비스 워커가 앱 셸을 캐시해 재방문/오프라인 실행을 보장.
- **용량**: 대용량 이미지가 들어간 문서도 저장 가능해야 함 → localStorage 5MB 한계 대신 IndexedDB 사용.
- **성능**: 3~20장 규모에서 드래그 중 프레임 드랍 없이 동작(드래그 중에는 DOM 스타일만 갱신).
- **안전성**: 모든 상태 변경은 undo 스택을 거치며, 파괴적 동작(삭제)도 복구 가능.
- **접근성**: 모든 버튼에 `title`, 인스펙터 입력에 라벨, `data-testid`로 자동화 가능.

## 8. 성공 지표

- E2E 53/53 통과(그중 `.pptx` Import 6 + MCP 덱 호환 1), 내보내기 검증·MCP 테스트 100% 통과(구조·좌표·색·회전·폰트·이미지·표·차트·그룹·노트).
- 새 사용자가 첫 슬라이드를 1분 안에 만들고 `.pptx`를 받을 수 있음(데모 덱 + 단축키 안내로 확인).

## 9. 2차 확장 (완료)

- **`.pptx` Import** — 기존 발표자료를 브라우저에서 열어 편집(툴바·드래그&드롭). 슬라이드 크기·배경·도형·텍스트 서식·
  이미지·표·차트·그룹·노트 복원, 오프라인용 JSZip 로컬 번들. XynxPPT 산출물과 python-pptx 외부 파일 모두 라운드트립 검증.
- **MCP 서버** — `local/mcp_server.py`(stdio)·`local/server.py`(HTTP `POST /mcp`, 4790)에 도구 12종.
  `.figdeck.json`을 읽고 쓰며 `export_pptx`가 실제 네이티브 `.pptx`를 만든다.

## 10. 후속 (3차)

열 너비 조절, 부분 서식(문단 일부 글자), 애니메이션, 협업 댓글, Import 시 마스터/테마 스타일 상속.
