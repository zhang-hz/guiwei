/**
 * 前端消费的 OpenAPI 生成类型入口。
 *
 * 职责：从 `generated/schema.ts`（openapi-typescript 产物）导出按 schema 名或路径取用的类型工具，
 * 前端 DataSource 只从 `@guiwei/shared` 包入口消费类型，不手写第二套 DTO。
 *
 * 权威文档：ADR-150/154；`docs/architecture/implementation/data-and-api.md`（147 端点契约）。
 * 生成命令：`pnpm -w openapi:types`（`pnpm -w openapi:generate` 会连同 openapi.json 一起生成）。
 *
 * 约束：`generated/schema.ts` 是生成物，禁止手改；schema 变更后必须重新生成并提交生成物。
 * 手写业务类型仍以 `src/schemas/*` 的 Zod schema 推导类型为准，生成类型用于网络层与契约测试。
 */
import type { components, paths } from './generated/schema.js';

/** OpenAPI 全部组件 schema 的映射（键为组件名，如 `ItemDTO`）。 */
export type ApiSchemas = components['schemas'];

/** 按组件名取类型，例如 `ApiSchema<'ItemDTO'>`。 */
export type ApiSchema<Name extends keyof ApiSchemas> = ApiSchemas[Name];

/** OpenAPI 全部路径的映射（键为路径模板，如 `/cabinets/{id}/scene`）。 */
export type ApiPaths = paths;

/** 按路径与 HTTP 方法取响应类型；无响应体时为 `never`。 */
export type ApiResponse<
  Path extends keyof ApiPaths,
  Method extends keyof ApiPaths[Path],
> = ApiPaths[Path][Method] extends { responses: infer Responses }
  ? Responses extends Record<string | number, unknown>
    ? Responses
    : never
  : never;
