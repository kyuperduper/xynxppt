/* XynxPPT service worker — offline app shell (incl. PptxGenJS + JSZip bundles)
 *
 * 정적 호스트가 달라도(app.example.com/ 루트 서빙, example.github.io/repo/web/ 서빙)
 * 셸 목록은 전부 상대 경로라 그대로 동작합니다.
 *
 * 주의 — 리다이렉트된 응답은 캐시에 넣지 않습니다.
 * Cloudflare Pages는 정적 자산을 루트로 서빙할 때 `/index.html` 요청을 308로 `/`로
 * 리다이렉트합니다. 그 응답(redirected=true)을 캐시에 저장해 두면, 서비스 워커가
 * 탐색(navigation) 요청에 그대로 돌려줄 때 브라우저가 net::ERR_FAILED로 페이지를
 * 띄우지 못합니다(설치형 앱 시작 경로·바로가기·파일 연결 실행이 모두 여기로 옵니다).
 * 그래서 셸 목록에서도 './index.html' 대신 './'(디렉터리 인덱스)만 캐시합니다.
 */
const CACHE = 'xynxppt-v2.8.0-slide-appearance-1';
/* 이 앱이 소유한 캐시 접두사 — 같은 출처의 다른 앱 캐시는 절대 건드리지 않는다 */
const OWNED_CACHE_PREFIXES = ['xynxppt-', 'xynx-studio-shell-'];
function isOwnedCache(name) {
  return OWNED_CACHE_PREFIXES.some((p) => String(name).startsWith(p));
}
const shell = [
  './',
  './manifest.webmanifest',
  './css/app.css',
  './vendor/jszip.min.js',
  './vendor/pptxgen.bundle.js',
  './js/util.js',
  './js/pptx-envelope.js',
  './js/store.js',
  './js/chart.js',
  './js/model.js',
  './js/view.js',
  './js/inspector.js',
  './js/interact.js',
  './js/raster.js',
  './js/passthrough.js',
  './js/exporter.js',
  './js/importer.js',
  './js/report.js',
  './js/find_replace.js',
  './js/library.js',
  './js/gdrive.js',
  './js/local.js',
  './js/actions.js',
  './js/components.js',
  './js/contextmenu.js',
  './js/app.js',
  './js/desktop.js',
  './js/one-slide.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(shell)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => keys.filter((k) => k !== CACHE && isOwnedCache(k)))
      .then((stale) => Promise.all(stale.map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* 캐시에 넣어도 되는 응답인지: 200 + 같은 출처 + 리다이렉트를 거치지 않은 응답 */
function stashable(req, res, url) {
  return !!(res && res.ok && !res.redirected &&
    url.pathname.match(/\.(html|css|js|json|webmanifest|svg|png)$/));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   /* Drive / GIS calls go straight to the network */

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      /* 탐색 요청에 리다이렉트 응답은 돌려줄 수 없음 — 캐시 미스로 보고 네트워크로 넘깁니다 */
      if (hit && !(req.mode === 'navigate' && hit.redirected)) {
        /* refresh in the background so the next visit gets the newest files */
        try {
          fetch(req).then((res) => {
            if (stashable(req, res, url)) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          }).catch(() => {});
        } catch (e) { /* 탐색 모드 요청은 백그라운드 fetch가 거부될 수 있음 */ }
        return hit;
      }
      return fetch(req).then((res) => {
        if (stashable(req, res, url)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./'));
    })
  );
});
