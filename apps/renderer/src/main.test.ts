/**
 * 渲染服务 HTTP 边界负向测试（不启动 WebKit）。
 *
 * 职责：用假渲染服务驱动 `createRendererHandler`，验证 Bearer 鉴权、内容类型、请求体上限、
 * 4xx/5xx 错误脱敏、404 不回显路径与生产 token 强制；另验证服务启动前的 token 前置检查。
 *
 * 边界：不启动 Playwright、不访问网络、不写文件；只监听 127.0.0.1 随机端口并在 finally 关闭。
 *
 * 依赖方向：Node 内置 http + vitest + main/service 类型；不依赖真实渲染器。
 */
import { createServer, type Server } from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import { RENDER_INTERNAL_MESSAGE, RENDER_MAX_BODY_BYTES } from "./guard.js";
import { createRendererHandler, startRendererService } from "./main.js";
import { RendererError as RendererErrorClass } from "./protocol.js";
import { readConfig, type ClayRenderService, type RenderServiceConfig } from "./service.js";

/** 假渲染服务：只实现 handler 消费的成员。 */
function fakeService(overrides: Partial<Record<keyof ClayRenderService, unknown>> = {}) {
  return {
    isClosed: false,
    rendererVersion: "test-renderer/1",
    rendererPlatform: "linux-x64",
    runtimeSha256: "a".repeat(64),
    ready: () => ({ ok: true }),
    getMetrics: () => ({
      renders: 0,
      failures: 0,
      renderMsTotal: 0,
      renderMsMax: 0,
      lastRenderMs: 0,
      queueRejections: 0,
      browserRestarts: 0,
      active: 0,
    }),
    render: async () => {
      throw new Error("未配置");
    },
    close: async () => undefined,
    ...overrides,
  } as unknown as ClayRenderService;
}

/** 启动仅监听回环的测试服务器。 */
async function startTestServer(service: ClayRenderService, config: RenderServiceConfig): Promise<{ server: Server; origin: string }> {
  const server = createServer(createRendererHandler(service, config));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { server, origin: `http://127.0.0.1:${port}` };
}

/** 关闭服务器。 */
async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** 测试配置（默认无 token）。 */
function config(token: string | null = null): RenderServiceConfig {
  return { ...readConfig({ NODE_ENV: "test" }), token, requireToken: false };
}

const servers: Server[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server !== undefined) await closeServer(server);
  }
});

describe("renderer HTTP 边界", () => {
  it("配置 token 时拒绝缺失/错误 Bearer 且不泄漏期望值", async () => {
    const { server, origin } = await startTestServer(fakeService(), config("correct-token"));
    servers.push(server);
    for (const headers of [{}, { authorization: "Bearer wrong-token" }]) {
      const response = await fetch(`${origin}/v1/render`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: "{}",
      });
      expect(response.status).toBe(401);
      const text = await response.text();
      expect(text).toContain("RENDER_UNAUTHORIZED");
      expect(text).not.toContain("correct-token");
    }
  });

  it("拒绝非 application/json 与超过 512KB 的请求体", async () => {
    const { server, origin } = await startTestServer(fakeService(), config("token"));
    servers.push(server);
    const wrongType = await fetch(`${origin}/v1/render`, {
      method: "POST",
      headers: { "content-type": "text/plain", authorization: "Bearer token" },
      body: "{}",
    });
    expect(wrongType.status).toBe(415);
    expect(await wrongType.text()).toContain("RENDER_UNSUPPORTED_MEDIA_TYPE");

    const oversized = await fetch(`${origin}/v1/render`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer token" },
      body: JSON.stringify({ padding: "x".repeat(RENDER_MAX_BODY_BYTES) }),
    });
    expect(oversized.status).toBe(413);
  });

  it("5xx 不返回内部路径或堆栈，404 不回显路径", async () => {
    const { server, origin } = await startTestServer(
      fakeService({
        render: async () => {
          throw new Error("ENOENT /home/node/secret-project/.env");
        },
      }),
      config(),
    );
    servers.push(server);
    const failed = await fetch(`${origin}/v1/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(failed.status).toBe(500);
    const text = await failed.text();
    expect(text).toContain("RENDER_INTERNAL");
    expect(text).toContain(RENDER_INTERNAL_MESSAGE);
    expect(text).not.toContain("/home/node");
    expect(text).not.toContain("ENOENT");
    const missing = await fetch(`${origin}/does-not-exist`);
    expect(missing.status).toBe(404);
    const missingText = await missing.text();
    expect(missingText).not.toContain("does-not-exist");
  });

  it("超时映射为 504 并保留可重试语义", async () => {
    const { server, origin } = await startTestServer(
      fakeService({
        render: async () => {
          throw new RendererErrorClass(504, "RENDER_TIMEOUT", "渲染超时（视角 hero）", true);
        },
      }),
      config(),
    );
    servers.push(server);
    const response = await fetch(`${origin}/v1/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(504);
    const text = await response.text();
    expect(text).toContain("RENDER_TIMEOUT");
    expect(text).toContain("渲染超时");
  });
});

describe("生产 token 前置检查", () => {
  it("production 且 token 为空时启动失败", async () => {
    const production = { ...readConfig({ NODE_ENV: "production" }), token: null, requireToken: true };
    await expect(startRendererService(production)).rejects.toThrow(/RENDERER_TOKEN/u);
  });
});
