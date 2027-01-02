/**
 * 归位 Service Worker：应用壳缓存、静态资源运行时缓存与离线导航回退。
 *
 * 策略：
 * - 安装：预缓存入口文档与品牌静态资源；单个资源失败不阻断安装；
 * - 导航请求：网络优先，成功后把入口文档写回缓存；失败时回退缓存的应用壳，
 *   没有壳缓存则返回内置离线页（不依赖额外 public 文件）；
 * - 同源静态资源（/assets/*、/static/*、图片、manifest）：缓存优先，回源成功后写入缓存；
 *   CDN 化后的构建产物位于其它源，由 `url.origin !== self.location.origin` 直接放行，
 *   不进入本 Worker 缓存（CDN 边缘缓存负责，避免双份存储与跨域缓存污染）；
 * - 字体（`destination === "font"`）例外：无论同源还是 CDN 跨源都缓存优先，回源成功后写入；
 *   字体是“统一字形”的离线前提，且带内容 hash、不可变，缓存后无需失效逻辑；
 * - 扫码 WASM（`/assets/wasm/*.wasm`）与字体同样例外：无论同源还是 CDN 跨源都缓存优先，
 *   首次扫码加载后离线也能识别；资产带内容 hash、不可变，缓存后无需失效逻辑；
 * - `/api/`、健康检查与 `/sw.js` 一律绕过，接口缓存由 TanStack Query 持久化负责；
 * - 激活：删除旧版本缓存并立即接管，配合页面发送 SKIP_WAITING 实现“提示后更新”。
 *
 * 版本：CACHE_VERSION 变化时整代淘汰旧缓存；修改缓存策略但保留同一版本也能更新脚本，
 * 但旧缓存会继续复用，因此策略变化必须同步提升版本。
 */
const CACHE_PREFIX = "guiwei-shell";
// v4：字体与扫码 WASM 均按路径/类型做跨源 cache-first，缓存策略变化必须整代淘汰旧缓存。
const CACHE_VERSION = "v4";
const CACHE_NAME = `${CACHE_PREFIX}-${CACHE_VERSION}`;
const SHELL_URLS = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg", "/icons.svg"];
const RUNTIME_MAX_ENTRIES = 120;

/** 安装：尽力预缓存应用壳；离线时安装照常完成（后续访问会补齐）。 */
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        SHELL_URLS.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: "reload" }));
          } catch {
            // 单个资源缺失不应导致整个 Service Worker 安装失败。
          }
        }),
      );
    })(),
  );
});

/** 激活：删除旧版本缓存，立即接管已打开的页面。 */
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(`${CACHE_PREFIX}-`) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/** 页面确认更新后跳过等待，由新 Worker 接管并触发 controllerchange。 */
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

/** 内置离线页：仅在应用壳尚未缓存时使用。 */
function offlineDocument() {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>归位 · 离线</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #f4ede1; color: #3d3328;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", sans-serif;
  }
  main { max-width: 22rem; padding: 2rem 1.5rem; text-align: center; }
  h1 { margin: 0 0 .6rem; font-size: 1.35rem; }
  p { margin: 0 0 1.4rem; line-height: 1.6; color: #6f6355; }
  button, a {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: 2.6rem; padding: 0 1.2rem; border-radius: 999px;
    background: #b06f45; color: #fffaf2; text-decoration: none;
    border: 0; font-size: .95rem; font-weight: 600;
  }
</style>
</head>
<body>
  <main>
    <h1>暂时离线</h1>
    <p>归位需要网络才能同步家里的最新位置。恢复网络后重试，或返回已经缓存的页面。</p>
    <button type="button" onclick="location.reload()">重新加载</button>
  </main>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** 导航请求：网络优先，失败回退应用壳或内置离线页。 */
async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      // 深链的 HTML 与入口文档同构，缓存到固定键供离线导航复用。
      await cache.put("/index.html", response.clone());
    }
    return response;
  } catch {
    const cached = (await cache.match("/index.html")) || (await cache.match("/"));
    return cached || offlineDocument();
  }
}

/** 字体：缓存优先（同源与 CDN 跨源一致）；成功后写入并限制缓存条数。 */
async function handleFont(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone());
    await trimCache(cache);
  }
  return response;
}

/** 扫码解码器的本地 WASM 资产：同源与 CDN 跨源一致缓存优先。 */
function isScanWasm(pathname) {
  return pathname.includes("/assets/wasm/") && pathname.endsWith(".wasm");
}

/** 静态资源：缓存优先；成功后写入并限制缓存条数。 */
async function handleStatic(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone());
    await trimCache(cache);
  }
  return response;
}

/** 控制运行时缓存条目上限；入口文档与壳资源永不淘汰。 */
async function trimCache(cache) {
  const protectedUrls = new Set(SHELL_URLS.map((url) => new URL(url, self.location.origin).href));
  const keys = (await cache.keys()).filter((request) => !protectedUrls.has(request.url));
  if (keys.length <= RUNTIME_MAX_ENTRIES) return;
  await Promise.all(
    keys.slice(0, keys.length - RUNTIME_MAX_ENTRIES).map((request) => cache.delete(request)),
  );
}

/** 是否需要走静态缓存。 */
function isStaticAsset(pathname) {
  // 启动脚本不带内容 hash，交给网络与宿主入口的 no-cache 响应头，避免缓存优先导致版本陈旧。
  if (pathname === "/boot-poster.js") return false;
  if (pathname.startsWith("/assets/")) return true;
  if (pathname.startsWith("/static/")) return true;
  return /\.(?:css|js|mjs|woff2?|ttf|png|jpe?g|webp|svg|ico|json|webmanifest|wasm)$/i.test(pathname);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  // 字体先于跨源放行判断：CDN 字体同样进入缓存，离线时保持统一字形。
  if (request.destination === "font") {
    event.respondWith(handleFont(request));
    return;
  }

  const url = new URL(request.url);
  // 扫码 WASM 先于跨源放行判断：站点自己的 CDN 上的 WASM 也要在首次扫码后离线可用。
  if (isScanWasm(url.pathname)) {
    event.respondWith(handleStatic(request));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js") return;
  // 接口与运维探针不缓存：查询数据由 TanStack Query 的只读持久化承担。
  if (url.pathname.startsWith("/api/") || url.pathname === "/healthz" || url.pathname === "/readyz") {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (isStaticAsset(url.pathname)) {
    event.respondWith(handleStatic(request));
  }
});
