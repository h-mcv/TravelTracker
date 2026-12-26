// Network first, so a new deploy shows up at once; the saved copy is for being offline or on a very weak signal.
const CACHE = 'flightlog-v5';
const SHELL = ['/', 'styles.css', 'manifest.webmanifest', 'vendor/geo.js', 'data/airports.json', 'data/world.json', 'data/iso.json',
  'icons/icon-180.png', ...['app', 'api', 'add', 'airports', 'continents', 'countries', 'demo', 'dom', 'friends', 'journey', 'logic', 'map', 'people', 'places', 'replay', 'sheets', 'wrapped']
    .map(f => `js/${f}.js`)];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|auth)\//.test(url.pathname)) return;
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  const fresh = fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  });
  const slow = new Promise(resolve => setTimeout(resolve, 4000)).then(saved);
  e.respondWith(Promise.race([fresh, slow.then(copy => copy || fresh)]).catch(() => saved()));
});
