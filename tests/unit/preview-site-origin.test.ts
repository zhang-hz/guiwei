/**
 * 预览站点同源检查的纯函数契约。
 *
 * 职责：覆盖 `findForbiddenSiteUrl` 的放行/拦截集合，确保只按 URL 主机名判定，
 * 不把管理台 `ops cdn ...` 等普通文案误判为 CDN 引用。
 *
 * 边界：不构建站点、不访问文件系统/网络；只验证文本提取与主机名判定。
 *
 * 依赖方向：Node 内置模块 + vitest + `scripts/ci/site-origin-check.mjs`。
 *
 * 关键不变量：路径中的 `cdn` 与裸词不命中；绝对/协议相对 URL 的 CDN 主机与
 * `example.invalid` 主机必须命中并返回完整 URL 片段。
 */
import { describe, expect, it } from "vitest";

// @ts-expect-error 纯函数模块为无类型声明的 .mjs，测试以运行时导出契约为准
import { findForbiddenSiteUrl } from "../../scripts/ci/site-origin-check.mjs";

describe("预览站点同源检查", () => {
  it("放行管理台命令/文案、路径含 cdn、相对资源与注释", () => {
    for (const text of [
      "ops cdn cert-renew",
      "admin-ops-host-cdn",
      "https://example.com/cdn/a.js",
      "assets/js/app.js",
      "// 注释",
      "const label = 'CDN 状态未采集';",
    ]) {
      expect(findForbiddenSiteUrl(text), text).toBeNull();
    }
  });

  it("拦截绝对与协议相对 URL 的 CDN 主机", () => {
    expect(findForbiddenSiteUrl("https://cdn.example.com/a.js")).toBe(
      "https://cdn.example.com/a.js",
    );
    expect(findForbiddenSiteUrl("//cdn.example.com/a.js")).toBe("//cdn.example.com/a.js");
    expect(findForbiddenSiteUrl("https://foo.cdn.example.com/a.js")).toBe(
      "https://foo.cdn.example.com/a.js",
    );
  });

  it("拦截构建期运营域名，并从混合文本中只返回 URL 片段", () => {
    expect(findForbiddenSiteUrl('import("https://example.invalid/a.js")')).toBe(
      "https://example.invalid/a.js",
    );
    expect(findForbiddenSiteUrl("url(https://cdn.example.com:8443/a.js)")).toBe(
      "https://cdn.example.com:8443/a.js",
    );
  });

  it("空文本没有命中", () => {
    expect(findForbiddenSiteUrl("")).toBeNull();
  });
});
