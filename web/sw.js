/* XynxPPT service worker — offline app shell (incl. PptxGenJS + JSZip bundles) */
const CACHE = 'xynxppt-v2.4.0';
const shell = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './vendor/jszip.min.js',
  './vendor/pptxgen.bundle.js',
  './js/util.js',
  './js/store.js',
  './js/chart.js',
  './js/model.js',
  './js/view.js',
  './js/inspector.js',
  './js/interact.js',
  './js/raster.js',
  './js/exporter.js',
  './js/importer.js',
  './js/gdrive.js',
  './js/local.js',
  './js/actions.js',
  './js/components.js',
  './js/contextmenu.js',
  './js/app.js',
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
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   /* Drive / GIS calls go straight to the network */

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) {
        /* refresh in the background so the next visit gets the newest files */
        fetch(req).then((res) => {
          if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        }).catch(() => {});
        return hit;
      }
      return fetch(req).then((res) => {
        if (res && res.ok && url.pathname.match(/\.(html|css|js|json|webmanifest|svg|png)$/)) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
