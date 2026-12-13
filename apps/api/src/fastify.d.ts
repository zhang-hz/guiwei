import type { ApiDependencies } from './deps.js';
import type { ValidatedInput } from './plugins/validation.js';

/**
 * Fastify 类型扩展：把依赖容器与已校验入参挂到实例/请求上。
 *
 * 说明：`deps` 由组合根在 `buildApiServer` 中装饰；`validated` 由路由注册框架写入，
 * 供 handler 与测试扩展复用，避免重复解析请求。
 */
declare module 'fastify' {
  interface FastifyInstance {
    /** API 依赖容器（配置、数据库、服务、会话解析器）。 */
    deps: ApiDependencies;
  }

  interface FastifyRequest {
    /** 由路由注册框架写入的已校验入参。 */
    validated?: ValidatedInput;
  }
}

export {};
