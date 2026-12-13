/**
 * 端点注册辅助构造器。
 *
 * 职责：把端点注册项收敛为少量字段（方法/路径/权限/请求与响应 schema 名/幂等与版本要求），
 * 减少逐端点重复字段，保证 91 个端点登记的一致性与可读性。
 *
 * 权威文档：ADR-150；`docs/architecture/implementation/data-and-api.md` §7.17（幂等与 If-Match 必填表）。
 *
 * 约束：只构造注册项，不修改 OpenAPI 文档；所有 schema 名必须已在 `domain-schemas.ts` 或基础注册项中登记。
 */
import type {
  HttpMethod,
  OpenApiEndpointRegistration,
  OpenApiResponseRegistration,
  PermissionTag,
} from './types.js';
import { PROBLEM_CONTENT_TYPE } from '../schemas/common.js';

/** 端点简写规格；权限标签与标签名分离，便于逐域复用。 */
export interface EndpointSpec {
  /** HTTP 方法。 */
  readonly method: HttpMethod;
  /** 相对路径，如 `/items/{id}/move`。 */
  readonly path: string;
  /** 唯一操作 id。 */
  readonly operationId: string;
  /** 中文摘要。 */
  readonly summary: string;
  /** 域标签名（auth/family/spaces/containers/items/inventory…）。 */
  readonly tag: string;
  /** 权限标签（写入 `x-permission`）。 */
  readonly permission: PermissionTag;
  /** 请求/响应定义。 */
  readonly responses: readonly OpenApiResponseRegistration[];
  /** 路径参数 schema 名。 */
  readonly params?: string;
  /** 查询参数 schema 名。 */
  readonly query?: string;
  /** 请求体 schema 名。 */
  readonly body?: string;
  /** 是否要求 Idempotency-Key。 */
  readonly idem?: boolean;
  /** 是否要求 If-Match。 */
  readonly ifMatch?: boolean;
}

/**
 * 构造端点注册项。
 *
 * @param spec 端点简写规格。
 * @returns 完整的 OpenAPI 端点注册项（`tags` 由 `tag` 展开，幂等/版本要求映射为扩展字段标记）。
 */
export function endpoint(spec: EndpointSpec): OpenApiEndpointRegistration {
  return {
    method: spec.method,
    path: spec.path,
    operationId: spec.operationId,
    summary: spec.summary,
    tags: [spec.tag],
    permission: spec.permission,
    responses: spec.responses,
    ...(spec.params === undefined ? {} : { params: spec.params }),
    ...(spec.query === undefined ? {} : { query: spec.query }),
    ...(spec.body === undefined ? {} : { body: spec.body }),
    ...(spec.idem === undefined ? {} : { idempotencyKeyRequired: spec.idem }),
    ...(spec.ifMatch === undefined ? {} : { ifMatchRequired: spec.ifMatch }),
  };
}

/** 构造 200 响应注册项。 */
export function ok(description: string, schema?: string): OpenApiResponseRegistration {
  return schema === undefined
    ? { status: 200, description }
    : { status: 200, description, schema };
}

/** 构造 201 响应注册项（资源创建）。 */
export function created(description: string, schema?: string): OpenApiResponseRegistration {
  return schema === undefined
    ? { status: 201, description }
    : { status: 201, description, schema };
}

/** 构造 202 响应注册项（异步任务已接受）。 */
export function accepted(description: string, schema?: string): OpenApiResponseRegistration {
  return schema === undefined
    ? { status: 202, description }
    : { status: 202, description, schema };
}

/**
 * 构造显式的 Problem+JSON 错误响应注册项。
 *
 * @param status HTTP 状态码（如 401/403/409/428）。
 * @param description 错误语义说明；应包含错误码名与用户可解释的触发条件，不得包含跨家庭资源信息。
 * @returns 错误响应注册项（`schema` 固定 `Problem`，内容类型 `application/problem+json`）。
 */
export function problem(status: number, description: string): OpenApiResponseRegistration {
  return {
    status,
    description,
    schema: 'Problem',
    contentType: PROBLEM_CONTENT_TYPE,
  };
}

/**
 * 构造显式的 409 冲突响应注册项（Problem+JSON）。
 *
 * @param description 冲突原因的中文说明；不得包含跨家庭资源 id 等存在性信息。
 * @returns 409 响应注册项（`schema` 固定 `Problem`，内容类型 `application/problem+json`）。
 */
export function conflict(description: string): OpenApiResponseRegistration {
  return problem(409, description);
}

/**
 * 构造无响应体的 204 成功响应注册项（ADR-160）。
 *
 * @param description 成功说明；204 不带响应体，不登记 schema/content。
 * @returns 204 响应注册项。
 */
export function noContent(description: string): OpenApiResponseRegistration {
  return { status: 204, description };
}
