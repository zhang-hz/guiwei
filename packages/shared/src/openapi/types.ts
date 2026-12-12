/**
 * OpenAPI 生成类型：schema 注册项、端点注册项与文档结构。
 *
 * 职责：为 `packages/shared/src/openapi` 的注册表与生成器提供类型；
 * 域 DTO 只需要按本文件的形状登记，不直接拼接 OpenAPI 文档。
 *
 * 权威文档：ADR-150（`packages/shared` 的 Zod schema 是唯一机器可读契约源，OpenAPI 由 schema 生成）、
 * `docs/architecture/implementation/index.md` §8（契约门禁）、`docs/progress/implementation-plan.md` §4.2。
 *
 * 约束：注册名（schema name / operationId / path）必须全局唯一；端点只能引用已登记的 schema 名，
 * 生成器遇到悬空引用直接失败，不允许输出不完整文档。
 */
import type { z } from 'zod';

import type { PermissionTag } from '../permissions.js';

export type { PermissionTag };

/** OpenAPI 支持的 HTTP 方法集合；生成器按本顺序输出同一路径下的操作。 */
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** schema 生成方向：`input` 允许默认值字段省略，`output` 按响应必填性展开。 */
export type SchemaDirection = 'input' | 'output';

/** 可复用 schema 注册项；`name` 即 `components.schemas` 的键。 */
export interface OpenApiSchemaRegistration {
  /** 组件名（PascalCase，与 TS 导出名一致）。 */
  readonly name: string;
  /** 组件 schema。 */
  readonly schema: z.ZodType;
  /** 中文说明，写入组件 `description`。 */
  readonly description: string;
  /** 生成方向；缺省 `input`（对带默认值的请求字段更宽松）。 */
  readonly direction?: SchemaDirection;
}

/** 单个响应注册项。 */
export interface OpenApiResponseRegistration {
  /** HTTP 状态码。 */
  readonly status: number;
  /** 中文说明。 */
  readonly description: string;
  /** 响应体 schema 名；无响应体（如 204/文本）时省略。 */
  readonly schema?: string;
  /**
   * 响应内容类型；缺省 `application/json`，Problem+JSON 显式设为 `application/problem+json`，
   * 二进制输出（`image/png`/`application/pdf`）设为对应类型并省略 `schema`。
   */
  readonly contentType?: string;
}

/** 端点注册项；`operationId`、`method + path` 必须唯一。 */
export interface OpenApiEndpointRegistration {
  /** HTTP 方法。 */
  readonly method: HttpMethod;
  /** 相对 `servers.url` 的路径，例如 `/cabinets/{id}/scene`；路径参数用 `{name}` 占位。 */
  readonly path: string;
  /** 唯一操作 id（camelCase），前端 SDK 与契约测试使用。 */
  readonly operationId: string;
  /** 中文摘要。 */
  readonly summary: string;
  /** 所属域标签，必须在标签表中登记。 */
  readonly tags: readonly string[];
  /** 权限标签；写入 `x-permission`。 */
  readonly permission: PermissionTag;
  /** 路径参数 schema 名（对象 schema）；参数按属性展开为 `in: path`。 */
  readonly params?: string;
  /** 查询参数 schema 名（对象 schema）；参数按属性展开为 `in: query`。 */
  readonly query?: string;
  /** 请求体 schema 名；有请求体时写入 `application/json`。 */
  readonly body?: string;
  /** 响应列表（至少一项）。 */
  readonly responses: readonly OpenApiResponseRegistration[];
  /** 是否要求 `Idempotency-Key` 请求头；写入 `x-idempotency-key-required`。 */
  readonly idempotencyKeyRequired?: boolean;
  /** 是否要求 `If-Match` 请求头；写入 `x-if-match-required`。 */
  readonly ifMatchRequired?: boolean;
}

/** 文档标签定义。 */
export interface OpenApiTagDefinition {
  /** 标签名（域名词，如 `spaces`）。 */
  readonly name: string;
  /** 中文说明。 */
  readonly description: string;
}

/** 一次构建所需的全部注册项；域文件导出各自的注册项后由组合根合并。 */
export interface OpenApiRegistrations {
  /** 可复用 schema 组件。 */
  readonly schemas: readonly OpenApiSchemaRegistration[];
  /** 端点。 */
  readonly endpoints: readonly OpenApiEndpointRegistration[];
  /** 文档标签表。 */
  readonly tags: readonly OpenApiTagDefinition[];
}

/** 单个路径下的操作表：方法 → 操作对象（未注册的方法为 undefined）。 */
export type OpenApiPathItem = Partial<Record<HttpMethod, Readonly<Record<string, unknown>>>>;

/** 构建产物：OpenAPI 3.1 文档（结构为可序列化的普通对象）。 */
export interface OpenApiDocument {
  /** OpenAPI 版本；固定 3.1.0（JSON Schema draft 2020-12）。 */
  readonly openapi: '3.1.0';
  /** 文档元信息。 */
  readonly info: {
    /** 接口标题。 */
    readonly title: string;
    /** 契约版本。 */
    readonly version: string;
    /** 文档说明。 */
    readonly description: string;
  };
  /** 服务地址；相对路径，与 PWA 同源。 */
  readonly servers: readonly { readonly url: string }[];
  /** 域标签。 */
  readonly tags: readonly OpenApiTagDefinition[];
  /** 全局安全要求；公开端点单独覆盖为空。 */
  readonly security: readonly Readonly<Record<string, readonly string[]>>[];
  /** 路径表。 */
  readonly paths: Readonly<Record<string, OpenApiPathItem>>;
  /** 组件表。 */
  readonly components: {
    /** 可复用 schema。 */
    readonly schemas: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    /** 安全方案。 */
    readonly securitySchemes: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  };
}
