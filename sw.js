/* Service worker: cache-first con revalidación en segundo plano (offline OK).
 * Subí VERSION cuando cambies archivos para forzar el refresco en la próxima visita. */
const VERSION = 'mealplanner-v5';
const RECURSOS = [
  './',
  './index.html',
  './styles.css',
  './js/app.js',
  './js/mealPlanner.js',
  './data/recipes.json',
  './data/nutricion.json',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './assets/img/logo.webp',
  './assets/img/atajo-receta.webp',
  './assets/img/atajo-heladera.webp',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(RECURSOS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const cacheP = caches.open(VERSION);
  // Revalidación en segundo plano (waitUntil se registra sincrónico, como pide la spec)
  const red = cacheP
    .then((cache) => fetch(req).then((res) => {
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    }))
    .catch(() => null);
  ev.waitUntil(red);

  ev.respondWith((async () => {
    const cache = await cacheP;
    const guardado = await cache.match(req, { ignoreSearch: true });
    if (guardado) return guardado;

    const res = await red;
    if (res) return res;
    if (req.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    return new Response('Sin conexión', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
});
