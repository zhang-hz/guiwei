/**
 * Clay 渲染服务入口：HTTP（仅内网）+ 串行渲染。
 *
 * 端点（full-design 06 / 02）：
 * - `POST /v1/render`     JSON 请求 → `application/octet-stream` 二进制帧（receipt + WebP×N）
 * - `GET  /healthz`       进程存活
 * - `GET  /readyz`        WebKit/页面产物可用（含版本/sha 自检）
 * - `GET  /version`       版本回执
 * - `GET  /metrics`       Prometheus 文本指标
 *
 * 鉴权：配置了 `RENDERER_TOKEN` 时要求 `Authorization: Bearer <token>`；
 * 仅 compose 内网可达（不挂 Caddy 路由）。
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

import { CLAY_PRESET_VERSION, CLAY_THREE_VERSION, CLAY_VIEW_SET_VERSION } from "@guiwei/clay-render";

import { RENDER_INTERNAL_MESSAGE, RENDER_MAX_BODY_BYTES } from "./guard.js";
import { RendererError, type RenderRequest } from "./protocol.js";
import { ClayRenderService, readConfig, type RenderServiceConfig } from "./service.js";

/** 已启动的渲染服务句柄。 */
export interface RunningRenderer {
  readonly server: Server;
  readonly service: ClayRenderService;
  readonly url: string;
  close(): Promise<void>;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(text);
}

/** 判断 POST /v1/render 的内容类型是否可接受（application/json，可选 charset）。 */
function isJsonContentType(value: string | undefined): boolean {
  if (value === undefined) return false;
  return /^application\/json\s*(?:;\s*charset=utf-8)?\s*$/iu.test(value);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.byteLength;
    if (total > RENDER_MAX_BODY_BYTES) {
      throw new RendererError(413, "RENDER_INVALID_IR", `请求体超过 ${RENDER_MAX_BODY_BYTES} 字节`, false);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function assertAuthorized(request: IncomingMessage, config: RenderServiceConfig): void {
  if (config.token === null) return;
  const header = request.headers["authorization"];
  if (typeof header !== "string" || header !== `Bearer ${config.token}`) {
    throw new RendererError(401, "RENDER_UNAUTHORIZED", "缺少或错误的 Bearer token", false);
  }
}

function metricsText(service: ClayRenderService): string {
  const metrics = service.getMetrics();
  return [
    `# HELP clay_render_total 渲染请求总数`,
    `# TYPE clay_render_total counter`,
    `clay_render_total ${metrics.renders}`,
    `clay_render_failures_total ${metrics.failures}`,
    `clay_render_ms_last ${metrics.lastRenderMs}`,
    `clay_render_ms_max ${metrics.renderMsMax}`,
    `clay_render_ms_total ${metrics.renderMsTotal}`,
    `clay_render_queue_rejections_total ${metrics.queueRejections}`,
    `clay_render_browser_restarts_total ${metrics.browserRestarts}`,
    `clay_render_active ${metrics.active}`,
    "",
  ].join("\n");
}

/**
 * 创建 HTTP handler（不监听端口；测试可直接注入）。
 *
 * @param service 渲染服务。
 * @param config 配置（鉴权/端口）。
 */
export function createRendererHandler(
  service: ClayRenderService,
  config: RenderServiceConfig,
): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://renderer.local");
      try {
        if (request.method === "GET" && url.pathname === "/healthz") {
          json(response, 200, { ok: true, service: "guiwei-renderer" });
          return;
        }
        if (request.method === "GET" && url.pathname === "/readyz") {
          const readiness = service.ready();
          json(response, readiness.ok ? 200 : 503, {
            ok: readiness.ok,
            ...(readiness.reason === undefined ? {} : { reason: readiness.reason }),
            rendererVersion: service.rendererVersion,
            runtimeSha256: service.runtimeSha256,
          });
          return;
        }
        if (request.method === "GET" && url.pathname === "/version") {
          json(response, 200, {
            service: "@guiwei/renderer",
            rendererVersion: service.rendererVersion,
            platform: service.rendererPlatform,
            runtimeSha256: service.runtimeSha256,
            threeVersion: CLAY_THREE_VERSION,
            presetVersion: CLAY_PRESET_VERSION,
            viewSetVersion: CLAY_VIEW_SET_VERSION,
          });
          return;
        }
        if (request.method === "GET" && url.pathname === "/metrics") {
          const body = metricsText(service);
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
          response.end(body);
          return;
        }
        if (request.method === "POST" && url.pathname === "/v1/render") {
          assertAuthorized(request, config);
          if (service.isClosed) {
            throw new RendererError(503, "RENDER_QUEUE_FULL", "服务正在停止", true);
          }
          if (!isJsonContentType(request.headers["content-type"])) {
            throw new RendererError(415, "RENDER_UNSUPPORTED_MEDIA_TYPE", "只接受 application/json", false);
          }
          const body = await readBody(request);
          let payload: RenderRequest;
          try {
            payload = JSON.parse(body) as RenderRequest;
          } catch {
            throw new RendererError(400, "RENDER_INVALID_IR", "请求体不是合法 JSON", false);
          }
          const result = await service.render(payload);
          response.writeHead(200, {
            "content-type": "application/octet-stream",
            "content-length": result.frame.byteLength,
            "x-renderer-version": result.rendererVersion,
            "x-renderer-platform": result.platform,
            "x-request-id": result.receipt.requestId,
          });
          response.end(result.frame);
          return;
        }
        json(response, 404, { code: "RENDER_NOT_FOUND", message: "未知路径" });
      } catch (error: unknown) {
        if (error instanceof RendererError) {
          // 5xx 默认不返回内部路径/堆栈/供应商原文；超时/队列满属于安全且可重试的公开语义。
          const safeMessage =
            error.status >= 500 &&
            error.code !== "RENDER_TIMEOUT" &&
            error.code !== "RENDER_QUEUE_FULL" &&
            error.code !== "RENDER_ASSET_TOO_LARGE"
              ? RENDER_INTERNAL_MESSAGE
              : error.message;
          json(response, error.status, { code: error.code, message: safeMessage, retryable: error.retryable });
          return;
        }
        json(response, 500, { code: "RENDER_INTERNAL", message: RENDER_INTERNAL_MESSAGE, retryable: true });
      }
    })();
  };
}

/**
 * 启动渲染服务。
 *
 * @param config 配置覆盖（缺省环境变量）。
 * @returns 运行句柄（测试可 close）。
 */
export async function startRendererService(config: RenderServiceConfig = readConfig()): Promise<RunningRenderer> {
  if (config.requireToken && config.token === null) {
    throw new Error("生产环境必须配置 RENDERER_TOKEN（内部 Bearer 认证）");
  }
  const service = new ClayRenderService(config);
  const readiness = service.ready();
  if (!readiness.ok) {
    throw new Error(`渲染服务不可用：${readiness.reason ?? "未知原因"}`);
  }
  const server = createServer(createRendererHandler(service, config));
  // 限制请求头与请求体接收时间，避免慢连接长期占用唯一的渲染槽位。
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : config.port;
  const host = config.host === "0.0.0.0" ? "127.0.0.1" : config.host;
  const running: RunningRenderer = {
    server,
    service,
    url: `http://${host}:${port}`,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await service.close();
    },
  };
  return running;
}

/** 入口：直接 `node dist/main.js` 时启动并处理优雅停机。 */
const isEntry = (() => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return fileURLToPath(import.meta.url) === entry;
  } catch {
    return false;
  }
})();

if (isEntry) {
  const config = readConfig();
  startRendererService(config)
    .then((running) => {
      console.log(
        `[renderer] listening on ${running.url} (concurrency=${config.concurrency}, queue=${config.queueDepth}, ` +
          `batchReuse=${config.batchReuse}, token=${config.token === null ? "off" : "on"}, version=${running.service.rendererVersion})`,
      );
      const shutdown = (signal: string): void => {
        console.log(`[renderer] ${signal} received, draining…`);
        void running
          .close()
          .then(() => process.exit(0))
          .catch((error: unknown) => {
            console.error("[renderer] shutdown failed", error);
            process.exit(1);
          });
      };
      process.once("SIGTERM", () => shutdown("SIGTERM"));
      process.once("SIGINT", () => shutdown("SIGINT"));
    })
    .catch((error: unknown) => {
      console.error("[renderer] failed to start:", error);
      process.exitCode = 1;
    });
}
