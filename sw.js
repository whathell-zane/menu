/* LUMIÈRE 菜单 PWA service worker
   原则：菜品数据与图片永远实时从后台加载，绝不缓存、绝不显示旧图；
   这里只缓存页面外壳（index / manifest / 图标），断网时也能打开菜单框架。 */
const CACHE = 'lumiere-shell-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 跨域请求（CDN 镜像、字体等）一律直连网络，不经缓存
  if (url.origin !== self.location.origin) return;

  // 菜品数据与后台图片：永远实时加载，绝不进缓存（宁可空着等新图，也不显示旧图）
  if (url.pathname.includes('/data/') || url.pathname.includes('/images/')) return;

  // 页面导航：网络优先，保证拿到最新版页面；断网时用缓存的外壳打开
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html', { ignoreSearch: true }))
    );
    return;
  }

  // manifest / 图标等静态外壳文件：缓存优先，后台更新
  if (/\.(?:webmanifest|png|ico|svg)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((hit) => {
        const refresh = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => hit);
        return hit || refresh;
      })
    );
  }
  // 其余同源请求直连网络
});
