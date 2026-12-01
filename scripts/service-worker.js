// 建置時會附上本版 HTML、資源清單與專屬快取名稱。
const APP_ASSETS = new Set(ASSETS.map(({ path }) => path));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      // 確認下載的是本版檔案，避免發布途中把錯版資源快取成離線版。
      await cache.addAll(ASSETS.map(({ path, integrity }) => new Request(
        new URL(path, self.location.origin), { cache: 'reload', integrity },
      )));
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys().catch(() => []);
    const old = keys.filter((key) => key.startsWith('echo-shell-') && key !== CACHE);
    await Promise.allSettled(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function loadDocument(request) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.status < 500) return response;
  } catch {
    // 無網路時使用和已快取資源同一版的 HTML。
  }
  return new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function loadPublicAsset(request) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response.ok) return response;
  } catch {
    // 離線時使用安裝時備妥的範例與圖示。
  }
  return (await caches.match(request, { cacheName: CACHE })) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    event.respondWith(loadDocument(request));
  } else if (APP_ASSETS.has(url.pathname) && !url.search) {
    if (url.pathname.startsWith('/assets/')) {
      // 檔名包含內容雜湊的新資源，會直接走網路交給新畫面使用。
      event.respondWith(caches.match(request, { cacheName: CACHE }).catch(() => null)
        .then((cached) => cached || fetch(request)));
    } else {
      event.respondWith(loadPublicAsset(request));
    }
  }
});
