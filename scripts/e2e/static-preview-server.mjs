#!/usr/bin/env node
/**
 * 冻结产物静态预览服务（E2E 专用）：从冻结的 dist 目录提供 SPA，并把 `/api` 反向代理到真实 API。
 *
 * 为什么不用 `vite preview` 直接指向仓库 dist：并行任务可能重新构建 `apps/web/dist`，
 * 正在运行的服务会混用新旧 chunk，页面路由随机 404；先把 dist 复制到临时目录再服务，
 * 即可在源码/构建产物被并行修改时保持单次 E2E 的前端快照稳定。
 *
 * 环境变量：
 *   GUIWEI_E2E_DIST_DIR   冻结的 dist 目录（必需）
 *   GUIWEI_E2E_PORT       监听端口（必需）
 *   GUIWEI_E2E_API_ORIGIN 真实 API 源（如 http://127.0.0.1:3110）
 */

import { createReadStream } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const distDir = process.env.GUIWEI_E2E_DIST_DIR;
const port = Number(process.env.GUIWEI_E2E_PORT);
const apiOrigin = process.env.GUIWEI_E2E_API_ORIGIN;

if (!distDir || !Number.isInteger(port) || !apiOrigin) {
  process.stderr.write('缺少 GUIWEI_E2E_DIST_DIR / GUIWEI_E2E_PORT / GUIWEI_E2E_API_ORIGIN\n');
  process.exit(2);
}

const api = new URL(apiOrigin);
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.webmanifest', 'application/manifest+json'],
  ['.map', 'application/json; charset=utf-8'],
]);

function proxy(request, response) {
  const target = http.request(
    {
      hostname: api.hostname,
      port: api.port,
      method: request.method,
      path: request.url,
      headers: { ...request.headers, host: api.host },
    },
    (upstream) => {
      response.writeHead(upstream.statusCode ?? 502, upstream.headers);
      upstream.pipe(response);
    },
  );
  target.on('error', (error) => {
    process.stderr.write(`[static-preview] API 代理失败：${error.message}\n`);
    if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' });
    response.end('bad gateway');
  });
  request.pipe(target);
}

async function fileAt(pathname) {
  const resolved = path.resolve(distDir, `.${pathname}`);
  if (!resolved.startsWith(path.resolve(distDir))) return null;
  try {
    const info = await stat(resolved);
    if (info.isFile()) return resolved;
  } catch {
    return null;
  }
  return null;
}

const server = http.createServer((request, response) => {
  if (request.url?.startsWith('/api/')) {
    proxy(request, response);
    return;
  }
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  void (async () => {
    const direct = await fileAt(pathname === '/' ? '/index.html' : pathname);
    const file = direct ?? (await fileAt('/index.html'));
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
      return;
    }
    response.writeHead(200, {
      'content-type': MIME.get(path.extname(file).toLowerCase()) ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    createReadStream(file).pipe(response);
  })().catch((error) => {
    response.writeHead(500, { 'content-type': 'text/plain' });
    response.end(String(error));
  });
});

// 预检：dist/index.html 必须存在；不存在时直接失败而不是静默 404。
await access(path.join(distDir, 'index.html')).catch(() => {
  process.stderr.write(`冻结产物缺少 index.html：${distDir}\n`);
  process.exit(2);
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`[static-preview] 已启动：${distDir} → http://127.0.0.1:${port}（API ${apiOrigin}）\n`);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) {
  process.once(signal, () => server.close(() => process.exit(0)));
}

