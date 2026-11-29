# XynxPPT 아키텍처

## 1. 개요

의존성 없는 정적 웹앱. 빌드 도구 없이 `web/index.html`이 스크립트 7개와 PptxGenJS 번들을 순서대로 로드하고,
각 파일이 `window.FD` 네임스페이스에 기능을 붙입니다.

```
index.html
  ├─ vendor/pptxgen.bundle.js   PptxGenJS 3.12.0 (오프라인 번들)
  ├─ js/util.js                 아이콘·색·다운로드·토스트·이벤트 버스
  ├─ js/model.js                문서 모델, 선택/현재 슬라이드 상태, undo/redo, localStorage
  ├─ js/view.js                 렌더러(포커스·그리드·썸네일·레이어), 줌/팬, 이벤트 버스 구독
  ├─ js/inspector.js            인스펙터 DOM ↔ 모델 바인딩, 정렬
  ├─ js/interact.js             포인터 상태머신(선택·이동·리사이즈·회전·생성·마퀴·스냅·텍스트 편집)
  ├─ js/exporter.js             PptxGenJS 매핑, JSON 저장/불러오기
  └─ js/app.js                  툴바·단축키·발표 모드·부트스트랩, window.FigDeck API
```

## 2. 데이터 모델

```js
doc = {
  app: 'figdeck', version: 1, title, aspect: '16:9' | '4:3',
  slideW: 1280 | 960, slideH: 720,
  slides: [{
    id, name, background: '#RRGGBB',
    elements: [el, ...]            // 배열 순서 = z-order(뒤 → 앞)
  }]
}

el = {
  id, type: 'rect'|'ellipse'|'line'|'text'|'image', name,
  x, y, w, h,                      // 슬라이드 px. line은 바운딩 박스
  rotation, opacity,               // deg, 0~1
  fill, stroke, strokeWidth, radius,
  text, fontFamily, fontSize, fontWeight, align, valign, color, lineHeight,
  src,                             // image: data URL
  arrow,                           // line: 화살표 여부
  flipX, flipY,                    // line: 박스 안에서 시작점이 오른쪽/아래인지
  locked, visible
}
```

- **좌표계**: 슬라이드 픽셀. 16:9 = 1280×720, 4:3 = 960×720(높이 고정, 폭만 변경).
  화면 좌표 ↔ 슬라이드 좌표 변환은 항상 `canvas.getBoundingClientRect()`의 실제 폭으로 나눠서 구합니다
  (`FD.view.toSlide`). CSS `transform: scale()`을 써도 정확한 이유입니다.
- **선**: `x,y,w,h`는 항상 양수 바운딩 박스, 방향은 `flipX/flipY`로 표현. 시작/끝 점은
  `(x + (flipX?w:0), y + (flipY?h:0))` ↔ 반대편.
- **선 렌더링**: 회전된 `<div>` 선분 + `clip-path` 삼각형 화살촉. SVG `viewBox` 왜곡 없이 1px도 안 흐려집니다.

## 3. 상태와 이벤트

```
FD.state = { mode, currentSlideId, selection[], tool, zoom, pan, spaceDown }
FD.bus   = 미니 이벤트 버스
   'doc'       문서 구조/내용 변경 → 전체 렌더
   'slide'     현재 슬라이드 변경 → 전체 렌더
   'selection' 선택 변경 → 선택 클래스·인스펙터만 갱신
   'saved'     localStorage 저장 완료 → 배지 표시
```

`render()` 순서: 뷰포트(포커스 or 그리드) → 썸네일 → 레이어 → 크롬(툴바 상태·줌·힌트) → 선택 표시 → 인스펙터.
드래그 중에는 `render()`를 호출하지 않고, 대상 요소의 `style`만 직접 갱신합니다(프레임 드랍 방지).
포인터업에서 한 번만 커밋 + 렌더.

## 4. 렌더링

- **포커스**: `#stage`(자연 크기 1280×720)에 캔버스 1장, `transform: translate(pan) scale(zoom)`.
  flex 중앙 정렬 + `transform-origin: center`라서 줌해도 중심이 유지됩니다.
- **그리드**: `#grid`가 `display:grid`, 셀 폭에서 `scale = cellW / slideW`를 계산해 각 캔버스를 축소.
  같은 캔버스 빌더(`buildCanvas`)를 포커스·그리드·썸네일·발표가 공유합니다.
- **요소 DOM**: `.el[data-el]` 래퍼(위치·크기·회전·투명도) > `.el-face`(채우기/테두리) + `.el-text`/`img`/선분.
  선택 시 8개 핸들 + 회전 핸들이 같은 래퍼 안에 있어 요소와 함께 회전합니다.
  핸들 크기는 `--hs: 8px / scale`로 역보정해 어떤 줌에서도 8px로 보입니다.
- **썸네일**: 같은 빌더 + `isThumb` → 핸들·`data-el` 없이 그림만. 사이드바에서 질의 대상이 되지 않습니다.

## 5. 상호작용 상태머신 (`interact.js`)

`pointerdown`에서 대상에 따라 분기해 `drag` 객체 하나를 만듭니다.

| type | 시작 조건 | move | up |
|---|---|---|---|
| `pan` | Space+드래그, 휠 | pan 누적 | - |
| `move` | 요소 본문 | 슬라이드 좌표로 환산해 이동(+스냅, 슬라이드 넘나들기) | 커밋·렌더 |
| `resize` | 핸들 n/s/e/w/ne/... | 드래그한 변만 이동(+변 스냅, Shift 비율) | 커밋·렌더 |
| `rotate` | 회전 핸들 | 중심 기준 각도(Shift 15° 스냅) | 커밋·렌더 |
| `lineEnd` | 선의 p1/p2 핸들 | 끝점 이동 → 박스/플립 재계산 | 커밋·렌더 |
| `create` | 도형/텍스트 도구 + 드래그 | 드래그 사각형으로 크기 결정 | 클릭이면 기본 크기, 텍스트는 편집 모드 진입 |
| `marquee` | 빈 캔버스 드래그 | 교차하는 요소 선택 | 박스 제거 |

**슬라이드 간 이동**: 포인터의 슬라이드 좌표와 요소 내부 오프셋(`offX/offY`, 슬라이드 단위)을 유지한 채
`slideAtPoint()`가 돌려준 슬라이드로 모델 요소를 옮기고(`moveToSlide`) DOM 노드를 새 캔버스로 `appendChild`.
좌표 변환을 화면 픽션이 아니라 슬라이드 단위로 하기 때문에 슬라이드별 스케일이 달라도 어긋나지 않습니다.

**더블클릭 텍스트 편집**: `setPointerCapture`가 네이티브 `dblclick` 타깃을 뷰포트로 바꿔버리기 때문에,
같은 요소를 420ms 안에 두 번 누르면 "편집 대기"로 표시하고 **포인터업에서 이동이 없을 때만** 편집에 들어갑니다.
그래서 더블클릭 편집과 빠른 드래그가 충돌하지 않습니다.

**스냅**: 후보선 = 다른 요소의 좌/중/우·상/중/하 + 슬라이드 0/50%/100%. 임계값 6px(화면)을 슬라이드 단위로 환산.
이동은 박스 전체, 리사이즈는 잡은 변만 스냅합니다.

## 6. 히스토리와 저장

- `capture()`로 현재 doc JSON을 `pending`에 저장 → 변경 → `commit()`에서 달라졌을 때만 undo 스택에 push.
- 드래그는 pointerdown에서 capture, pointerup에서 commit → 한 번의 드래그가 한 단계.
- undo/redo는 JSON 스냅샷 복원 후 존재하지 않는 선택을 정리.
- `save()`(350ms 디바운스) → `localStorage['figdeck.doc.v1']`. 시작 시 있으면 복원, 없으면 데모 덱 생성.

## 7. PPTX 매핑

`buildPresentation()`이 문서를 PptxGenJS 객체로 1:1 변환합니다.

| 요소 | PptxGenJS 호출 |
|---|---|
| rect/ellipse | `addShape(rect|roundRect|ellipse, {fill, line, rectRadius, rotate})` |
| text | `addText(text, {fontSize: px*0.75, bold, color, align, valign, margin:0, fit:'none', lineSpacing})` |
| line | `addShape(line, {x,y,w,h, flipH, flipV, line:{color,width,endArrowType}})` |
| image | `addImage({data: dataURL, x,y,w,h, rotate})` |
| 배경 | `slide.background = {color}` |
| 투명도 | `fill.transparency = (1-opacity)*100` |

슬라이드 크기는 `LAYOUT_WIDE`(13.333×7.5in) / `LAYOUT_4x3`(10×7.5in)을 사용하고, 1280px ↔ 13.333in,
960px ↔ 10in이 정확히 맞아떨어지도록 96dpi 기준으로 변환합니다.

## 8. 테스트 전략

- `tests/test_e2e.py` — 실제 크로미움에서 UI를 조작하고, DOM과 `window.FigDeck` 모델을 함께 검증.
  포커스/그리드, 슬라이드 간 이동·복제, 인스펙터, Undo/Redo, 스냅, 발표, JSON, 자동 저장, 다운로드까지 27 케이스.
- `tests/test_export.py` — 결정적 문서를 만들어 툴바 버튼으로 내보내고, 결과 파일을
  `zipfile` + `ElementTree`(OOXML)와 `python-pptx`로 **두 번** 열어 좌표·색·회전·폰트·화살표·이미지·슬라이드 크기를 확인.
- `tests/verify_pptx.py` — 임의 `.pptx`에 대한 범용 구조 검사기(슬라이드 수, `<a:t>`, `<p:sp>`, `<p:pic>`, `sldSz`).
- 자동화를 위해 `window.FigDeck`(`getDoc`, `getState`, `undo`, `exportPptx`, `loadJsonText` 등)을 노출합니다.

## 9. 성능·한계

- 렌더는 전체 재구성이지만 슬라이드 수십 장 규모에서 충분합니다(드래그 중에는 재구성 없음).
- 텍스트는 브라우저 폰트로 렌더되고 PPTX에는 폰트 이름만 기록됩니다 → 대상 PC에 폰트가 없으면 대체됩니다.
- 그룹/표/차트/애니메이션은 모델에 없습니다(추가 시 `el.type` 분기 + exporter 매핑만 확장하면 됨).
