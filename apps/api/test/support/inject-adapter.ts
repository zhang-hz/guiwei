import type { FastifyInstance } from 'fastify';

import type { InjectableApp, InjectRequest, InjectResponse } from '../../../../tests/helpers/fastify-inject';

/**
 * Fastify inject 类型适配器。
 *
 * 背景：qa 的 `InjectableApp` 用最小结构描述 `inject(request)` 单签名，而 Fastify 5 的 `inject`
 * 带「回调 / Promise / 链式」多重载，结构类型不兼容（运行时完全兼容）。本适配器把 Fastify 实例
 * 收窄为测试基建期望的最小接口，避免在每个测试文件里散落 `as` 断言。
 *
 * @param app Fastify 实例。
 * @returns 可传给 `injectJson` 等测试辅助的最小接口。
 */
export function asInjectable(app: FastifyInstance): InjectableApp {
  return {
    inject: (request: InjectRequest) =>
      app.inject(request as never) as unknown as Promise<InjectResponse>,
  };
}
