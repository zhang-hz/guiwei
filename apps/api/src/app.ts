import { clay } from '@guiwei/backend';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';

import type { ApiDependencies } from './deps.js';
import { registerErrorHandler } from './plugins/errors.js';
import { registerRequestContext, resolveRequestId } from './plugins/request-context.js';
import { registerRequestSecurity } from './plugins/request-security.js';
import { registerApiRoutes } from './routes/index.js';

/**
 * API 应用工厂（插件装配与路由注册）。
 *
 * 职责：按固定顺序装配传输层能力：
 * 1. 请求上下文（requestId + AsyncLocalStorage）与全局错误映射（Problem+JSON）；
 * 2. 来源校验与路由注册框架（健康检查 + 任务路由；各模块在此扩展）；
 * 3. 以部署配置初始化模型资产公开 URL（必须在注册路由前完成）；
 * 4. 测试扩展路由（生产为空）。
 *
 * 约束：本工厂不读取 `process.env`、不创建连接池；全部依赖由组合根（`server.ts`）注入，
 * 测试可构造可控依赖（静默日志、假会话、独占测试库）；Worker/CLI 不执行第 3 步。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §3.1、§3.4、§11.3。
 *
 * @param deps API 依赖容器。
 * @returns 已就绪（`ready`）的 Fastify 实例；调用方负责 listen/close。
 */
export async function buildApiServer(deps: ApiDependencies): Promise<FastifyInstance> {
  const app = Fastify({
    // 依赖中的 logger 由 createLogger 创建（pino 实例），此处按 Fastify 的 Logger 类型收窄。
    loggerInstance: deps.logger as unknown as FastifyBaseLogger,
    // 应用层不设请求体上限（Fastify 只接受正整数，取安全整数上限等价于不限制）；
    // 结构 JSON 的业务上限仍由各端点 schema 单独约束。
    bodyLimit: Number.MAX_SAFE_INTEGER,
    // 请求 ID 在请求创建时确定：合法客户端 X-Request-Id 透传，否则服务端生成；
    // 同一 ID 用于 Fastify 日志键 reqId、响应头与 AsyncLocalStorage 上下文。
    requestIdHeader: false,
    genReqId: (rawRequest) => resolveRequestId(rawRequest.headers),
    trustProxy: false,
    // 接收整个请求不设总时长上限：上传体积固定但链路上传耗时不受服务端控制，不能由
    // Node 默认的请求接收超时截断。Fastify 5 默认值本身为 0，这里显式固定，避免升级时
    // 默认值变化在生产变成不可见的 408；慢请求头仍由 Node headersTimeout 约束，
    // 请求体仍由各上传端点的 bodyLimit 与入口请求体上限约束。
    requestTimeout: 0,
  });

  app.decorate('deps', deps);

  registerRequestContext(app);
  registerErrorHandler(app);
  // 来源校验先于业务鉴权与请求体解析：跨站/缺来源的写请求不会进入任何业务处理器。
  registerRequestSecurity(app);
  // 模型资产 URL 属于 API 组合根的部署配置：必须在注册路由前配置；未配置时保持同源私有路径。
  // Worker/CLI 不调用本函数，避免把 CDN 基址固化到无客户端消费方的进程。
  clay.configureModelAssetBaseUrl(deps.config.cdnBaseUrl);
  registerApiRoutes(app);

  for (const extension of deps.extensions ?? []) {
    extension(app);
  }

  await app.ready();
  return app;
}
