# 프로젝트 검토 및 평가


<details><summary>6 previous messages</summary>

> 프로젝트의 목적과 실행 방법을 확인하고, 주요 기능의 구현과 테스트 결과를 바탕으로 완성도와 개선 우선순위를 평가하겠습니다.
>
> <details><summary>Ran 16 commands</summary>
>
> - Ran `Get-ChildItem -Force -Name
>  git status --short --branch
>  rg --files -g '!node_modules' | Select-Object -First 160`
> - Ran `Get-Content -Encoding utf8 README.md -TotalCount 75
> Get-Content tests/run_all.sh`
> - Ran `Get-Content local/server.py
> Get-Content web/js/local.js`
> - Ran `Get-Content tests/test_mcp.py -TotalCount 70
> Get-Content tests/test_e2e.py -TotalCount 65
> Get-Command python,node,chrome,chromium -ErrorAction SilentlyContinue | Select-Object Name,Source
> python -c "import importlib.util as u; print([(m,bool(u.find_spec(m))) for m in ['playwright','pptx','PIL']])"`
> - Ran `Get-Content web/js/store.js
> Get-Content web/js/gdrive.js`
> - Ran `New-Item -ItemType Directory -Force work | Out-Null
> python -m venv work/venv
> .\work\venv\Scripts\python -m pip install --disable-pip-version-check playwright python-pptx`
> - Ran `rg -n "saveDoc|scheduleSave|persist|beforeunload|visibilitychange|pagehide" web/js
> rg -n "def (save|load|update|resolve)|replace\(|lock|\.tmp" local/deck.py
> rg -n "launch\(|executable_path|/tmp|python3" tests/test_{e2e,export,cf_pages}.py
> Get-ChildItem $env:LOCALAPPDATA/ms-playwright -Name
> git rev-parse --short HEAD`
> - Ran `rg -n "saveDoc|scheduleSave|beforeunload|visibilitychange|pagehide" web/js
> rg -n "def (save|load|update|resolve)|replace\(|lock|\.tmp" local/deck.py
> rg -n "launch\(|executable_path|/tmp|python3" tests -g 'test*.py'
> Get-ChildItem $env:LOCALAPPDATA/ms-playwright -Name
> git rev-parse --short HEAD`
> - Ran `$repo='D:/codes/502_Toy-Projects/xynxppt'
> git -C $repo archive -o "$pwd/work/repo.zip" HEAD
> Expand-Archive -LiteralPath work/repo.zip -DestinationPath work/review -Force
> .\work\venv\Scripts\python -m playwright install chromium --only-shell`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u work/review/tests/test_cf_pages.py *> work/cf_pages.log
> Get-Content work/cf_pages.log -Tail 14`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u work/review/tests/test_e2e.py *> work/e2e.log
> Get-Content work/e2e.log -Tail 14`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u work/review/tests/test_mcp.py *> work/mcp.log
> Get-Content work/mcp.log -Tail 14`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u work/review/tests/test_export.py *> work/export.log
> Get-Content work/export.log -Tail 14`
> - Ran `rg -n "loadJsonText|FD\.[a-zA-Z]+ =" web/js/actions.js web/js/app.js
> Get-Content work/export.log -Head 48
> Get-Content work/e2e.log -Tail 25
> Get-Content work/review/web/js/model.js | Select-Object -Skip 456 -First 40
> Get-Content work/review/local/deck.py | Select-Object -Skip 248 -First 65
> rg -n "actions.js|script src" work/review/web/index.html
> Get-Content work/review/web/js/actions.js -Encoding utf8 -TotalCount 12`
> - Ran `rg -n "loadJsonText|FD\.exporter|saved'|save-error" web/js/app.js web/js/exporter.js
> Get-ChildItem web/js/*.js | ForEach-Object {node --check $_.FullName}
> Get-Content tests/test_cf_pages.py | Select-Object -Skip 120 -First 70
> rg -n "normalize_doc|frame|instance|components" local/deck.py
> rg -n "def test_|--only|FAIL" tests/test_e2e.py | Select-Object -Last 18`
> - Ran `Get-Content work/review/web/js/exporter.js -TotalCount 55
> Get-Content work/review/tests/test_cf_pages.py | Select-Object -Skip 36 -First 75
> rg "FAIL|PASS|Error:|net::" work/e2e.log | Select-Object -Last 20
> Get-Content work/review/local/deck.py | Select-Object -Skip 178 -First 58
> rg -n "saved'|save-error" work/review/web/js`
>
> </details>
>
> Windows에서 MCP 테스트가 첫 응답을 읽기 전에 중단되는 문제를 확인했습니다. 브라우저 테스트도 로컬 테스트 서버의 영향을 받는지 확인해, 실행 환경 문제와 실제 편집기 결함을 구분하겠습니다.
>
> <details><summary>Ran 14 commands</summary>
>
> - Ran `rg -n "PORT|TCPServer" work/review/tests/test_export.py
> Get-Content work/review/tests/test_e2e.py -Tail 54
> Get-Content work/review/local/deck.py | Select-Object -Skip 628 -First 62
> rg -n "def new_element|ELEMENT_TYPES|unsupported|지원하지" work/review/local/deck.py
> Get-Content work/review/tests/test_mcp.py -Tail 32
> Get-NetTCPConnection -State Listen -LocalPort 8790 -ErrorAction SilentlyContinue | select OwningProcess`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,socketserver; sys.path.insert(0,'work/review/tests'); socketserver.ThreadingTCPServer.request_queue_size=128; socketserver.TCPServer=socketserver.ThreadingTCPServer; import test_e2e as t; sys.exit(t.main())" *> work/e2e2.log
> Get-Content work/e2e2.log -Tail 8`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,socketserver; sys.path.insert(0,'work/review/tests'); socketserver.ThreadingTCPServer.request_queue_size=128; socketserver.TCPServer=socketserver.ThreadingTCPServer; import test_mcp as t; t.StdioClient._readline=lambda self,timeout=30:self.proc.stdout.readline(); sys.exit(t.main())" *> work/mcp2.log
> Get-Content work/mcp2.log -Tail 8`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,socketserver; sys.path.insert(0,'work/review/tests'); socketserver.ThreadingTCPServer.request_queue_size=128; socketserver.TCPServer=socketserver.ThreadingTCPServer; import test_export as t; sys.exit(t.main())" *> work/export2.log
> Get-Content work/export2.log -Tail 8`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,socketserver; sys.path.insert(0,'work/review/tests'); import test_e2e as t; t.Server=type('ReviewServer',(socketserver.ThreadingTCPServer,),dict(allow_reuse_address=True,request_queue_size=128,daemon_threads=True)); sys.exit(t.main())" *> work/e2e2.log
> Get-Content work/e2e2.log -Tail 8`
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,socketserver; sys.path.insert(0,'work/review/tests'); import test_export as t; t.Srv=type('ReviewServer',(socketserver.ThreadingTCPServer,),dict(allow_reuse_address=True,request_queue_size=128,daemon_threads=True)); sys.exit(t.main())" *> work/export2.log
> Get-Content work/export2.log -Tail 8`
> - Ran `Get-Content work/review/local/deck.py | Select-Object -Skip 110 -First 48
> Get-Content work/review/web/js/model.js | Select-Object -Last 46
> rg -n "frame|instance" work/review/web/js/exporter.js
> rg -n "slideIdLst|slide[0-9]|slidePaths|slideFiles|sort\(" work/review/web/js/importer.js
> rg -n "function.*(Slide|slide)|list\(" work/review/web/js/importer.js | Select-Object -Last 17
> Get-Content work/e2e2.log | Select-String "PASS|FAIL" | Select-Object -Last 3
> rg -n "cache|CACHE" work/review/web/sw.js | Select-Object -First 20`
> - Ran `Get-Content work/review/web/sw.js | Select-Object -Skip 38
> rg -n "flashSaved" work/review/web/js/view.js -A8
> rg -c "@test" work/review/tests/test_e2e.py
> rg -n "PASS|FAIL" work/e2e2.log | Select-Object -Last 3
> Get-Content work/review/tests/test_export.py -Tail 18
> rg -n "saveNow\(" work/review/web/js`
> - Ran `$env:PYTHONUTF8='1'
> @'
> import sys, threading, tempfile
> from pathlib import Path
> import http.server,functools
> from playwright.sync_api import sync_playwright
> sys.path.insert(0,'work/review/local')
> import deck
> for kind in ('frame','instance'):
>     try: deck.export_pptx({'slides':[{'elements':[deck.new_element(kind)]}]},'work/check.pptx')
>     except Exception as e: print(kind,type(e).__name__,str(e))
> class Handler(http.server.SimpleHTTPRequestHandler):
>     def log_message(self,*args): pass
> s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory='work/review/web'))
> threading.Thread(target=s.serve_forever,daemon=True).start()
> with sync_playwright() as p:
>     b=p.chromium.launch()
>     pg=b.new_page(); pg.goto(f'http://127.0.0.1:{s.server_port}/')
>     pg.wait_for_selector('body[data-ready="1"]')
>     print('forced storage error:',pg.evaluate("""async()=>{let events=[]; FD.bus.on('saved',()=>events.push('saved'));FD.bus.on('save-error',()=>events.push('save-error'));FD.store.set=()=>Promise.reject(new Error('storage full'));FD.model.autosave();await Promise.resolve();await Promise.resolve();return events}"""))
>     b.close()
> s.shutdown()
> '@ | .\work\venv\Scripts\python -
> .\work\venv\Scripts\python work/review/tests/verify_pptx.py work/review/tests/out/verify-parity.pptx --slides 1 --tables 1 --charts 1 --groups 1 --gradients 1 --notes "발표자 노트입니다" --text "표 · 차트 · 그룹" | Select-Object -Last 10
> rg -c '  PASS' work/export2.log
> rg 'FAIL|PASS' work/e2e2.log | Select-Object -Last 3`
> - Ran `rg -n "share|tabs|탭|자동 저장" README.md | Select-Object -First 12
> rg -n "BASE|port|host|no-launch|launch_disabled" local/server.py | Select-Object -Last 16
> rg -n "def (add|update)|self.load\(path\)|self.save\(doc" local/deck.py | Select-Object -First 40
> rg -n "lock|Thread" local/mcp_server.py
> rg -n "def _add_shape|MSO_SHAPE" local/deck.py -A11
> rg -n "function open|async|cache" web/sw.js | Select-Object -First 10
> git status --porcelain`
> - Ran `$env:PYTHONUTF8='1'
> @'
> import http.server,functools,threading
> from playwright.sync_api import sync_playwright
> class Handler(http.server.SimpleHTTPRequestHandler):
>     def log_message(self,*args): pass
> s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory='work/review/web'))
> threading.Thread(target=s.serve_forever,daemon=True).start()
> with sync_playwright() as p:
>  b=p.chromium.launch(); ctx=b.new_context()
>  a=ctx.new_page(); base=f'http://127.0.0.1:{s.server_port}'
>  a.goto(base+'/icons/icon.svg'); a.evaluate("async()=>await caches.open('unrelated-review-cache')"); a.goto(base); a.wait_for_selector('body[data-ready]'); a.evaluate("async()=>await navigator.serviceWorker.ready"); a.wait_for_timeout(300); print('cache keys:',a.evaluate('caches.keys()'))
>  c=ctx.new_page(); c.goto(base); c.wait_for_selector('body[data-ready]'); a.evaluate("FD.model.doc.title='Edit-tab-A'; FD.model.autosave()"); a.wait_for_timeout(500); c.evaluate("FD.model.current().notes='Tab B note'; FD.model.autosave()"); c.wait_for_timeout(500); a.reload(); a.wait_for_selector('body[data-ready]'); print('title after reload:',a.evaluate('FD.model.doc.title'), 'notes:',a.evaluate('FD.model.current().notes'))
>  b.close()
> s.shutdown()
> '@ | .\work\venv\Scripts\python -
> rg "PASS|FAIL" work/e2e2.log | Select-Object -Last 4
> rg -n 'PASS|FAIL' work/export2.log | Select-Object -Last 2`
> - Ran `rg -n "PASS|FAIL|passed" work/e2e2.log | Select-Object -Last 3
> rg -c '  PASS' work/cf_pages.log
> Get-Content work/review/local/server.py | Select-Object -Skip 247 -First 38
> rg -n "store\.load|store\.save" work/review/local/mcp_server.py | Select-Object -First 20
> rg -n "live|Google|mock" work/review/tests/test_e2e.py | Select-Object -Last 12
> Get-Content work/review/web/js/model.js | Select-Object -Skip 337 -First 25`
> - Ran `$env:PYTHONUTF8='1'
> @'
> import http.server,functools,threading
> from playwright.sync_api import sync_playwright
> class Handler(http.server.SimpleHTTPRequestHandler):
>  def log_message(self,*args): pass
> s=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory='work/review/web'))
> threading.Thread(target=s.serve_forever,daemon=True).start()
> with sync_playwright() as p:
>  b=p.chromium.launch(); ctx=b.new_context(); a=ctx.new_page(); base=f'http://127.0.0.1:{s.server_port}'
>  a.goto(base); a.wait_for_selector('body[data-ready]'); a.evaluate("async()=>{FD.model.doc.title='Original deck';await FD.store.saveDoc(FD.model.doc)}"); a.close()
>  q=ctx.new_page(); q.add_init_script("""{let old=IDBObjectStore.prototype.get;IDBObjectStore.prototype.get=function(key){if(key==='doc')throw new Error('temporary read failure');return old.call(this,key)}}"""); q.goto(base); q.wait_for_selector('body[data-ready]'); q.wait_for_timeout(500); q.close()
>  r=ctx.new_page(); r.goto(base); r.wait_for_selector('body[data-ready]');print('After normal reopen:',r.evaluate('FD.model.doc.title'))
>  b.close()
> s.shutdown()
> '@ | .\work\venv\Scripts\python -
> rg -c '  PASS' work/e2e2.log
> rg '  FAIL' work/e2e2.log
> rg -n "self\.send_header\(.Access-Control-Allow-Origin|if not blob|launch = open" work/review/local/server.py`
> - Ran `python -c "import urllib.request as u; print(hasattr(u.HTTPRedirectHandler,'http_error_308'))"
> rg -n "PASS|FAIL" work/e2e2.log | Select-Object -Last 4
> rg -n "임시|root|보안|CORS" work/review/README.md | Select-Object -Last 15
> rg -n "def .*export|export_pptx\(" work/review/local/mcp_server.py | Select-Object -Last 7
> rg -n "self.lastError|return null|loadDoc:|saveDoc:" work/review/web/js/store.js`
>
> </details>
>
> 브라우저에서 내보낸 PPTX는 표·차트·그룹·발표자 노트의 구조 검사를 통과했습니다. 반면 저장해 둔 덱을 읽을 때 일시 오류를 주입하자 데모 덱이 원본을 덮어썼습니다. 두 탭에서 서로 다른 내용을 편집할 때도 먼저 저장한 변경이 사라지는 것을 확인했습니다.
>
> <details><summary>Ran a command</summary>
>
> - Ran `$env:PYTHONUTF8='1'
> .\work\venv\Scripts\python -u -c "import sys,urllib.request as u; sys.path.insert(0,'work/review/tests'); import test_cf_pages as t; u.HTTPRedirectHandler.http_error_308=u.HTTPRedirectHandler.http_error_301; sys.exit(t.main())" *> work/cf2.log
> Get-Content work/cf2.log -Tail 5
> rg -c '  PASS' work/e2e2.log
> rg 'FAIL' work/e2e2.log | Select-Object -Last 2`
>
> </details>
</details>

**XynxPPT는 포트폴리오로서 완성도가 높습니다. 실사용 배포에서 가장 먼저 보완할 부분은 자동 저장입니다.** `main`의 `c4055a3`을 검토했습니다. 브라우저에서 편집한 표·차트·그룹이 PowerPoint에서도 편집 가능한 네이티브 객체로 내보내졌고, 발표자 노트도 보존됐습니다. 반면 기존 작업이 덮어써지는 경로 두 가지를 재현했습니다.

### 우선순위별 발견 사항

| 우선순위 | 발견 사항 | 권장 조치 |
|---|---|---|
| **P1** | **읽기 오류가 원본 덮어쓰기로 이어집니다.** 저장된 덱이 있는 상태에서 IndexedDB 읽기만 실패하게 하자 앱이 빈 저장소로 판단해 데모 덱을 저장했습니다. 오류를 제거하고 다시 열어도 원본 대신 `Product Deck`이 나왔습니다. [저장소 읽기](D:/codes/502_Toy-Projects/xynxppt/web/js/store.js:89) · [문서 초기화](D:/codes/502_Toy-Projects/xynxppt/web/js/model.js:347) | 문서 부재와 읽기 실패를 구분하고, 읽기 실패 시에는 기존 저장 슬롯에 쓰기 전에 재시도할 수 있게 하세요. |
| **P1** | **두 탭에서 서로의 편집을 덮어씁니다.** 같은 덱을 두 탭에서 열고 A에서 제목을, B에서 노트를 수정했습니다. 다시 열자 B의 노트는 남았지만 A의 제목은 사라졌습니다. 탭 간 슬라이드 복사를 공식 지원하므로 실제 사용 흐름에서도 발생할 수 있습니다. [문서 저장](D:/codes/502_Toy-Projects/xynxppt/web/js/store.js:142) | 저장할 때 마지막으로 읽은 문서 버전을 비교하고, 충돌하면 두 편집본을 모두 보존하세요. |
| **P1** | **로컬 HTTP 브리지가 요청 출처를 제한하지 않습니다.** 기본 바인딩은 루프백이지만 CORS는 모든 출처를 허용합니다. 브리지에 접근 가능한 브라우저 환경에서는 덱 변경과 로컬 앱 실행을 요청할 수 있습니다. 이 항목은 코드 검토로 확인했습니다. [CORS 설정](D:/codes/502_Toy-Projects/xynxppt/local/server.py:93) · [앱 실행](D:/codes/502_Toy-Projects/xynxppt/local/server.py:266) | 허용할 웹 출처를 명시하고, 파일 쓰기와 앱 실행 요청에 브리지 연결 토큰을 검증하세요. |
| **P2** | **자동 저장이 실패해도 저장 완료 배지가 표시됩니다.** 쓰기 실패를 주입하자 오류 토스트 처리 뒤 `saved` 이벤트가 발생했습니다. 사용자가 탭을 닫아도 되는지 판단하기 어렵습니다. [오류 처리](D:/codes/502_Toy-Projects/xynxppt/web/js/store.js:142) · [저장 이벤트](D:/codes/502_Toy-Projects/xynxppt/web/js/model.js:474) | 실패를 호출자에게 전달하고, 저장이 성공할 때까지 미저장 상태를 유지하세요. |
| **P2** | **같은 덱도 웹과 MCP의 PPTX 출력 결과가 다릅니다.** 웹에서 지원하는 `frame` 또는 `instance`가 하나만 있어도 Python 내보내기는 `DeckError`로 전체 덱 출력을 중단했습니다. [웹 내보내기](D:/codes/502_Toy-Projects/xynxppt/web/js/exporter.js:119) · [Python 내보내기](D:/codes/502_Toy-Projects/xynxppt/local/deck.py:631) | 프레임과 인스턴스가 포함된 공통 예제 덱을 양쪽 내보내기 테스트에 넣고, Python에서도 자식 객체를 보존하세요. |
| **P2** | **PWA 활성화가 같은 출처의 다른 앱 캐시까지 삭제합니다.** 별도 이름으로 만든 캐시가 XynxPPT 서비스 워커 활성화 직후 사라졌습니다. 같은 GitHub Pages 출처 아래 여러 프로젝트를 운영할 때 영향을 줍니다. [캐시 정리](D:/codes/502_Toy-Projects/xynxppt/web/sw.js:49) | 삭제 대상을 `xynxppt-` 접두사가 붙은 이전 버전으로 한정하세요. |

### 검증 결과

원본 저장소를 수정하지 않고 별도 복사본에서 실행했습니다.

- **브라우저 E2E 74/74 통과.** Windows에서 기본 테스트 서버로는 일부 스크립트 로딩과 앱 준비 대기가 실패했습니다. 테스트용 정적 서버를 스레드 방식으로 바꾼 뒤 전체가 통과했습니다.
- **MCP 81/81 통과.** 기본 테스트는 Windows 파이프에 `select.select()`를 호출해 첫 응답 전에 중단됐습니다. 테스트 클라이언트의 응답 읽기 방식을 바꿔 stdio·HTTP·로컬 브리지 검사를 완료했습니다.
- **PPTX 내보내기와 OOXML 구조 검사 통과.** 표·차트·그룹·그라데이션·노트를 파일 내부에서 확인했고 `python-pptx`로 다시 열었습니다. 데스크톱 PowerPoint의 실제 렌더링은 확인하지 않았습니다.
- **Cloudflare Pages 모사 테스트 21/22 통과.** `/index.html`에서 `/`로 이동하는 리다이렉트 검사가 실패했습니다. PWA 설치성·앱 부팅·내보내기 검사는 통과했습니다. Google 연동은 모의 API로 검증했습니다.

**평가하면, 이 프로젝트의 가장 강한 부분은 편집 화면에서 만든 구조가 실제 PPTX 파일까지 이어진다는 점입니다.** 다음 버전의 완료 기준으로는 기능 추가보다 **읽기 실패 후에도 원본이 남고, 두 탭의 편집을 모두 복구할 수 있으며, 저장 배지를 신뢰할 수 있는지**를 권합니다. 이 세 가지는 재현 조건이 명확해서 회귀 테스트로 고정하기도 좋습니다.

> 더 추가하거나 보완할 기능은없고?

<details><summary>2 previous messages</summary>

> 기존 기능과 겹치지 않도록, 발표자료를 만들고 수정하고 전달하는 흐름에서 보완할 만한 지점을 살펴보겠습니다.
>
> <details><summary>Ran a command</summary>
>
> - Ran `rg -n -i "theme|master|테마|마스터|찾기|바꾸기|검색|버전|복구|비율|overflow|넘침|가져오기 보고|지원하지|경고|가져오기 결과|폰트 대체|맞춤법|서식 복사" README.md web/js/importer.js web/index.html | Select-Object -First 65`
>
> </details>
</details>

있습니다. **하나만 추가한다면 ‘PPTX 불러오기 결과 보고서’를 추천합니다.** XynxPPT의 핵심 사용자는 기존 발표자료를 열어 몇 장 고친 뒤 다시 PowerPoint로 넘기는 사람입니다. 이때 가장 궁금한 건 “내가 고치려는 부분 말고, 다른 슬라이드에서 달라진 게 있나?”입니다.

| 우선순위 | 기능 | 구체적인 사용 방식 |
|---|---|---|
| 1 | **PPTX 불러오기 결과 보고서** | 파일을 열면 `24장 불러옴 · 확인할 슬라이드 3장`을 표시합니다. 항목을 누르면 해당 슬라이드로 이동하고, `도형을 단순화함`, `지원하지 않는 개체를 건너뜀`처럼 변환 과정에서 실제로 확인한 내용을 보여줍니다. |
| 2 | **덱 전체 찾기·바꾸기** | 분기명, 고객사명, 제품명을 텍스트·표 셀·발표자 노트에서 한 번에 찾습니다. `12개 일치 · 슬라이드 7장`처럼 범위를 미리 보여주고, 선택한 항목만 바꾸거나 한 번에 실행 취소할 수 있게 합니다. |
| 3 | **컴포넌트 인스턴스별 내용 변경** | 같은 KPI 카드를 여러 장에 놓고 장마다 제목과 숫자를 다르게 입력합니다. 이후 마스터의 색상·테두리·여백을 바꾸면 각 카드의 숫자는 유지되면서 디자인만 함께 갱신됩니다. 기존 컴포넌트 기능을 가장 잘 살리는 확장입니다. |
| 4 | **문서 복구 기록** | PPTX 병합, JSON 불러오기, 덱 전체 바꾸기 직전에 복구 지점을 만듭니다. 다음 날 브라우저를 다시 열어도 `어제 16:42 · 슬라이드 8장 병합 전` 상태를 별도 사본으로 복원할 수 있게 합니다. |
| 5 | **덱 공통 텍스트·색상 스타일** | `제목`, `본문`, `강조색`을 문서 단위로 정의합니다. 예를 들어 강조색을 바꾸면 그 스타일을 연결한 도형과 텍스트만 갱신돼, 고객사별로 발표자료를 재사용하기 쉬워집니다. |

**개발 순서는 자동 저장 결함 수정 → 불러오기 결과 보고서 → 전체 찾기·바꾸기**가 적절합니다. 보고서의 첫 버전은 슬라이드 번호와 누락·단순화된 개체 유형만 표시해도 가치가 있습니다. 반대로 프로젝트의 차별점을 **피그마식 편집 경험**에 두고 싶다면, **인스턴스별 내용 변경**을 2순위로 올리겠습니다. 같은 디자인의 카드를 세 장에 놓고 숫자만 다르게 유지하는 시나리오 하나로 기능의 가치가 바로 드러납니다.

> 하나만이 아니라 최고가 되게 하고싶으면 뭘해야할지 로드맵을 상세히

<details><summary>2 previous messages</summary>

> ‘최고’의 기준을 사용자가 실제로 완수해야 하는 작업으로 정의하고, 현재 코드에서 출발해 단계별 기능·선행 조건·출시 통과 기준까지 연결하겠습니다.
>
> <details><summary>Searched the web</summary>
>
> Searched the web for `site:support.microsoft.com PowerPoint accessibility checker slide master reading order compare presentation fonts ...`
>
> </details>
</details>

XynxPPT가 최고를 노릴 만한 분야는 **기존 PowerPoint 자료를 반복해서 고치는 사람을 위한 슬라이드 편집기**입니다. 첫 사용자는 매달 보고서를 갱신하는 기획자, 고객사별로 제안서를 바꾸는 영업팀, 여러 사람의 자료를 한 덱으로 합치는 디자이너로 잡겠습니다.

이 사람들의 대표 작업을 하나 정하면 로드맵이 선명해집니다.

> 지난달 보고서 40장을 연다. 이번 달 수치와 차트 데이터를 바꾸고, 다른 팀 자료 3장을 합치고, 고객사 색상을 적용한다. 바뀐 장만 검토한 뒤 동료에게 PPTX를 보낸다. 동료는 PowerPoint에서 표의 숫자를 바로 고칠 수 있다.

**이 작업을 PowerPoint만 쓸 때보다 빠르게 끝내고, 받은 사람이 손보는 시간까지 줄이는 것**을 제품의 승리 조건으로 삼겠습니다. 지금 있는 그리드 편집, 슬라이드 간 이동, 컴포넌트, 네이티브 PPTX 출력, MCP가 모두 이 목표에 기여합니다.

아래 기간은 **전담 개발자 1명, Windows 데스크톱 PowerPoint 검증 환경, 초기 사용자 5~10명 확보**를 가정한 추정입니다. 6개월을 첫 정식 출시의 판단 시점으로 잡고, 다음 6개월은 실제 사용 결과에 따라 투자 방향을 결정하는 편이 좋습니다.

## 1년 로드맵

| 시기 | 사용자에게 제공할 변화 | 다음 단계로 넘어가는 기준 |
|---|---|---|
| 1개월 | 저장 상태를 믿을 수 있고, 문제가 생겨도 작업을 복구한다 | 읽기 실패·쓰기 실패·두 탭 충돌·구버전 문서 복구 검사를 모두 통과 |
| 2~3개월 | 기존 PPTX를 열면 무엇이 보존되고 무엇을 확인해야 하는지 안다 | 실제 업무 덱 30개로 불러오기·내보내기·PowerPoint 재편집 결과를 기록 |
| 4~5개월 | 덱 전체의 반복 수정을 빠르게 끝낸다 | 대표 작업 3종에서 기존 작업 시간 대비 중앙값 30% 단축을 목표로 검증 |
| 6개월 | 다른 사람이 받아서 계속 편집할 수 있는 파일을 납품한다 | 파일 복구 경고·치명적 내용 손실 0건, 초기 사용자 5명 중 4명이 도움 없이 대표 작업 완료 |
| 7~9개월 | 매달 쓰는 보고서를 데이터와 템플릿으로 재사용한다 | 같은 사용자가 자기 자료로 두 번째 보고 주기까지 제품을 사용 |
| 10~12개월 | 검토자와 AI가 실제 문서 작업에 참여한다 | 변경 범위를 검토하고 승인·취소·복구할 수 있으며 팀 단위 반복 사용이 확인됨 |

숫자는 **제안하는 목표치**입니다. 특히 “30% 단축”은 첫 달에 현재 작업 시간을 직접 재서 조정해야 합니다.

## 1개월차 — 작업을 잃지 않는 편집기

가장 먼저 투자할 곳입니다. 앞선 검토에서 **읽기 실패 후 데모 덱이 원본을 덮어쓰는 문제**, **두 탭 사이에서 먼저 저장한 편집이 사라지는 문제**, **쓰기 실패 후에도 저장 완료 배지가 뜨는 문제**를 재현했습니다. 복구 기록만 추가하면 잘못된 상태를 여러 벌 저장하게 됩니다. 저장 동작부터 바로잡아야 합니다.

| 작업 | 구현 방향 | 완료 판정 |
|---|---|---|
| 문서 열기 | 최초 실행, 정상 로드, 읽기 실패를 구분합니다. 읽기 실패 시 재시도와 복구 사본 열기를 제공합니다. | 읽기 오류를 주입한 뒤 다시 열면 기존 문서가 그대로 열림 |
| 저장 상태 | `변경됨 → 저장 중 → 저장됨`을 표시하고, 실패 시 미저장 표시와 JSON 다운로드를 제공합니다. | 실제 쓰기 완료 전에는 저장 완료 표시가 뜨지 않음 |
| 다중 탭 | 문서 ID와 수정 버전을 도입합니다. 같은 문서를 두 탭이 갱신할 때 충돌을 감지하고 양쪽 사본을 보존합니다. | A에서 제목, B에서 노트를 고쳐도 두 변경을 회수할 수 있음 |
| 복구 기록 | 가져오기·병합·전체 바꾸기 전에 복구 지점을 만듭니다. 복원 결과는 새 사본으로 먼저 엽니다. | 브라우저를 종료한 다음 날에도 대량 수정 직전 상태를 복원 |
| 로컬 브리지와 PWA | 브리지의 허용 출처와 연결 토큰을 검증하고, PWA는 자기 앱의 이전 캐시만 정리합니다. | 연결하지 않은 페이지의 쓰기 요청이 거부되고 같은 출처의 다른 앱 캐시가 유지됨 |
| 테스트 환경 | Windows에서 바로 실행되는 테스트 명령을 만들고 브라우저 테스트 서버와 MCP 응답 읽기를 정비합니다. | 새 체크아웃에서 별도 우회 없이 같은 결과가 나옴 |

**이달부터 사용자 조사도 병행합니다.** 초기 사용자 5명에게 최근 자료 하나를 가져와 평소 방식으로 수정해 달라고 합니다. 화면을 보며 *어디서 시간을 쓰는지*, *전달 후 무엇을 다시 고치는지*, *원본 파일을 따로 복사하는 순간이 언제인지* 기록합니다. 이 관찰이 4개월차 기능의 우선순위를 정합니다.

## 2~3개월차 — PPTX 왕복 품질을 제품의 강점으로 만들기

현재 브라우저 출력은 표·차트·그룹·그라데이션·노트 구조 검사를 통과했습니다. 다음 질문은 **실제 업무 파일을 열어 한 장만 수정했을 때 나머지 39장이 어떻게 되는가**입니다. 이 질문에는 XML 구조 검사와 실제 PowerPoint 확인이 모두 필요합니다.

1. **실제 파일 30개로 기준 자료집을 만듭니다.** 사용 허가를 받은 비식별 보고서·제안서·교육자료를 모읍니다. 한글과 영문 혼용, 회사 전용 폰트, 마스터가 여러 개인 덱, 잘린 이미지, 병합 셀, 복수 계열 차트, 중첩 그룹을 포함합니다. 파일마다 “반드시 살아야 할 것”을 적습니다. 예를 들어 `17장 차트의 두 번째 계열 값이 PowerPoint에서 수정 가능`처럼 사람이 판정할 수 있어야 합니다.
2. **불러오기 결과 보고서를 만듭니다.** `32장 중 3장 확인 필요`에서 바로 해당 개체로 이동하게 합니다. 대상과 이유도 `12장 · 차트 1개 · 보조축 표현이 달라질 수 있음` 정도로 구체화합니다. 사용자가 저장 전에 어떤 장을 봐야 하는지 알 수 있습니다.
3. **지원하지 않는 개체를 다루는 원칙을 정합니다.** 외형을 보존할 수 있는 개체는 미리보기를 제공하고, 편집 가능 여부를 표시합니다. 원본 OOXML을 보존할 때는 이미지·차트·레이아웃 등 그 개체가 참조하는 리소스도 함께 추적해야 합니다. 특히 **미수정 슬라이드 보존**은 차별화 가능성이 크므로 2주짜리 기술 검증을 권합니다. 슬라이드 복사·삭제·테마 변경 후에도 참조가 유효한지 통과한 범위부터 출시합니다.
4. **한글 텍스트를 독립 품질 항목으로 둡니다.** 혼합 폰트, 굵기가 다른 문장 일부, 글머리표, 줄바꿈, 줄 높이, 텍스트 상자 내부 여백을 확인합니다. 숫자 하나가 다음 줄로 밀려 표 제목을 가리는 문제는 구조 검사에서 놓치기 쉽습니다. 같은 폰트가 설치된 Windows 환경에서 원본·웹·재출력 결과를 비교합니다.
5. **웹과 MCP가 같은 문서를 처리하게 합니다.** 현재 Python 내보내기는 웹에서 만든 `frame`이나 `instance`를 만나면 전체 출력을 중단합니다. 공통 예제 덱을 양쪽 경로로 내보내고, 위치·텍스트·표 데이터·노트를 비교합니다. 공통 문서 규격과 테스트 자료를 먼저 통일하면 구현을 전면 재작성할 필요도 줄어듭니다.

**출시 기준**은 파일이 열린다는 데서 끝나지 않습니다. 기준 자료마다 ① PowerPoint 복구 경고 여부, ② 내용 누락, ③ 레이아웃 차이, ④ 표·차트의 재편집 가능 여부, ⑤ 변환 보고서가 실제 차이를 알려줬는지를 기록합니다. 조용히 사라지는 내용이 하나라도 있으면 그 사례를 회귀 테스트에 넣습니다.

## 4~5개월차 — 40장을 한 번에 고치는 경험

여기서 XynxPPT만의 사용 이유가 생깁니다. 기존 그리드 뷰와 컴포넌트에 다음 기능을 연결하겠습니다.

| 우선순위 | 기능 | 첫 출시 범위 |
|---|---|---|
| 1 | **덱 전체 찾기·바꾸기** | 본문·표 셀·발표자 노트에서 검색하고 슬라이드별 결과를 표시합니다. 대상 선택, 변경 전후 미리보기, 전체 작업 한 번에 실행 취소를 지원합니다. |
| 2 | **컴포넌트 인스턴스별 내용 변경** | KPI 카드의 제목·숫자·아이콘은 장마다 바꾸고, 마스터의 여백·색상·글꼴은 일괄 반영합니다. 어떤 값이 개별 수정됐는지 표시하고 속성 하나만 기본값으로 되돌릴 수 있게 합니다. |
| 3 | **덱 공통 스타일과 테마** | `제목`, `본문`, `강조색`, `보조색`을 도입합니다. 기존 덱에서 사용 중인 폰트와 색상을 모아 보고, 사용자가 선택한 개체에 공통 스타일을 연결합니다. 고객사 로고의 고유색처럼 예외로 남길 대상을 선택할 수 있어야 합니다. |
| 4 | **다른 덱에서 골라 가져오기** | 파일을 열기 전에 썸네일에서 필요한 장만 고릅니다. `원본 서식 유지`와 `현재 덱 스타일 적용` 결과를 미리 보여주고, 가져온 장을 한 번에 취소하게 합니다. |
| 5 | **개요와 섹션** | 40장을 `요약 / 실적 / 이슈 / 부록`으로 접고 펼칩니다. 섹션 단위 이동·복제·내보내기를 제공하고, 검색 결과에서 바로 해당 장으로 이동합니다. |

컴포넌트는 특히 구현 순서가 중요합니다. 자식 개체에 안정적인 ID를 부여하고, 인스턴스마다 바꾼 속성을 따로 기록한 뒤 마스터 수정을 반영해야 합니다. 그래야 마스터에 아이콘을 하나 추가해도 각 장의 매출 수치가 유지됩니다. Figma에서도 컴포넌트가 노출하는 텍스트·표시 여부 등의 속성과 인스턴스별 변경 보존을 구분합니다. [Figma 컴포넌트 속성 문서](https://help.figma.com/hc/en-us/articles/5579474826519-Explore-component-properties)

**검증 과제는 세 개면 충분합니다.** `작년 제안서를 새 고객사용으로 바꾸기`, `월간 보고서의 KPI 카드 12개 갱신하기`, `세 팀의 자료에서 필요한 장만 합치기`입니다. 기존 방식과 XynxPPT 각각에서 **수정 시간 + 검토 시간 + PowerPoint에서 다시 고친 시간**을 합산합니다. 웹 편집에서 아낀 시간을 수신자가 다시 쓴다면 개선으로 계산하지 않습니다.

## 6개월차 — 내보내기 직전 검수와 정식 출시

**내보내기 버튼 옆에 ‘전달 전 검사’를 둡니다.** 경고를 누르면 문제 개체로 이동하고 사용자가 수정·허용할 수 있게 합니다. 첫 버전은 신뢰도 높게 잡을 수 있는 항목에 집중합니다.

- **화면 품질** — 텍스트 넘침, 슬라이드 밖으로 완전히 밀린 개체, 누락 이미지, 대체된 폰트, 가져오기 때 경고한 개체를 검사합니다. 의도적인 겹침과 장식 요소는 예외 처리합니다.
- **내용 검토** — 마지막 복구 지점 이후 바뀐 장을 모아 봅니다. 텍스트와 숫자는 전후 값을, 이동한 개체는 위치 변화를 보여줍니다. 팀장이 40장을 다시 넘기는 대신 바뀐 6장부터 확인할 수 있습니다.
- **접근성** — 슬라이드 제목, 이미지 대체 텍스트, 읽기 순서를 점검합니다. 특히 읽기 순서는 화면에 보이는 배치와 다를 수 있으므로, 내보낸 파일을 PowerPoint의 읽기 순서 창에서도 검증합니다. [Microsoft PowerPoint 읽기 순서 안내](https://support.microsoft.com/en-us/powerpoint/make-slides-easier-to-read-by-using-the-reading-order-pane)
- **큰 덱 성능** — 이미지가 많은 50장·100장 문서에서 첫 편집 가능 시간, 슬라이드 전환, 드래그 지연, 내보내기 시간, 메모리 사용량을 측정합니다. 측정 결과에 따라 썸네일 지연 렌더링, 이미지 중복 제거, 화면 밖 슬라이드 렌더링 생략 순서를 정합니다.
- **첫 사용 경험** — 시작 화면에서 `내 PPTX 열기`와 `예제로 체험`을 바로 제공합니다. 예제는 KPI 카드 하나를 수정하고 실제 PPTX를 내려받는 데 2분이면 충분하게 구성합니다.

**정식 출시 판단**은 초기 사용자에게 맡길 수 있습니다. 각자 가져온 실제 파일로 수정부터 전달까지 수행하고, 수신자가 PowerPoint에서 숫자와 차트를 다시 편집하게 합니다. 개발자의 도움 없이 반복해서 성공하고, 작업 손실이나 복구 경고가 없어야 합니다.

## 7~9개월차 — 월간 보고서를 다시 만드는 시간을 줄이기

첫 6개월 이후 가장 투자 가치가 높은 확장으로 **데이터 연결형 보고서**를 추천합니다. 표·차트·컴포넌트·네이티브 PPTX 출력이라는 기존 자산을 모두 활용하고, 다음 달에 제품을 다시 열 이유도 만듭니다.

**대표 경험**은 `이번 달 Excel 범위를 복사 → 지난달 보고서에 붙여넣기 → 바뀐 KPI·표·차트 확인 → 새 덱 생성`입니다.

1. **붙여넣기부터 시작합니다.** Excel 범위와 CSV를 읽어 열 이름·숫자·날짜·빈 셀을 미리 보여줍니다. `매출`, `증감률`, `기준월`을 한 번 연결하면 다음 달에 같은 연결을 재사용합니다.
2. **데이터와 표현을 분리합니다.** `매출 128000000`이라는 값과 `1.28억 원`이라는 표시 형식을 따로 보존합니다. 한 데이터를 KPI 카드와 차트가 함께 사용할 수 있게 합니다. 차트는 내보낸 뒤에도 PowerPoint에서 데이터를 수정할 수 있어야 합니다.
3. **갱신 전후 차이를 보여줍니다.** `숫자 18개 변경 · 신규 지점 2개 · 연결되지 않은 열 1개`를 표시합니다. 열 이름 변경, 단위 변경, 빈 숫자를 발견하면 어떤 슬라이드가 영향을 받는지 보여줍니다.
4. **템플릿을 문서로 저장합니다.** 레이아웃, 공통 스타일, 컴포넌트, 데이터 연결을 한 묶음으로 저장합니다. 보고서 발행 시에는 날짜가 붙은 새 덱을 만들어 지난달 납품본을 보존합니다.

여기서 중요한 지표는 템플릿 생성 건수보다 **다음 보고 주기의 재사용률**입니다. 8월에 템플릿을 만든 사용자가 9월에 자기 데이터로 다시 보고서를 발행했다면 반복 업무를 실제로 해결한 것입니다.

## 10~12개월차 — 팀 검토와 AI 편집

이 시점에는 초기 사용자가 겪는 병목에 따라 투자 비중을 나눕니다.

| 사용 관찰 | 먼저 개발할 기능 | 성공 기준 |
|---|---|---|
| 파일을 메신저로 주고받으며 수정 지시가 흩어짐 | 슬라이드·개체에 고정된 댓글, 검토용 스냅샷, 해결 상태, 두 버전 비교 | 검토자가 특정 버전의 특정 숫자를 지적하고, 작성자가 수정 후 해결 처리 |
| 같은 덱에서 편집 충돌이 반복됨 | 문서 공유 권한, 편집자 표시, 변경 기록을 갖춘 공동 편집 | 두 사람이 같은 장을 수정한 뒤 재접속해도 변경과 작성자를 추적 |
| 데이터 갱신 후 문구를 손보는 데 시간이 많이 듦 | 기존 MCP를 이용한 선택 영역 편집, 변경안 미리보기, 승인과 일괄 취소 | `이번 달 실적 요약을 갱신해 줘`라는 요청이 지정된 장만 바꾸고 수치는 연결된 데이터와 일치 |
| 레이아웃을 정돈하는 데 시간이 많이 듦 | AI가 넘침·정렬·간격 문제를 찾아 개체 단위 수정안 제시 | 사용자가 변경 이유와 결과를 보고 항목별로 적용하거나 되돌림 |

AI 기능의 첫 대표 명령으로는 **“지난달 보고서에서 이번 달 데이터로 바뀐 슬라이드만 찾아서 요약 문구 초안을 보여줘”**를 권합니다. 기존 문서, 이번 달 데이터, 변경 이력, 편집 대상이 모두 분명해서 결과를 검증할 수 있습니다. 이를 위해서는 앞 단계에서 만든 안정적인 개체 ID, 복구 기록, 데이터 연결, 웹·MCP 출력 일치가 먼저 갖춰져야 합니다.

## 바로 착수할 첫 10영업일

| 일정 | 할 일 | 남겨야 할 결과 |
|---|---|---|
| 1~2일 | 현재 저장 결함 3건을 자동 테스트로 재현하고 Windows 테스트 실행을 정비 | 같은 명령으로 재현 가능한 실패 테스트와 기존 기능 기준선 |
| 3~4일 | 문서 부재·읽기 실패를 구분하고, 쓰기 실패를 UI까지 전달 | 원본 보존, 정확한 저장 표시, 실패 시 JSON 사본 다운로드 |
| 5~6일 | 문서 버전 검사와 두 탭 충돌 사본 도입 | 두 탭에서 서로 다른 편집을 한 뒤 양쪽 내용을 회수하는 테스트 |
| 7일 | 브리지 연결 검증과 서비스 워커 캐시 삭제 범위 수정 | 허용된 클라이언트와 자기 앱 캐시를 대상으로 동작하는 검증 |
| 8~9일 | 실제 PPTX 5개로 첫 왕복 검증, 사용자 3명의 반복 수정 작업 관찰 | 슬라이드별 손실 목록, 기존 작업 시간, 반복해서 등장한 불편 |
| 10일 | 가장 자주 발생한 변환 문제 하나를 고치고 가져오기 보고서 첫 화면 구현 | 실제 파일 하나에서 `문제 발견 → 해당 장 이동 → 수정 → PowerPoint 재확인`까지 되는 데모 |

**제 판단으로 XynxPPT의 가장 큰 기회는 ‘두 번째 편집’입니다.** 첫 덱을 만드는 도구는 많지만, 사용자는 다음 달에도 그 파일을 열어 숫자를 바꾸고, 다른 팀의 슬라이드를 합치고, 누군가에게 다시 넘겨야 합니다. **6개월 안에 이 반복 작업 하나를 확실히 이기고, 1년 안에 같은 팀이 세 번째 보고서도 XynxPPT로 발행하게 만드는 것**을 최종 목표로 두겠습니다.

> 그리고 필요한 기존 자료들을 금방 찾을 수 있게 검색되고 구조화 되는거까지 고려가 되려나? 어떤 식이 좋을까?
> 예를들면 동일한 자료를 여러번 만들었는데, 그 중 가장 최신 또는 특정버전의 슬라이드를 가져오고 싶을때&#x20;
> 자료가 너무 많으면 찾기가 쉽지않거든

네. 이 요구를 넣으면 로드맵의 중심이 조금 바뀝니다. 앞서 제안한 **‘덱 전체 찾기’는 지금 열어 둔 파일 안에서 검색하는 기능**입니다. 말씀하신 작업에는 **여러 PPTX에 흩어진 슬라이드를 한곳에서 찾고, 버전을 비교한 뒤, 필요한 장만 현재 덱으로 가져오는 ‘슬라이드 자료함’**이 필요합니다. 반복해서 자료를 만드는 사용자에게는 이게 가장 먼저 체감할 차별점이라고 봅니다.

## 실제로는 이렇게 쓰면 좋겠습니다

4월 고객 제안서를 만드는 중에 **지난번에 썼던 요금표**가 필요하다고 해보겠습니다. 편집기에서 `슬라이드 가져오기`를 누르고 `A사 요금표`를 검색합니다. 파일 이름을 기억할 필요는 없습니다.

검색 결과는 비슷한 썸네일 12장을 늘어놓는 대신, 다음처럼 보여줍니다.

| 검색 결과 | 보여줄 정보 | 바로 할 수 있는 일 |
|---|---|---|
| **A사 엔터프라이즈 요금표** · 버전 4개 | 최근 수정본 **4월 12일** · 최근 승인본 **3월 28일** | `최근 승인본 삽입` · `버전 4개 보기` |
| **A사 파일럿 요금표** · 버전 2개 | 파일럿 전용 · 최근 수정 **2월 10일** | `미리보기` · `삽입` |

첫 결과를 펼치면 **3월 28일 고객 전달본**과 **4월 12일 내부 검토본**을 나란히 볼 수 있습니다. `기본료 120만 원 → 150만 원`, `유지보수 항목 추가`처럼 바뀐 부분이 표시됩니다. 사용자가 원하는 장을 누르면 현재 덱에 삽입되고, 나중에도 **어느 파일의 어느 버전을 가져왔는지** 확인할 수 있습니다.

여기서 제일 중요한 설계 판단은 **‘최신’에 의미를 붙이는 것**입니다. 가장 늦게 수정한 파일, 가장 최근에 승인한 슬라이드, 실제 고객에게 마지막으로 보낸 자료는 서로 다를 수 있습니다. 특히 요금표·계약 조건·실적 수치에서는 이 차이가 큽니다.

## 자료는 세 층으로 구조화하는 게 좋습니다

| 구분 | 예시 | 역할 |
|---|---|---|
| **출처 파일** | `A사_제안서_0328_전달.pptx`의 14장 | 어디서 발견했는지 기록합니다. 같은 슬라이드가 사용된 파일을 모두 추적합니다. |
| **같은 슬라이드의 버전 묶음** | `A사 엔터프라이즈 요금표` | 제목을 고치거나 다른 덱에 복사했어도 같은 자료의 변천을 한곳에서 봅니다. |
| **특정 시점의 버전** | `3월 28일 고객 전달본` | 당시 내용·썸네일·출처를 고정해서, 몇 달 뒤에도 그 상태 그대로 가져옵니다. |

이 구조를 쓰면 **같은 장이 파일 10개에 그대로 복사된 경우**에는 `버전 1개 · 사용처 10곳`으로 보입니다. 반면 **가격을 두 번 바꿨다면** `버전 3개`로 보입니다. 이 둘을 구분해야 자료가 늘수록 검색 결과가 더 지저분해지는 문제를 막을 수 있습니다.

또 하나, **고객사별 변형은 별도 자료로 갈라질 수 있어야 합니다.** A사의 요금표를 복사해서 B사 전용 할인 조건을 만들었다면 B사 자료가 A사의 ‘최신 버전’이 되면 안 됩니다. `새 버전으로 저장`과 `독립 자료로 분리`를 제공하고, 분리 후에도 `A사 요금표에서 파생`이라는 출처를 남기는 편이 좋습니다.

## 검색은 자동으로, 정리는 필요한 만큼만

자료가 많은 사람에게 먼저 폴더와 태그를 정리하라고 하면 시작부터 부담입니다. 저는 다음 순서를 권합니다.

1. **기존 폴더 하나를 선택하면 바로 검색되게 합니다.** 파일명, 슬라이드 제목·본문, 표의 셀, 차트 제목·계열명, 발표자 노트, 폴더 경로를 색인합니다. 검색 결과에는 썸네일과 함께 `표 안에서 ‘유지보수’ 일치`처럼 **왜 이 장이 나왔는지** 보여줍니다. 한글은 `요금표`, `요금 표`처럼 띄어쓰기가 다른 경우도 찾게 합니다.
2. **필터는 사용자가 기억하는 단서에 맞춥니다.** `고객사`, `프로젝트`, `기간`, `승인·전달 상태`, `표·차트 포함`, `출처 폴더`가 유용합니다. “작년 하반기 A사에 보낸 것 중 막대차트 있던 장”처럼 제목을 모르는 상황에서도 범위를 줄일 수 있습니다.
3. **확실한 중복과 비슷한 후보를 다르게 취급합니다.** XynxPPT에서 복사한 장은 출처 ID를 이어받아 버전을 정확히 추적할 수 있습니다. 오래된 외부 PPTX는 그 이력이 없으므로 내용·배치·이미지 유사도로 후보를 제안합니다. 숫자 하나, 각주 하나만 달라도 다른 버전일 수 있으니 자동으로 합치지 않습니다.
4. **날짜의 근거를 표시합니다.** 오래된 PPTX를 오늘 폴더에 복사했다고 해서 내용까지 오늘 갱신된 것은 아닙니다. 과거 자료에는 `원본 파일 수정일`, `자료함에 추가한 날`, `사용자가 확인한 전달일`을 구분해 보여줍니다. 승인·전달 이력은 사용자가 표시했거나 기록이 있는 경우에만 붙입니다.

## 가져온 뒤의 동작도 중요합니다

**기본값은 ‘선택한 버전의 사본 삽입’**을 추천합니다. 이미 고객에게 보낸 제안서의 가격이 원본 요금표 수정 때문에 나중에 바뀌면 곤란합니다. 대신 편집 중인 덱에는 출처를 남겨 `이 장의 새 승인본이 있습니다`를 표시하고, 사용자가 차이를 본 뒤 교체하게 합니다. 이렇게 하면 **지난달 실제로 보낸 내용의 보존**과 **이번 달 작업에서 최신 자료 재사용**을 모두 만족시킬 수 있습니다.

## 로드맵에서는 앞으로 당기겠습니다

| 시점 | 출시 범위 | 검증할 사용자 작업 |
|---|---|---|
| **1개월차** | 저장 안정화와 함께 문서·슬라이드·버전·출처 ID 설계 | 장을 복사·병합·수정한 뒤에도 어디에서 왔는지 추적할 수 있음 |
| **2~3개월차** | 로컬 폴더 자료함, 슬라이드 단위 검색, 썸네일, 경로·날짜 필터, 선택 삽입 | 사용자 본인 자료에서 **파일명을 모르는 장**을 찾아 현재 덱에 넣음 |
| **4~5개월차** | 동일 사본 묶기, 버전 이력, 승인·전달 표시, 두 버전 비교 | **최신 수정본과 마지막 고객 전달본을 구별**해 요청받은 쪽을 선택함 |
| **6개월 이후** | 새 버전 알림, 변경된 파일만 재색인, 스캔·이미지 속 텍스트 검색, 자연어 검색 | 자료가 계속 쌓여도 이전에 쓴 장을 다시 찾고 안전하게 갱신함 |

첫 버전의 합격 기준은 단순하게 잡을 수 있습니다. **사용자가 자기 과거 자료에서 ① 가장 최근 승인한 요금표, ② 특정 고객에게 지난 분기에 보낸 장, ③ 제목은 모르지만 표 안의 단어 하나를 기억하는 장을 각각 30초 안에 찾아 정확한 버전으로 삽입하는가.** 30초는 제안 목표이므로 첫 사용자 테스트에서 현재 소요 시간과 함께 측정하면 됩니다.

제 우선순위는 **저장 안정화 → 슬라이드 자료함과 검색 → 버전 비교와 재사용 → 대량 편집 → AI 검색**입니다. 이 순서라면 사용자가 XynxPPT를 여는 이유가 하나 더 생깁니다. 새 발표자료를 만들 때뿐 아니라, **“전에 어디선가 썼던 그 한 장”이 필요할 때도 가장 먼저 여는 도구**가 됩니다.

> 그런데 이런 수준이 현재의 웹앱 스타일에서 간으한건가

**가능합니다. XynxPPT의 편집기는 지금처럼 정적 웹앱으로 유지하면서, ‘슬라이드 자료함’을 추가할 수 있습니다.** 개인 PC에서 선택한 폴더의 PPTX를 검색하고, 슬라이드를 비교하고, 원하는 장을 현재 덱에 넣는 기능까지는 서버 없이 구현할 수 있습니다. 다만 **폴더를 얼마나 자동으로 최신 상태로 유지할지**, **과거 파일의 버전을 얼마나 정확하게 식별할지**에 따라 한계가 달라집니다.

| 원하는 동작 | 현재 구조에서의 현실성 | 권장 방식 |
|---|---|---|
| 내 PPTX 여러 개에서 특정 장 검색 | **웹앱만으로 가능** | 사용자가 선택한 파일을 브라우저에서 읽고, 슬라이드별 제목·본문·표·출처를 IndexedDB에 색인 |
| 검색 결과에서 한 장만 가져오기 | **웹앱만으로 가능** | 기존 PPTX 가져오기·덱 병합 기능을 확장해 선택한 장과 필요한 리소스를 복사 |
| 최신본·특정 버전 비교 | **새로 쌓는 이력은 정확하게 가능** | 슬라이드 ID와 버전을 기록하고, 승인본·전달본은 사용자가 명시적으로 표시 |
| 오래된 파일 수백 개의 버전 관계 자동 복원 | **후보 추천까지 가능** | 동일 사본은 묶고, 유사한 장은 나란히 보여준 뒤 사용자가 관계를 확정 |
| 앱을 닫아도 폴더 변경을 계속 감지 | **로컬 프로그램이 적합** | 이미 있는 Python 브리지에 선택 폴더 감시와 증분 색인을 추가 |
| 팀원이 같은 자료함·승인 이력 사용 | **공유 저장소와 권한 관리 필요** | 팀 기능이 필요해질 때 서버 또는 조직의 공유 저장소 연결을 추가 |

### XynxPPT는 이미 절반의 재료를 갖고 있습니다

현재 앱은 브라우저에서 PPTX를 열어 **슬라이드별 객체로 해석**하고, 그 결과를 화면에 그리며, 다른 덱의 슬라이드를 **현재 덱에 병합**합니다. 따라서 검색을 위해 PPTX 처리기를 처음부터 다시 만들 필요는 없습니다. 새로 필요한 핵심은 **현재 열어 둔 덱이 바뀌어도 남아 있는 슬라이드 목록**입니다.

예를 들어 `A사 제안서.pptx`를 등록하면 자료함에는 각 장의 `출처 파일 · 장 번호 · 제목 · 검색용 텍스트 · 미리보기 · 버전 관계`를 기록합니다. 검색할 때마다 원본 PPTX 수십 개를 다시 열지 않고 이 목록에서 찾습니다. 원본 해석과 색인 생성을 백그라운드 작업으로 분리하면 편집 화면이 멈추는 것도 줄일 수 있습니다. 첫 화면은 기존 편집기에 **`자료함에서 가져오기` 버튼 하나**를 추가하는 정도면 됩니다.

### 실제 설계에서 가장 중요한 건 ‘원본을 어디에 두느냐’입니다

검색 결과가 뜨는 것과 **몇 달 뒤에도 그 버전을 그대로 가져오는 것**은 다른 문제입니다. 파일 경로와 썸네일만 저장하면 원본 파일이 이동하거나 덮어써졌을 때 예전 장을 복원할 수 없습니다. 반대로 모든 PPTX를 브라우저에 통째로 복제하면 저장 공간과 백업 부담이 커집니다.

그래서 **일반 자료는 색인하고, 중요한 버전은 보관하는 방식**을 추천합니다.

- **일반 자료**는 검색 텍스트·썸네일·출처를 저장합니다. 원본이 이동하면 검색 결과에서 `원본 다시 연결`을 제공합니다.
- **승인본·전달본**은 사용자가 지정할 때 복원 가능한 사본을 남깁니다. 초기에는 해당 시점의 원본 PPTX를 보관하는 편이 구현과 검증이 쉽습니다. 같은 파일의 여러 장을 승인해도 원본 사본은 하나만 보관하면 됩니다.
- **장기 보관 자료**에는 자료함 백업·복원을 제공합니다. 브라우저 프로필 삭제나 PC 교체 뒤에도 승인 이력과 원본을 되찾을 수 있어야 합니다. 이후 로컬 브리지를 쓰는 사용자에게는 일반 폴더를 보관 위치로 제공할 수 있습니다.

### ‘최신’은 기술보다 기록의 문제입니다

가령 `제안서_최종.pptx`와 `제안서_최종수정2.pptx`가 있고 두 번째 파일의 수정일이 더 늦더라도, 고객에게 실제로 보낸 파일은 첫 번째일 수 있습니다. **파일만 보고 과거의 승인·전달 사실까지 알아낼 수는 없습니다.** 이건 데스크톱 앱이나 AI를 도입해도 같습니다.

그래서 기존 자료에는 **`발견된 사본 중 최근 수정`**, 앞으로 앱에서 관리하는 자료에는 **`최근 승인본`**, **`A사에 전달한 버전`**을 구분해 보여주는 게 정확합니다. 사용자는 “제일 최근 파일”과 “그때 보낸 바로 그 장”을 각각 찾을 수 있습니다.

**제 추천은 웹앱을 유지하고, 기존 로컬 브리지를 선택형 확장으로 키우는 것입니다.** 먼저 웹만으로 **`폴더 선택 → 슬라이드 검색 → 출처 미리보기 → 한 장 삽입 → 특정 버전 보관`**까지 완성하세요. 그다음 본인 자료로 파일 수, 첫 색인 시간, 재검색 속도, 저장 용량을 측정하고, 반복 스캔이나 원본 관리가 병목일 때 브리지에 맡기면 됩니다. **지금 데스크톱 앱으로 갈아탈 이유는 없고, 지금 정해야 할 것은 슬라이드의 출처·버전·보관 방식입니다.**
