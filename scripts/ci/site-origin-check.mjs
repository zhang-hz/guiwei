/**
 * 预览站点同源检查：只按 URL 主机名识别 CDN/构建期域名，避免误伤普通文案。
 *
 * 职责：从文本中提取绝对 URL 或协议相对 URL（`http(s)://host`、`//host`），判断主机名
 * 是否包含 `cdn` 或命中构建期运营域名 `example.invalid`；用于预览构建产物扫描。
 *
 * 边界：不解析完整 URL、不访问网络、不修改输入；不检查路径、裸词或注释文案——管理台
 * `ops cdn ...`、`admin-ops-host-cdn` 等普通文本不应被当作非同源引用。
 *
 * 依赖方向：仅 Node 内置能力（纯字符串处理）；禁止依赖 CI 适配器、业务源码或文件系统。
 *
 * 关键不变量：
 * - 只看 URL 主机名（小写、去端口/用户信息），命中即返回首个完整 URL 片段；
 * - 路径中的 `cdn`（如 `https://example.com/cdn/a.js`）不算命中；
 * - 无 URL 或无禁止主机时返回 `null`，不抛错。
 */

/** URL 提取：`http(s)://` 或协议相对 `//` + 主机（允许端口/用户信息），不吞路径。 */
const SITE_URL_PATTERN = /(?:https?:)?\/\/([^\s/?#"'<>]+)((?:\/[^\s"'<>]*)?)/giu;

/** 禁止的构建期运营域名。 */
const FORBIDDEN_HOST_MARKER = 'example.invalid';

/**
 * 查找文本中的首个非同源 URL。
 *
 * 判定规则：提取 URL 的授权段（`user@host:port`），取主机名并转小写；主机名包含 `cdn`
 * 或 `example.invalid` 时命中。协议相对 URL（`//host/...`）同样检查；路径、裸词和注释不参与判定。
 *
 * @param {string} text 待扫描文本（构建产物内容）。
 * @returns {string | null} 命中的完整 URL 片段；未命中返回 null。
 */
export function findForbiddenSiteUrl(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  for (const match of text.matchAll(SITE_URL_PATTERN)) {
    const authority = match[1] ?? '';
    const host = authority.split('@').pop()?.split(':')[0]?.toLowerCase() ?? '';
    if (host.length === 0) continue;
    if (host.includes('cdn') || host.includes(FORBIDDEN_HOST_MARKER)) {
      // 去掉正文里紧跟 URL 的标点，返回可直接定位的 URL 片段。
      return match[0].replace(/[),.;]+$/u, '');
    }
  }
  return null;
}
