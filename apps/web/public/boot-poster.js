/**
 * 首屏模型快照（boot poster）启动脚本。
 *
 * 职责：在应用模块加载前，按 `/cabinets/<id>` 深链接把对应机柜海报设为全屏背景，减少路由切换
 * 到 3D 首帧之间的空白；失败时静默退出，由 React 加载流程接管。
 *
 * 边界：只读取当前 URL 与预置海报映射，按需注入单张 `<link rel="preload" as="image">`，
 * 不修改应用状态；以 public 根路径静态文件发布，由 `index.html` 以 `defer` 引用，
 * 不阻塞 HTML 解析。因此页面入口没有内联脚本，CSP 可保持 `script-src 'self'`
 * （无 unsafe-inline/哈希）。文件不带内容 hash，由宿主入口的 `no-cache` 与
 * Service Worker 不缓存该路径保证更新可见。
 *
 * 依赖方向：无业务依赖；被 `index.html` 以 `<script src="/boot-poster.js" defer>` 引用。
 */
(() => {
  try {
    // 深链接使用 BrowserRouter 的路径形式（服务端对非 /api 路径回退同一入口文档）。
    const match = window.location.pathname.match(/^\/cabinets\/([^/?#]+)/);
    const posters = {
      "cab-wardrobe": "/static/img/posters/cab-wardrobe.webp",
      "cab-drawer": "/static/img/posters/cab-drawer.webp",
      "cab-kitchen": "/static/img/posters/cab-kitchen.webp",
      "cab-bookshelf": "/static/img/posters/cab-bookshelf.webp",
      "cab-shoe": "/static/img/posters/cab-shoe.webp",
    };
    if (!match || !posters[match[1]]) return;
    if (new URLSearchParams(window.location.search).get("still") === "1") return;
    const element = document.getElementById("boot-poster");
    if (!element) return;
    // 只在这一条深链上预取当前柜体的一张海报；首页与其它路由不产生海报请求。
    // defer 脚本在 DOM 解析完成后执行，此时注入仍早于 React 模块渲染。
    const preload = document.createElement("link");
    preload.rel = "preload";
    preload.as = "image";
    preload.href = posters[match[1]];
    document.head.appendChild(preload);
    element.style.backgroundImage = 'url("' + posters[match[1]] + '")';
    element.dataset.visible = "1";
  } catch {
    // 首屏快照只是加速；失败时由 React 加载流程接管。
  }
})();
