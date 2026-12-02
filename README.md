# XynxPPT

피그마처럼 조작하고, 결과물은 **네이티브 `.pptx`** 로 나오는 웹 슬라이드 에디터.
**기존 `.pptx`도 브라우저로 그대로 불러와** 고칠 수 있고, **고치지 않은 장은 원본 OOXML 그대로** 다시 나갑니다
(SmartArt·차트·레이아웃 장식·그림이 사라지지 않음). **MCP 서버**로 Claude Code·Cursor 같은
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

**피그마식 조작 (3차 확장)**
- **우클릭 컨텍스트 메뉴** — 요소·다중 선택·빈 캔버스·레이어 행·슬라이드 썸네일·컴포넌트 패널 어디서나.
  잘라내기/복사/붙여넣기/스타일 복사·붙여넣기(`Ctrl+Alt+C·V`)/복제/삭제, 앞뒤 순서(`]` `[` `Ctrl+]` `Ctrl+[`),
  그룹·프레임·컴포넌트, 정렬 서브메뉴(6방향 + 간격 균등), 잠금·숨김(`Ctrl+Shift+L·H`).
  커스텀 SVG 아이콘 + 우측 정렬 단축키 배지, 뷰포트 가장자리에서 자동 반전·클램핑.
- **프레임** — 선택을 감싸는 피그마식 컨테이너(`Ctrl+Alt+G`, 툴바 `F`). 배경 채우기·테두리·모서리·**내용 자르기**,
  프레임을 옮기면 자식이 함께 이동, 레이어 트리에 접이식 계층, `.pptx`에는 **배경 도형 + 자식 객체**가 절대 좌표로 나갑니다.
- **컴포넌트 & 인스턴스** — 요소/그룹/프레임을 마스터로 등록(`Ctrl+Alt+K`)하면 좌측 **컴포넌트 패널**에 쌓이고,
  클릭 한 번으로 현재 슬라이드에 인스턴스를 놓습니다. **마스터의 스타일·크기·텍스트·자식 구조를 고치면
  연결된 모든 인스턴스가 즉시 동기화**됩니다. 인스턴스 분리(Detach)로 독립 객체/그룹 전환,
  마스터로 이동, `.figdeck.json`·IndexedDB·`.pptx`까지 그대로 보존.
- **스타일 복붙** — `Ctrl+Alt+C` / `Ctrl+Alt+V`. 채우기·테두리·모서리·그림자·텍스트 서식·표/차트 스타일만 전송(위치·크기는 유지).
- **개체별 오버라이드 (2.6)** — 마스터의 자식마다 안정적인 `childId`가 붙고, 인스턴스는 자식별 `overrides`(글자·채우기·색·글꼴… )를 따로 보관합니다.
  마스터의 디자인·색·위치·새 자식을 고쳐 전파해도 **인스턴스에서 직접 고친 값은 덮어쓰지 않고** 남습니다.
  캔버스에서 인스턴스를 두 번 클릭하면 그 자리의 글자를 바로 편집하고, 우측 인스펙터 **인스턴스** 섹션에서
  자식별 수정 내역(`수정 N`)과 **되돌리기**(속성 칩 × / 자식 전체)를 볼 수 있습니다. 웹·Python 내보내기 모두 같은 값으로 나갑니다.

**덱 전체 작업 (2.6)**
- **찾기 · 바꾸기** (`Ctrl+H`) — 모든 슬라이드의 텍스트·도형 글자·표 셀·차트 라벨/제목/시리즈·발표자 노트를 검색합니다.
  `N개 일치 · 슬라이드 M장` 요약과 슬라이드별 문맥 미리보기, 체크한 항목만 바꾸기 / 전체 바꾸기.
  전체 바꾸기 직전 **복구 스냅샷**을 남기고, 바꾸기는 한 번의 `tx`라 **`Ctrl+Z` 한 번**으로 통째로 되돌아갑니다.
- **불러오기 보고서** — `.pptx`를 열거나 병합하면 `N장 불러옴 · 확인할 슬라이드 M장` 배너가 뜹니다.
  변환하면서 **단순화**(프리셋 밖 도형 → 사각형)·**건너뜀**(SmartArt·미디어·OLE·AlternateContent)·**근사**(혼합 런 서식·테마 글꼴·3색 이상 그라데이션·병합 셀·다중 시리즈)를
  슬라이드 번호·개체 이름·사유와 함께 모아 보여 주고, 항목을 누르면 그 슬라이드로 즉시 이동합니다.
  열기 메뉴의 **불러오기 보고서**로 마지막 보고서를 다시 열 수 있습니다.
- **슬라이드 자료함** — 상단 자료함 아이콘. Chrome/Edge에서는 **폴더 선택(`showDirectoryPicker`)** 으로 `.pptx`를 자동 스캔하고,
  Safari 등에서는 **파일 선택(다중)** 으로 같은 색인을 만듭니다(UI에 “폴더 단위 자동 스캔은 Chrome/Edge 권장” 안내).
  슬라이드 단위 색인은 IndexedDB의 **별도 스토어**(`library`)에 저장합니다 — `sourceFile`·`slideIndex`·`title`·`searchText`·`hasTable`·`hasChart`·
  `thumbDataUrl`·`modifiedAt`·`tag`(초안/승인/전달)·`groupKey`(+승인본/전달본 지정 시 `sourceDeckBlob` 사본).
  한글 **공백 무시 검색** + 태그/표·차트/버전 필터, 같은·비슷한 슬라이드는 `groupKey`로 묶여 **버전 목록**에서 골라 삽입할 수 있고,
  삽입한 사본에는 `slide.library`(출처 파일·장 번호·버전·그룹) 메타가 남습니다. 이 덱에 넣은 그룹의 **새 승인본**이 생기면 버튼 배지로 알립니다.
  `python3 local/server.py --library-dir <폴더>`로 켜면 브리지 폴더 색인도 함께 검색·삽입됩니다(`POST /library/scan`, `GET /library/search`, `POST /library/slide` — 토큰·출처 가드 동일).

**슬라이드 다중 선택 · 복붙**
- 슬라이드 목록(그리고 그리드 뷰)에서 **`Shift`+클릭 범위 선택, `Ctrl/⌘`+클릭 개별 토글**.
- 선택한 여러 장을 `Ctrl+C` → **시스템 클립보드(JSON 마커) + `localStorage` 공유 버퍼**에 저장되므로
  **다른 탭·창의 XynxPPT에서 `Ctrl+V`로 여러 장 통째로** 붙여넣을 수 있습니다(슬라이드 크기가 다르면 자동 스케일).
- 여러 장 복제(`Ctrl+D`)·삭제(`Delete`), 우클릭 메뉴의 "선택 슬라이드 복사".
- **이미지로 복사**(`Ctrl+Shift+C` 또는 슬라이드 우클릭) — 현재 슬라이드를 **3200×1800 PNG**로 렌더해
  `ClipboardItem`으로 시스템 클립보드에 넣습니다. Word·Notion·메일에 바로 붙여넣기.
- **`.pptx` 병합 Import** — 상단 **열기** 옆 화살표 메뉴에서 **"새로 열기"** 또는 **"현재 덱에 슬라이드 추가"**를 선택.
  병합 모드는 다른 발표자료의 슬라이드를 현재 덱 끝에 이어 붙이고(크기 자동 환산, 노트·컴포넌트까지) 지금 덱은 그대로 둡니다.

**저장·내보내기**
- **상단 파일 그룹** — 아이콘만 있던 열기·저장을 **`열기` · `불러오기` · `저장` 텍스트 라벨**로 상단 왼쪽에 배치.
  `열기`=PowerPoint `.pptx`(`Ctrl+O`), `불러오기`=JSON 프로젝트, `저장`=프로젝트 JSON 파일(`Ctrl+S`),
  열기 옆 화살표 메뉴에 **새로 열기 / 현재 덱에 슬라이드 추가(병합) / JSON 불러오기**. 라벨에 호버하면 단축키까지 보입니다.
  입력창에 커서가 있을 때는 `Ctrl+O`가 파일창을 열지 않습니다.
- **`.pptx` 불러오기 (Import)** — 상단의 **`.pptx 열기`** 또는 창에 파일을 **끌어다 놓으면** 바로 편집합니다.
  OOXML을 직접 읽어 슬라이드 크기(16:9·4:3 자동)·배경색·텍스트 상자·도형(사각형/둥근 사각형/원/삼각형/다이아몬드/별/선·화살표)·
  단색·그라데이션 채우기·테두리·투명도·회전·글머리·정렬·폰트 크기/색·이미지(`ppt/media/*`)·표·차트·그룹·발표자 노트를 복원합니다.
  JSZip은 저장소에 번들되어 있어 **오프라인에서도** 동작합니다(CDN 의존 없음).
- **IndexedDB 자동 저장** (`xynxppt-db`) — 문서와 큰 이미지 data URL을 5MB localStorage 한계 없이 보관.
  예전 `localStorage` 문서는 첫 실행에서 자동으로 옮겨옵니다(마이그레이션).
- **저장 안정화 (2.5)** — 문서에 `docId`·`rev`를 두고 저장 슬롯을 확인한 뒤 씁니다.
  - 상태 배지가 `변경됨 → 저장 중… → 저장됨`을 실제 쓰기 결과대로 보여주고, 실패하면 **`저장 실패 · 미저장`**으로 남깁니다(거짓 “저장됨” 없음).
    실패·충돌 시 **JSON 백업**·**복구 기록**·**새로고침** 버튼이 배지 옆에 뜹니다.
  - 같은 덱을 **두 탭에서 고치면** 먼저 저장한 쪽을 덮어쓰지 않고 **충돌 사본**을 복구 기록에 보존합니다(내 편집을 새 덱으로 떼어내 저장할 수도 있습니다).
  - **읽기 오류**는 “저장된 문서 없음”과 구분합니다. 읽지 못하면 데모 덱으로 덮어쓰지 않고 **다시 읽기 / JSON 열기 / 복구 사본 열기**를 제시하며 저장을 잠급니다.
- **문서 복구 기록** — `PPTX 열기·병합`, `JSON 불러오기`, 충돌 직전 상태를 IndexedDB에 최대 20개 보관.
  상단 열기 메뉴 → **복구 기록 열기**(또는 배지 옆 버튼)에서 목록을 보고 **새 사본으로 복원**하거나 **JSON으로 내려받습니다**.
- **PWA** — `manifest.webmanifest` + 서비스 워커. 앱 셸과 PptxGenJS 번들을 캐시해 **오프라인 실행**.
  활성화 시에는 **자기 앱 캐시(`xynxppt-` / `xynx-studio-shell-` 접두사)만** 지워, 같은 출처의 다른 앱 캐시는 건드리지 않습니다.
- **Google Drive 백업/복원** — GIS(Google Identity Services) + Drive API v3 `drive.file` 스코프.
  모달을 열면 **“Google로 로그인”** 버튼이 맨 앞에 있고, Client ID 입력·발급 안내는
  **“고급 설정: 직접 Client ID 입력”** 안에 접혀 있습니다. `web/js/gdrive.js`의
  **`DEFAULT_CLIENT_ID`** 에 공용 Client ID를 넣어 두면 사용자는 입력 없이 로그인만 누르면 됩니다.
  `XynxPPT Backups` 폴더에 `.json`(+옵션 `.pptx`)을 올리고 목록에서 복원.
- **Google Slides 양방향 연동** — 툴바 Drive 모달에서
  **Google Slides로 내보내기**: 현재 덱을 `.pptx`로 만들어 Drive에 **Google 프레젠테이션으로 변환 업로드**하고
  응답의 `webViewLink`로 **“Google Slides에서 열기 ↗”** 링크를 줍니다(`XynxPPT Slides` 폴더).
  **Google Slides 불러오기**: Drive의 프레젠테이션 목록에서 골라 `export?mimeType=…presentationml.presentation`으로
  `.pptx`를 받아 캔버스로 복원 — **새로 열기** 또는 **현재 덱에 병합**.
  `drive.file`은 앱이 만든 파일만 보이므로, Drive 전체 Slides를 보려면 모달의 **“Drive 전체 Slides 보기”**를 켜고
  다시 연결합니다(그때 `drive.readonly` 읽기 전용이 함께 승인됩니다 — 범위 안내는 모달에 표시).
- **PowerPoint 앱으로 바로 열기 (로컬)** — 내보내기 메뉴의 **“PowerPoint 앱으로 열기 (로컬)”**.
  같은 컴퓨터에서 `python3 local/server.py`(기본 `localhost:4790`)를 켜 두면 덱을 `.pptx`로 만들어
  `POST /open-pptx`로 보내고, 로컬 폴더(`local/opened`, `--open-dir`로 변경)에 저장한 뒤 OS 기본 앱
  (macOS `open` / Windows `os.startfile` / Linux `xdg-open`)으로 PowerPoint를 실행합니다.
  브리지가 없으면 실행 명령을 안내하는 모달이 뜹니다(테스트·헤드리스는 `XYNXPPT_NO_LAUNCH=1`로 저장만).
  같은 브리지가 **한 장 왕복 편집**도 맡습니다 — `POST /edit-slide`, `GET /edit-slide/<id>/status`·`/file`,
  `DELETE /edit-slide/<id>` (임시 세션은 `<root>/edit-sessions/<id>/`, `--edit-dir`로 변경, 8개·24시간까지).
  - **연결 토큰** — 서버를 켜면 콘솔에 `token: …`이 출력됩니다. 그 값을 웹 앱의 브리지 창에 한 번 붙여넣으면
    `POST /open-pptx`·`POST /mcp` 같은 쓰기·실행 요청의 `X-Xynx-Token` 헤더로 전송됩니다(브라우저에만 저장).
    `--token` 또는 `XYNX_BRIDGE_TOKEN`으로 고정할 수 있습니다.
  - **허용 출처** — CORS는 `http://localhost:*`·`http://127.0.0.1:*`, `https://kyuperduper.github.io`,
    `https://*.pages.dev` 만 허용합니다(그 외 출처는 preflight 403). 추가 출처는 `XYNX_ALLOWED_ORIGINS`(쉼표 구분)로 넣습니다.
- **파일 연결(PWA `file_handlers`)** — 설치한 앱에서 `.pptx`·`.json`·`.figdeck.json`을 더블클릭하면
  `launchQueue`로 그 파일을 받아 바로 엽니다.
- **내보내기** — `.pptx`(네이티브 객체), **PNG**(현재 슬라이드 2배 해상도 / 전체 zip), **PDF**(전체 슬라이드, 16:9·4:3 페이지),
  `.json`(원본). 모두 브라우저에서 생성됩니다.
- **원본 보존 패스스루 (2.7)** — `.pptx`를 열어 몇 장만 고쳐 내보내면, **건드리지 않은 장은 원본 슬라이드 XML·관계·
  레이아웃·마스터·테마·SmartArt(dgm)·차트·미디어·노트가 바이트 그대로** 나갑니다. 순서를 바꾸거나 다른 장을 지워도
  미수정 장은 그대로이고, 고친 장·새로 만든 장만 다시 그립니다. 내보내기 전에 **`원본 보존 N장 · 새로 생성 M장`**
  안내가 뜨고, 필요하면 내보내기 메뉴의 **전체 새로 생성**으로 패스스루를 끌 수 있습니다.
- **한 장만 PowerPoint에서 왕복 편집 (2.8)** — 슬라이드 우클릭 메뉴(또는 슬라이드 바의 PowerPoint 버튼)에
  **PowerPoint에서 이 슬라이드 편집** · **이 슬라이드만 .pptx 내보내기** · **이 슬라이드 교체 (.pptx)**.
  - **1장 내보내기** — 그 장만 1장짜리 `.pptx`로 만듭니다. 원본 패스스루가 살아 있는 장이면
    **원본 OOXML(SmartArt·차트·레이아웃·마스터·미디어·노트) 그대로**, 웹에서 고친 장이면 PptxGenJS로 다시 그립니다.
  - **1장 교체** — 수정된 `.pptx`의 **첫 장**을 이 슬라이드로 가져와 모델(개체·배경·노트·전환)을 갱신하고,
    동시에 새 원본 아카이브를 그 장의 `passthrough`로 묶어 **미수정** 상태로 둡니다. 그래서 이후 전체 덱을 내보내도
    PowerPoint에서 고친 SmartArt·서식·애니메이션이 **원본 XML째로** 보존됩니다. `Ctrl+Z` 한 번으로 통째로 되돌아갑니다.
    비율이 다른 파일(예: 4:3 덱에 16:9)은 좌표가 어긋나므로 그대로 넣지 않고 알립니다.
  - **로컬 브리지 왕복** — `python3 local/server.py`가 켜져 있으면 **편집 시작 → PowerPoint 저장(Ctrl+S) 감지 → 자동 반영**까지 원클릭:
    `POST /edit-slide`(임시 세션 + 앱 실행) → `GET /edit-slide/<id>/status`(mtime·SHA-256 변화, 쓰는 중이면 `writing`)
    → `GET …/file` → `DELETE …/<id>`. 상태 모달·배지에 `저장 대기 중 · 저장 중… · 저장 중 감지 · 반영 완료`가 뜨고
    **지금 가져오기**·**취소**를 둘 수 있으며, 모달을 닫아도 배지에서 다시 열 수 있습니다.
    1장 교체는 슬라이드 썸네일에 `.pptx`를 **떨어뜨려도** 됩니다.

| 슬라이드 우클릭 — PowerPoint 왕복 | 편집 상태 모달 (저장 감지) |
|---|---|
| ![슬라이드 우클릭 메뉴](screenshots/20-slide-pptx-menu.png) | ![편집 상태 모달](screenshots/21-slide-pptx-edit.png) |

_슬라이드 한 장만 `.pptx`로 내보내 PowerPoint에서 고친 뒤, 저장하면 그 장만 자동으로 다시 가져옵니다._

| 표 | 차트 |
|---|---|
| ![표](screenshots/06-table.png) | ![차트](screenshots/07-chart.png) |

| 그룹 + 발표자 노트 | Google Drive 백업 |
|---|---|
| ![그룹·노트](screenshots/08-group-notes.png) | ![드라이브](screenshots/09-drive.png) |

![Google Slides 양방향 연동](screenshots/14-google-slides-sync.png)

_덱을 Google Slides로 변환해 올리고(링크로 바로 열기), Drive의 프레젠테이션을 `.pptx`로 받아 새로 열거나 지금 덱에 병합합니다._

![상단 파일 메뉴](screenshots/15-file-menu-ui.png)

_상단 왼쪽 **열기 · 불러오기 · 저장** — 열기 화살표 메뉴에서 새로 열기, `.pptx` 병합, JSON 불러오기까지.
`Ctrl+O` / `Ctrl+S` 단축키가 버튼과 메뉴에 함께 표시됩니다._

![.pptx 불러오기](screenshots/11-pptx-import.png)

_기존 발표자료를 그대로 불러와 편집합니다 — 슬라이드·도형·텍스트·배경·발표자 노트까지 복원._

| 우클릭 컨텍스트 메뉴 | 프레임 · 컴포넌트 |
|---|---|
| ![컨텍스트 메뉴](screenshots/12-context-menu.png) | ![프레임·컴포넌트](screenshots/13-components-frame.png) |

_요소를 우클릭하면 피그마와 같은 편집 메뉴가 뜹니다. 오른쪽은 카드 하나를 프레임 컴포넌트로 등록하고
인스턴스 두 장을 놓은 화면 — 마스터를 고치면 두 인스턴스가 함께 바뀝니다._

| 불러오기 보고서 | 인스턴스 개별 수정 |
|---|---|
| ![불러오기 보고서](screenshots/16-import-report.png) | ![인스턴스 오버라이드](screenshots/19-instance-overrides.png) |

_.pptx를 열면 무엇이 단순화·근사·건너뛰었는지 슬라이드별로 모아 보여 주고(항목 클릭 → 그 슬라이드로), 인스턴스는 자식별로 고친 글자·색만
`수정` 배지로 표시해 마스터를 고쳐도 그대로 남깁니다._

| 찾기 · 바꾸기 | 슬라이드 자료함 |
|---|---|
| ![찾기·바꾸기](screenshots/18-find-replace.png) | ![자료함](screenshots/17-library.png) |

_`Ctrl+H` 덱 전체 찾기·바꾸기 — 표·차트·발표자 노트까지 문맥과 함께 보여 주고, 체크한 항목만 또는 전체를 바꿉니다.
오른쪽은 폴더 스캔으로 만든 자료함 — 같은 슬라이드의 버전을 묶어 보여 주고 클릭 한 번으로 사본을 넣습니다._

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

같은 서버가 **로컬 PowerPoint 브리지**도 합니다 — 웹 에디터의 “PowerPoint 앱으로 열기 (로컬)”이
`POST /open-pptx`로 `.pptx`를 보내면 `local/opened`(또는 `--open-dir`)에 저장하고 OS 기본 앱으로 엽니다.

```bash
python3 local/server.py --open-dir ~/Downloads     # 저장 위치 지정
XYNXPPT_NO_LAUNCH=1 python3 local/server.py       # 저장만 (헤드리스·테스트)
# 기동하면 브리지 연결 토큰이 콘솔에 출력됩니다 — 웹 앱 브리지 창에 한 번 붙여넣으세요
curl -s -X POST localhost:4790/open-pptx \
  -H "X-Xynx-Token: $XYNX_BRIDGE_TOKEN" \
  -H 'Content-Type: application/octet-stream' --data-binary @deck.pptx
```

**Claude Code 등록**

```bash
# stdio
claude mcp add xynxppt -- python3 /path/to/xynxppt/local/mcp_server.py --root /path/to/decks

# HTTP (브리지는 연결 토큰을 요구합니다 — 서버 콘솔에 출력된 값)
claude mcp add --transport http xynxppt http://localhost:4790/mcp \
  --header "X-Xynx-Token: <token>"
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

## 데스크톱 앱 (Electron)

웹 앱을 그대로 담은 데스크톱 창입니다. **Python 브리지를 따로 띄우거나 연결 토큰을 입력할 필요가 없습니다** —
Electron 메인 프로세스가 같은 출처(`http://127.0.0.1:<port>`)에 내장 브리지를 열고 `web/`을 그대로 서빙합니다.

| 기능 | 웹 단독 | 데스크톱 앱 |
|---|---|---|
| PowerPoint에서 이 슬라이드 편집(왕복) | `python3 local/server.py` + 토큰 | 앱 내장 (임시 세션 → PowerPoint → 저장 감지 → 자동 반영) |
| PowerPoint로 바로 열기 | `POST /open-pptx` | 앱 내장 (앱 데이터 폴더의 `opened/`에 저장 후 실행) |
| 로컬 폴더 자료함 스캔·검색·삽입 | `--library-dir` | 앱 내장 (메뉴에서 폴더 선택, OOXML 텍스트 색인) |
| `.pptx` / `.figdeck.json` 더블클릭 | PWA `file_handlers` | OS 파일 연결 (`argv` · `open-file` · 두 번째 실행) |

**실행** (Node 20+)

```bash
cd desktop
npm install        # Electron + electron-builder
npm start          # web/ → desktop/web 동기화 후 앱 실행
```

첫 실행 때 앱 데이터 폴더(`~/Library/Application Support/XynxPPT`, `%APPDATA%\XynxPPT`, `~/.config/XynxPPT`)에
`library/`(자료함 기본 폴더) · `opened/` · `edit-sessions/`를 만듭니다. 내 폴더를 자료함으로 쓰려면
**파일 > 자료함 폴더 선택…** 을 고르면 됩니다(하위 폴더까지, `~$`·숨김 폴더는 건너뜀).

**자체 점검** — 창을 띄우고 내장 브리지 연결까지 확인한 뒤 결과를 JSON으로 찍습니다.

```bash
cd desktop && npx electron . --selftest     # 패키징된 앱은: XynxPPT --selftest
```

**빌드**

```bash
cd desktop
npm run dist:mac   # dist/*.dmg · *.zip (x64 + arm64)
npm run dist:win   # dist/*.exe (NSIS 설치본 + portable)
npm run dist       # 현재 OS
```

서명 인증서가 없으면 unsigned로 나옵니다 — macOS Gatekeeper·Windows SmartScreen 경고를 한 번 넘겨야 합니다.
파일 연결(`.pptx`, `.figdeck.json`)·아이콘·앱 ID는 `desktop/package.json`의 `build`에 있습니다.

**GitHub Actions** — `.github/workflows/desktop-build.yml`

- 태그를 밀면(`git tag v2.8.0 && git push origin v2.8.0`) macOS(.dmg/.zip)와 Windows(.exe)를 빌드해
  **아티팩트와 GitHub Release**에 올립니다.
- Actions 탭에서 **Run workflow**(workflow_dispatch)로 같은 빌드를 수동 실행할 수 있습니다.
- 빌드 전에 Node 테스트(`npm test`)를 돌리고, macOS 러너에서는 실제 Electron 창 스모크까지 확인합니다.

**검증**

```bash
cd desktop && npm test            # 내장 브리지 라우트 · 자료함 색인 · 경로 안전 (node --test)
npx electron test/smoke-main.js   # 실제 창: 브리지 연결 · 자료함 · 바로 열기 · 한 장 왕복 · OS 파일 열기
```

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

**Cloudflare Pages (도메인 루트 서빙)** — 빌드 명령 없이 **Build output directory = `web`** 으로 지정하면
`web/`이 `/`로 바로 서빙됩니다. `web/` 안의 모든 경로가 상대 경로라 이 배치에서도 그대로 동작하며,
`_headers`·`_redirects`는 필요 없습니다(Cloudflare 기본값이 `Cache-Control: public, max-age=0, must-revalidate`,
`X-Content-Type-Options: nosniff`, 올바른 `Content-Type`을 이미 줍니다).

다만 Cloudflare Pages는 `/index.html` 요청을 **308로 `/`로 리다이렉트**합니다. 그래서 매니페스트의
`start_url`·`shortcuts[].url`·`file_handlers.action`은 `./index.html` 대신 **`./`**(디렉터리 인덱스)를 쓰고,
서비스 워커는 셸 목록에 `./index.html`을 넣지 않으며 **리다이렉트된 응답은 캐시에 넣지 않습니다**.
리다이렉트 응답이 캐시에 들어가면 탐색 요청에 그대로 돌려주면서 `net::ERR_FAILED`로 앱이 열리지 않습니다
(설치형 앱 시작 경로·바로가기·파일 연결이 모두 여기로 옵니다). `tests/test_cf_pages.py`가 이 동작을
Cloudflare처럼 흉내 낸 서버로 회귀 검사합니다.

Google Drive 연동을 쓰려면 OAuth 클라이언트의 **승인된 JavaScript 원본**에 배포 도메인
(`https://<프로젝트>.pages.dev` 또는 연결한 사용자 도메인)도 추가해야 합니다.

## 단축키

| 키 | 동작 | 키 | 동작 |
|---|---|---|---|
| `V` | 선택 도구 | `Ctrl/⌘ + Z` | 실행 취소 |
| `R` | 사각형 | `Ctrl/⌘ + Y` / `⇧⌘Z` | 다시 실행 |
| `O` | 원 | `Ctrl/⌘ + G` | 그룹 |
| `L` | 선/화살표 | `Ctrl/⌘ + ⇧ + G` | 그룹 해제 |
| `T` | 텍스트 | `Ctrl/⌘ + D` | 복제 |
| `B` | 표 | `Ctrl/⌘ + C` / `V` | 요소 복사 / 붙여넣기(이미지 포함) |
| `C` | 차트 | `Ctrl/⌘ + S` | 지금 저장 |
|  |  | `Ctrl/⌘ + H` | 덱 전체 찾기·바꾸기 |
| `F` | 프레임 | `Delete` / `Backspace` | 삭제 |
| `G` | 포커스 ↔ 그리드 | `Ctrl/⌘ + X` / `C` / `V` | 잘라내기 / 복사 / 붙여넣기 |
| `]` `[` | 맨 앞 / 맨 뒤로 | `Ctrl/⌘ + ]` `[` | 한 단계 앞 / 뒤로 |
|  |  | `Ctrl/⌘ + Alt + C` / `V` | 스타일 복사 / 붙여넣기 |
|  |  | `Ctrl/⌘ + Alt + G` / `K` | 프레임으로 감싸기 / 컴포넌트 등록 |
|  |  | `Ctrl/⌘ + ⇧ + L` / `H` | 잠금 / 숨기기 |
|  |  | `Ctrl/⌘ + ⇧ + C` | 슬라이드를 PNG로 복사 |
| `P` | 발표 모드 | `←↑→↓` | 1px 이동 (`Shift` 10px) |
| `N` | 발표자 노트 | `Ctrl/⌘ + 0` / `=` / `-` | 화면 맞춤 / 확대 / 축소 |
| `Space + 드래그` | 패닝 | `Enter` | 선택한 텍스트 편집 |
| `Alt + 드래그` | 드래그 복제 | `ESC` | 선택 해제 / 편집 종료 / 발표 종료 |

더블클릭으로 텍스트(도형 안 텍스트 포함)와 표 셀을 편집합니다.
슬라이드 목록에서 `Shift`+클릭·`Ctrl/⌘`+클릭으로 여러 장을 고른 뒤 `Ctrl+C`·`Ctrl+D`·`Delete`를 쓰면
슬라이드 단위로 동작합니다(요소가 선택돼 있으면 요소가 우선).

## 검증

```bash
./tests/run_all.sh            # E2E 84 + 루트 서빙(Cloudflare) + 내보내기·원본 패스스루·한 장 왕복 검증 + MCP·브리지·자료함 테스트 전부
python3 tests/test_e2e.py     # E2E만 (84 케이스 — 저장 안정화·복구 6, 보고서·찾기·오버라이드·자료함 4 포함)
python3 tests/test_cf_pages.py # Cloudflare Pages 루트 서빙 회귀 (308 리다이렉트 · PWA 시작 경로 · SW 캐시)
python3 tests/test_export.py  # 다운로드 → OOXML/python-pptx 내부 검증 (frame·instance 웹/Python 패리티)
python3 tests/test_passthrough.py  # 3차: 미수정 슬라이드 원본 OOXML 패스스루 (SmartArt·노트·레이아웃·순서·무결성)
python3 tests/test_slide_bridge.py # 한 장 왕복 브리지 라우트 (토큰·출처 · 저장 감지 · DELETE · 세션 상한)
python3 tests/test_slide_io.py     # 1장 추출 → 교체 → 전체 덱 원본 XML 보존 · Ctrl+Z · 우클릭 메뉴 · 브리지 자동 반영
python3 tests/test_mcp.py     # MCP stdio·HTTP 핸드셰이크 + 도구 12종 + 토큰·CORS + export/import 라운드트립
python3 tests/test_library_bridge.py  # 자료함 브리지 라우트(스캔·검색·슬라이드) + 토큰·출처·경로 탈출
cd desktop && npm test        # 데스크톱 내장 브리지 · 자료함 색인 (Electron 없이 Node 만으로)
python3 tests/make_library_decks.py   # 자료함 테스트용 덱 3개 (같은 제목 2버전 + 차트 덱)
python3 tests/make_report_pptx.py     # 불러오기 보고서 테스트용 덱 (쉐브론·SmartArt·병합 셀·혼합 런)
python3 tests/verify_pptx.py tests/out/verify-parity.pptx --tables 1 --charts 1 --groups 1 \
        --notes "발표자 노트입니다" --text "매출"
python3 tests/make_external_pptx.py        # python-pptx로 만든 '외부' 4:3 덱 (Import 검증용)
python3 tests/make_screenshots.py          # screenshots/ 재생성
```

E2E는 `PLAYWRIGHT_BROWSERS_PATH` / `LD_LIBRARY_PATH` 로 크로미움을 찾습니다.
`tests/run_all.sh`가 이 환경 경로를 자동으로 잡아 줍니다.

검증 항목(2.5 저장 안정화):

- **읽기 오류** — IndexedDB `doc` 읽기를 강제로 실패시켜도 데모 덱이 원본을 덮어쓰지 않고, 정상 재접속에서 원래 문서가 그대로 열림
- **다중 탭 충돌** — A에서 제목, B에서 노트를 고쳐 저장하면 B는 덮어쓰지 않고 충돌 사본을 복구 기록에 남기며, 저장 슬롯에는 A의 편집이 남음
- **저장 실패** — `store.set`이 거부되면 `saved` 이벤트/배지가 나오지 않고 `save-error`·`미저장` 상태와 원클릭 JSON 백업이 나옴
- **복구 스냅샷** — PPTX 열기·JSON 불러오기 직전 스냅샷이 생기고 새 사본으로 복원(복원 전 상태도 다시 스냅샷)
- **서비스 워커 캐시** — 같은 출처의 무관한 캐시가 activate 뒤에도 남고, 이전 셸 캐시는 정리됨
- **frame·instance 패리티** — 같은 덱을 웹(PptxGenJS)과 Python(python-pptx)으로 내보내 자식 텍스트·좌표(≤1px)·배경색이 일치

검증 항목(2.8 한 장 PowerPoint 왕복):

- **1장 추출** — 5장짜리 외부 덱(SmartArt·노트·레이아웃)에서 2번째 장만 내보내면 **1장짜리 유효한 패키지**가 되고,
  그 슬라이드 XML은 원본 `slide2.xml`과 **바이트 단위로 동일**하며 dgm·노트·레이아웃·마스터가 따라옴
- **1장 교체** — PowerPoint가 저장한 것처럼 고친 1장 파일(SmartArt 데이터까지 수정)로 교체하면 모델 글자·노트가 갱신되고,
  새 아카이브가 그 장에 묶여 `미수정`으로 판정됨 → 전체 덱 내보내기에서 그 장은 **고친 원본 XML 그대로**,
  나머지 4장은 처음과 바이트 동일, 바뀐 SmartArt 데이터도 그대로 나감(패키지 무결성 검사 통과)
- **Ctrl+Z** — 교체 한 번이 통째로 되돌아가고, 다시 내보내면 5장 전부 원본 바이트로 돌아감 / `Ctrl+Shift+Z`로 재적용
- **웹에서 고친 장** — 패스스루가 없는 장은 PptxGenJS로 다시 그린 1장으로 나가고 여전히 유효한 패키지
- **우클릭 메뉴** — 세 항목(`PowerPoint에서 이 슬라이드 편집` · `이 슬라이드만 .pptx 내보내기` · `이 슬라이드 교체 (.pptx)`)과
  SVG 아이콘, 메뉴에서 내려온 파일이 실제 1장짜리인지 확인
- **브리지 자동 반영** — `POST /edit-slide`로 세션·모달·배지(`저장만 함`) → 세션 파일을 덮어쓰면 폴링이 `changed`를 감지해
  자동 교체·`반영 완료` 표시·세션 삭제(상태 404)까지. 모달 닫기/취소 동작 포함
- **브리지 라우트** — 토큰·출처 가드(401/403), JSON(base64)·raw 업로드, 저장 전 `changed:false`·`writing` 필드,
  저장 후 `changed:true`·`/file` 바이트 일치·Content-Disposition, 경로 탈출 파일명 정리, zip 아닌 본문 400,
  `DELETE` 두 번 안전, 세션 8개 상한과 오래된 세션 정리
- **비율 불일치** — 4:3 덱에 16:9 1장을 넣으려 하면 이유를 알리고 모델을 건드리지 않음

검증 항목(2.7 원본 패스스루):

- **수정 없이 내보내기** — SmartArt·커스텀 도형·이미지·차트·노트가 든 외부 `.pptx`(5장)를 열고 그대로 내보내면
  모든 슬라이드 XML이 **바이트 단위로 동일**하고, `ppt/diagrams/*`·노트·레이아웃(`LAYOUT-MARK`)·마스터·미디어가 그대로 따라옴
- **1장 수정 · 순서 변경 · 1장 삭제** — 고친 장에만 변경 내용이 들어가고(①), 나머지 장은 원본 XML·SmartArt·커스텀 도형·노트가
  그대로(②), 슬라이드 순서(`sldIdLst`)·`[Content_Types].xml`·모든 관계 Target 이 무결(③, `tests/pptx_integrity.py`)
- **전체 새로 생성 옵션** — 패스스루를 끄면 dgm 파트 없이 4장을 다시 만들고, 그래도 유효한 패키지
- **되돌리기** — 편집·이동·삭제를 모두 되돌리면 5장 전부 다시 미수정으로 판정되어 원본 바이트로 나감
- **새로고침** — IndexedDB 에 보관한 원본(.pptx 바이트)으로 다시 열어도 같은 3장이 원본 그대로
- **Python 경로** — `local/deck.py` 가 패스스루 메타가 붙은 JSON 을 정규화·내보내도 깨지지 않음
- **보관 상한** — 원본은 4개·64MB 까지만 보관하고 오래된 것부터 정리, 정리된 원본을 쓰던 장은 다시 생성되지만
  내보내기는 그대로 성공하고 안내에 `원본 보관 없는 장 N` 이 붙음

검증 항목(2.6 덱 전체 작업):

- **불러오기 보고서** — 쉐브론·SmartArt·병합 셀·혼합 런이 든 `.pptx`를 열면 `2장 불러옴 · 확인할 슬라이드 2장` 배너,
  보고서에 단순화/건너뜀/근사 항목이 사유와 함께 모이고, 항목 클릭으로 해당 슬라이드 이동(모달 닫힘), 다시 열기
- **찾기·바꾸기** — `Ctrl+H` → `6개 일치 · 슬라이드 1장`(텍스트·표 셀·차트 라벨/제목/시리즈·노트), 선택 바꾸기 → 5개,
  전체 바꾸기 → 표·차트·노트까지 반영 + `찾기·바꾸기` 복구 스냅샷, `Ctrl+Z` 한 번으로 전체 바꾸기만 되돌아감
- **인스턴스 오버라이드** — 인스펙터에서 자식 글자·`@self` 채우기 수정 → 마스터 수정 뒤에도 인스턴스 값 유지(나머지는 동기화),
  웹 `.pptx`에 두 값이 함께 나가고, '되돌리기' 칩으로 마스터 기본값 복귀
- **자료함** — 파일 3개(같은 제목 2버전 + 차트) 색인, 디렉터리 핸들 스캔, `분기매출`(공백 무시) 검색, 태그/표/차트 필터,
  버전 목록에서 삽입 + `slide.library` 출처 메타, 승인 태그 시 원본 사본 보관, 새 승인본 배지
- **자료함 브리지** — `--library-dir` 폴더 스캔/검색/슬라이드 JSON, 토큰·출처 가드, `../`·절대 경로 거부
- **오버라이드 내보내기 패리티** — 같은 JSON을 웹·Python으로 내보내 인스턴스 글자·`@self` 채우기가 일치

검증 항목(3차 확장):

- **우클릭 메뉴** — 캔버스/요소/레이어/슬라이드 썸네일에서 메뉴 항목·단축키 배지·SVG 아이콘 확인,
  항목 실행(새 슬라이드·복제·잠금), 가장자리에서 뒤집힘·클램핑, 정렬 서브메뉴로 실제 좌표 정렬
- **잘라내기·모두 선택·스타일 복붙·순서** — `Ctrl+X/V`, `Ctrl+A`, `Ctrl+Alt+C/V`, `]` `[`
- **프레임** — 감싸기(자식 수·로컬 좌표), 프레임 이동 시 자식 동반, 레이어 계층 표시, `F` 도구로 그리기
- **프레임·인스턴스 Export** — `slide2.xml`에서 `fd-<id>-frame`/`-self` 배경 도형과 자식 객체의 **절대 좌표** 확인
- **컴포넌트** — 등록 → 패널 → 인스턴스 → 마스터 수정 시 인스턴스 동기화 → Detach 후 동기화 중단 → JSON 왕복 후 재연결
- **슬라이드 다중 선택** — 목록·그리드에서 Shift 범위/Ctrl 토글, 다중 복제·삭제
- **창 간 복붙** — 페이지 A에서 2장 복사 → 시스템 클립보드 마커·localStorage 버퍼 확인 →
  같은 컨텍스트의 **새 창(페이지 B)** 에서 `Ctrl+V`로 2장 추가, 새 요소 id·선택 상태 확인
- **PNG 클립보드 복사** — `copySlideImage()`가 3200×1800 PNG를 만들고 `navigator.clipboard.read()`로
  `image/png`·PNG 시그니처·크기를 되읽어 확인, `Ctrl+Shift+C` 경로도 확인
- **병합 Import** — 4:3 외부 덱을 병합하면 원본 3장 유지 + 3장 추가, 크기 4:3→16:9 자동 환산(좌표·폭 비교), 노트 유지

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
│  ├─ library.py          # 자료함 브리지 — --library-dir 폴더 .pptx 슬라이드 색인/검색/추출
│  └─ server.py           # MCP HTTP 서버 (POST /mcp, /open-pptx, /library/*, /edit-slide · 기본 포트 4790)
├─ desktop/               # Electron 데스크톱 앱 — web/을 그대로 담고 브리지를 내장
│  ├─ main.js             # 창·메뉴·파일 연결(argv/open-file)·IPC·내장 브리지 기동·--selftest
│  ├─ preload.js          # window.xynxDesktop (bridgeBase·bridgeToken·파일/명령/폴더 IPC)
│  ├─ bridge-core.js      # 내장 HTTP 브리지 (/open-pptx · /edit-slide · /library/* · 정적 서빙)
│  ├─ library-index.js    # .pptx OOXML 색인 (JSZip — 제목·본문·표/차트·노트·슬라이드 크기)
│  ├─ settings.js, web-vendor.js, scripts/sync-web.js
│  ├─ build/icon.png      # 앱 아이콘 (512px)
│  └─ test/               # node --test (브리지·색인) + smoke-main.js (실제 Electron 창 스모크)
├─ .github/workflows/desktop-build.yml  # 태그(v*)·수동 실행 → macOS dmg/zip · Windows exe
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
│  ├─ js/passthrough.js   # 원본 .pptx 아카이브 · 수정 판정(digest) · OOXML 패스스루 병합
│  ├─ js/exporter.js      # PptxGenJS 매핑 + OOXML 후처리(그룹·그라데이션) + 원본 병합 + JSON
│  ├─ js/importer.js      # .pptx → 문서 모델 (JSZip + DOMParser, OOXML 직접 파싱) + 불러오기 보고서 수집
│  ├─ js/report.js        # 불러오기 보고서 배너 · 슬라이드별 상세 모달 · 항목 → 슬라이드 이동
│  ├─ js/find_replace.js  # 덱 전체 찾기·바꾸기 (텍스트·표·차트·노트, 복구 스냅샷 + 단일 Undo)
│  ├─ js/library.js       # 슬라이드 자료함 (폴더/파일 스캔 · IndexedDB 색인 · 검색/버전/삽입 · 브리지 연동)
│  ├─ js/gdrive.js        # GIS 로그인 + Drive v3 백업/복원 + 모달 UI
│  ├─ js/actions.js       # 편집 명령(요소/슬라이드 클립보드·스타일·정렬·프레임·컴포넌트·PNG 복사)
│  ├─ js/components.js    # 컴포넌트 마스터/인스턴스, 실시간 동기화, Detach, 컴포넌트 패널
│  ├─ js/contextmenu.js   # 피그마식 우클릭 메뉴(캔버스·요소·레이어·슬라이드·컴포넌트 + 서브메뉴)
│  ├─ js/local.js         # 로컬 브리지 클라이언트 (열기 · 한 장 편집 세션 폴링/자동 반영 · 상태 모달)
│  ├─ js/desktop.js       # Electron 셸 연결 (OS 파일 열기 · 메뉴 명령 · 내장 브리지 안내) — 브라우저에서는 무동작
│  ├─ js/app.js           # 툴바·단축키·발표 모드·레이아웃 메뉴·드래그&드롭·슬라이드 왕복 액션·window.FigDeck API
│  ├─ vendor/pptxgen.bundle.js
│  └─ vendor/jszip.min.js # 오프라인용 로컬 번들 (CDN 미사용)
├─ tests/                 # E2E(84), 루트 서빙(Cloudflare Pages), 내보내기·패스스루·한 장 왕복 검증, MCP, 자료함/편집 브리지, PPTX 구조 검사, 픽스처 생성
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
- 프레임·그룹·인스턴스 컨테이너는 자식을 **컨테이너 좌상단 기준 로컬 좌표**로 저장하고, 내보낼 때 부모 오프셋을
  누적해 절대 좌표로 그립니다. 그래서 프레임을 옮기거나 키워도 자식 데이터는 그대로입니다.
- 컴포넌트는 문서 레벨 `components[]`에 마스터 요소 id만 두고, 인스턴스는 마스터를 **크기 비율로 복제한 자식 사본**을
  들고 있습니다. 모든 `commit()` 직후 `components.syncAll()`이 ① 인스턴스 자식과 지난 동기화의 `base`를 비교해 **개별 수정을 `overrides`로 뽑아낸 뒤**
  ② 마스터에서 사본을 다시 만들어 오버라이드를 덮어 "실시간 동기화 + 개별 수정 보존"을 함께 구현합니다
  (히스토리 스냅샷에도 인스턴스 상태가 함께 남습니다). `childId`는 마스터 자식에 한 번 부여되어 마스터를 고쳐도 유지됩니다.
- 자료함 색인은 본문 저장소(`kv`)와 **별도 IndexedDB 스토어**에 둡니다(스키마 v2). .pptx 본문은 색인에 담지 않고,
  승인·전달로 표시한 슬라이드만 원본 `sourceDeckBlob` 사본을 보관합니다. 브리지 폴더는 mtime 캐시로 다시 읽기를 줄입니다.
- 슬라이드 다중 복사는 `XYNXPPT-SLIDES:1` 마커 + JSON을 시스템 클립보드와 `xynxppt-slide-clipboard`(localStorage)에
  동시에 씁니다. 붙여넣기는 시스템 클립보드를 먼저 읽고, 권한이 없으면 공유 버퍼로 폴백합니다 — 그래서 다른 탭/창에서도
  같은 결과가 나옵니다. 붙여넣을 때 슬라이드·요소 id를 모두 새로 발급하고, 컴포넌트 마스터가 함께 복사되면
  `masterId`/`componentId`도 새 id로 다시 매핑합니다.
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
- **원본 패스스루**는 "무엇을 고쳤는가"를 **슬라이드 모델의 해시(digest)** 로 판정합니다. 불러올 때 슬라이드마다
  `passthrough: {archiveId, slidePath, digest}`를 남기고(원본 `.pptx` 바이트는 IndexedDB 의 별도 `passthrough` 스토어,
  스키마 v3 — 한 파일 24MB·전체 64MB·4개까지), 내보낼 때 모델을 정규화해 다시 해시합니다. 같으면 미수정,
  다르면 새로 생성. 순서 이동·복제·되돌리기는 내용을 바꾸지 않으므로 자동으로 미수정으로 돌아옵니다.
  내보낼 때는 PptxGenJS 출력 ZIP 위에 원본 `slideX.xml` 을 그대로 덮어쓰고, 그 슬라이드가 참조하는
  레이아웃·마스터·테마·차트·dgm·미디어·노트 파트를 충돌 없는 새 번호로 복사한 뒤 **관계 Target 만** 다시 씁니다.
  마스터는 `sldMasterIdLst` 에 등록하고, `[Content_Types].xml` 은 실제 파트 기준으로 다시 씁니다.
  슬라이드 크기가 표준(16:9/4:3)이 아니면 PptxGenJS 레이아웃을 원본 크기로 정의해 좌표가 어긋나지 않게 합니다.
- **한 장 왕복**은 별도 포맷을 만들지 않고 전체 덱 경로를 그대로 재사용합니다 — 그 슬라이드 하나만 든 임시 문서를
  `prepare` → `buildPresentation` → `merge` 에 넣어 1장 `.pptx`를 만들고, 교체할 때는 받은 파일을 평소처럼 불러와
  첫 장만 모델에 옮긴 뒤 **새 아카이브를 그 장의 `passthrough`로 묶고 digest 를 다시 계산**합니다. 그래서 "PowerPoint에서
  고친 장"이 다음 내보내기에서 곧바로 "원본 그대로"가 되고, 되돌리기는 모델 스냅샷이라 예전 passthrough 까지 함께 돌아옵니다.
- **저장 감지**는 세션 파일의 mtime·크기·SHA-256 을 기준값과 비교하되, 응답 전에 0.22초 간격으로 두 번 stat 해 값이
  달라지면 `writing:true` 로 보류합니다. `/file` 은 zip 시그니처까지 확인해 반쯤 쓰인 파일을 넘기지 않습니다(409 → 다음 폴링에서 재시도).

## 알려진 한계

- 데스크톱 앱은 서명 인증서가 없어 빌드가 unsigned입니다 — macOS Gatekeeper·Windows SmartScreen 경고를 한 번 넘겨야 합니다.
  Drive OAuth 로그인 창은 앱 밖 기본 브라우저로 열립니다.
- 애니메이션은 없습니다(전환은 페이드/슬라이드 2종).
- 부분 서식(한 문단 안 일부 글자만 굵게/색)은 아직 없습니다. 도형 안 텍스트는 도형 전체 서식으로 적용됩니다.
- 표는 균등 열 너비/행 높이입니다. 열 너비 드래그 조절은 다음 단계.
- 발표자 노트는 슬라이드 단위 텍스트만 지원합니다.
- 회전된 요소의 리사이즈는 축 정렬 기준으로 계산합니다(피그마와 동일한 단순화).
- Drive 토큰은 브라우저 세션 만료 전까지만 유지되며 refresh token은 쓰지 않습니다(다시 연결).
- `.pptx` Import는 **보이는 것을 복원**하는 데 집중합니다. 한 문단 안의 부분 서식(일부 글자만 굵게/색)은
  첫 런 스타일로 단순화되고, 표 열 너비·행 높이는 균등으로 펴지며, SmartArt·애니메이션·전환은 무시됩니다.
  프리셋 도형 외 모양(화살표·쉐브론·프리스폼 등)은 사각형으로 근사합니다. 무엇이 바뀌었는지는 **불러오기 보고서**에 사유와 함께 남습니다.
  다만 **고치지 않은 장은 내보낼 때 원본 그대로** 나가므로(2.7 패스스루), 이런 단순화는 실제로 손댄 장에만 적용됩니다.
  원본 보관은 브라우저(IndexedDB) 안에만 있고, 위 용량·개수 상한을 넘으면 오래된 것부터 지워지며 그때는 해당 장을 다시 그립니다.
- 자료함의 폴더 자동 스캔은 File System Access API가 있는 Chrome/Edge 전용입니다. Safari·Firefox에서는 파일 선택 폴더를 쓰거나
  `local/server.py --library-dir` 브리지로 같은 검색을 할 수 있습니다. 승인본 사본은 지정한 시점의 파일 내용을 보관합니다.
- MCP `export_pptx`는 그룹을 **자식 위치를 유지한 채 평탄화**합니다(그룹 개체 자체는 내보내지 않음).
  프레임·인스턴스도 웹 내보내기와 같게 **배경 도형 + 자식 객체**로 나갑니다(자식 좌표는 절대 좌표로 보존).
- **한 장 교체**는 그 파일의 **첫 장**만 씁니다(여러 장짜리 파일이면 나머지는 무시). 슬라이드 비율이 덱과 다르면
  좌표가 어긋나므로 넣지 않고 알립니다. 1장 내보내기는 원본 마스터·레이아웃을 그대로 실어 보내므로
  PowerPoint의 마스터 보기에 기본 마스터가 하나 더 보일 수 있습니다(슬라이드 모양에는 영향 없음).
  브리지 편집은 `python3 local/server.py`가 켜져 있어야 하고, PowerPoint 저장은 그 임시 세션 파일에 일어나야 합니다
  (다른 이름으로 저장하면 감지되지 않습니다 — 그때는 `이 슬라이드 교체 (.pptx)`를 쓰면 됩니다).
