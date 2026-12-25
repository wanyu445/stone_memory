// 安装入口与静态资源的离线壳；接口请求始终走网络，不缓存记忆正文。
const CACHE = 'stone-memory-shell-v1';
const SCOPE = new URL('./', self.registration.scope);
const SHELL = new URL('index.html', SCOPE).href;
const asset = name => new URL('assets/install/' + name, SCOPE).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled([
      cache.add(SHELL),
      cache.add(asset('stone-192.png')),
      cache.add(asset('stone-512.png')),
      cache.add(asset('stone-mask-512.png')),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('stone-memory-shell-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 记忆数据、登录态和构建版本轮询不能从缓存读。
  const apiPath = new URL('api/', SCOPE).pathname;
  if (url.pathname.startsWith(apiPath)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try { return await fetch(request); }
      catch (error) {
        const cached = await caches.match(SHELL);
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  const staticRoot = new URL('v/', SCOPE).pathname;
  if (url.pathname.startsWith(staticRoot)) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        cache.put(request, response.clone());
      }
      return response;
    })());
  }
});
