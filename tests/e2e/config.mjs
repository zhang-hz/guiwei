/**
 * E2E 基座配置：路径、基础 URL、产物目录与生产构建目录。
 *
 * URL 构造约束（BrowserRouter 迁移后）：
 * - 应用使用 pathname 路由（`/m`、`/admin`、`/cabinets/:id`），不再使用 hash 路由；
 *   `buildAppUrl` 因此以 pathname 为主，可附加 base path（部署子路径）与查询参数；
 * - 基础地址默认只允许本机开发地址；局域网开发主机必须由 `GUIWEI_E2E_ALLOWED_ORIGIN`
 *   显式声明（例如 `.51` 预览），避免测试默认指向外部站点或部署实例；
 * - 产物写入 tests/e2e/test-results/（gitignore 排除），生产构建读取 apps/web/dist/。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录：本文件位于 `<repo>/tests/e2e/`。 */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** E2E 产物根目录（截图/日志；运行开始时会被清空）。 */
export const ARTIFACTS_DIR = path.join(REPO_ROOT, 'tests/e2e/test-results');

/** 生产构建产物目录（bundle 扫描与 preview 服务使用）。 */
export const WEB_DIST_DIR = path.join(REPO_ROOT, 'apps/web/dist');

/** 默认开发服务地址；与 apps/web/vite.config.ts 的 dev 端口一致。 */
export const DEFAULT_BASE_URL = 'http://127.0.0.1:5177';

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * 读取显式允许的局域网来源；未配置时返回 null。
 *
 * @returns {string | null} 规范化的 origin（如 `https://192.0.2.51`）或 null。
 */
function allowedOrigin() {
  const raw = process.env.GUIWEI_E2E_ALLOWED_ORIGIN;
  if (raw === undefined || raw.trim().length === 0) return null;
  try {
    return new URL(raw.trim()).origin;
  } catch {
    throw new Error(`GUIWEI_E2E_ALLOWED_ORIGIN 不合法：${raw}`);
  }
}

/**
 * 解析并校验 E2E 基础地址：默认只接受本机回环；局域网开发主机必须与
 * `GUIWEI_E2E_ALLOWED_ORIGIN` 完全一致（一次性验收用，不放宽默认值）。
 * 显式参数优先于环境变量，便于门禁临时指定端口。
 */
export function resolveBaseUrl(explicitBaseUrl) {
  const raw = explicitBaseUrl ?? process.env.GUIWEI_E2E_BASE_URL ?? process.env.BASE_URL ?? DEFAULT_BASE_URL;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`E2E 基础地址不合法：${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`E2E 基础地址只允许 http/https，实际为 ${parsed.protocol}`);
  }
  if (LOCAL_HOSTNAMES.has(parsed.hostname)) return parsed.origin;
  const allowed = allowedOrigin();
  if (allowed !== null && parsed.origin === allowed) return parsed.origin;
  throw new Error(
    `E2E 默认只允许本机开发地址（127.0.0.1/localhost/::1）；访问局域网开发主机需设置 GUIWEI_E2E_ALLOWED_ORIGIN，实际为 ${parsed.hostname}`,
  );
}

/**
 * 构造原型应用的稳定访问 URL（BrowserRouter pathname 路由）。
 *
 * @param {string} baseUrl 已校验的服务地址（可带部署子路径）。
 * @param {object} [options]
 * @param {string} [options.path='/'] 应用路由路径（如 `/spaces`、`/cabinets/cab-wardrobe`）。
 * @param {string} [options.basePath] 部署子路径；缺省用 baseUrl 自身的 pathname。
 * @param {Record<string, string|number|boolean|undefined|null>} [options.query] 附加查询参数。
 * @param {string} [options.hash] 可选 hash（如锚点）；应用路由不使用 hash。
 * @param {boolean} [options.still=true] 截图/回归确定性参数 still=1（冻结动效）。
 * @param {string} [options.mood] 主题 mood（porcelain/studio/dusk）。
 * @param {string} [options.device] 显式设备档（iphone/ipad-landscape/ipad-portrait/desktop）。
 * @param {Record<string, string|number|boolean|undefined|null>} [options.extraQuery] 兼容旧调用方的附加参数。
 * @param {string} [options.hashPath] 旧调用方的 hash 路由参数；BrowserRouter 下映射为 path。
 */
export function buildAppUrl(baseUrl, options = {}) {
  const {
    path: routePath = '/',
    basePath,
    query = {},
    hash,
    still = true,
    mood,
    device,
    extraQuery = {},
    hashPath,
  } = options;

  const url = new URL(baseUrl);
  const base = (basePath ?? url.pathname).replace(/\/+$/u, '');
  const rawPath = hashPath ?? routePath;
  const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  url.pathname = `${base}${normalizedPath}`.replace(/\/{2,}/gu, '/');

  // still=1 是截图/回归的确定性入口；mood/device 可显式覆盖以固定主题与设备档。
  if (still) url.searchParams.set('still', '1');
  if (mood) url.searchParams.set('mood', mood);
  if (device) url.searchParams.set('device', device);
  for (const [key, value] of Object.entries(extraQuery)) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    url.searchParams.set(key, String(value));
  }
  url.hash = hash ?? '';
  return url.toString();
}
