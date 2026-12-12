/**
 * 公共 schema：标识、时间、Problem+JSON、分页、容量、计量链、排序白名单、幂等/ETag 头语义与 SSE 事件。
 *
 * 职责：为全部域 DTO 提供可复用的基础 schema 与协议常量；请求/响应 schema 只在域文件中组装，
 * 不重复定义这里的结构。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6（HTTP 全局约定，含 §6.2–§6.5、§6.9）
 * 与 ADR-131（容量只展示）、ADR-147（SSE 仅承载任务进度）。
 *
 * 约束：
 * - 单位固定：时间 ISO-8601 UTC、日期 `YYYY-MM-DD`、尺寸 cm、容量件位、金额分；
 * - 分页用游标（`limit ≤100`，搜索端点 ≤50），管理台/通知列表可返回 `total` 仅用于展示；
 * - 版本化写用 `If-Match: W/"<version>"`，缺失 428 `PRECONDITION_REQUIRED`、不匹配 409 `CONFLICT`；
 * - 创建与库存类写用 `Idempotency-Key`（16–128 字符，保留 24 小时）。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ErrorCode } from '../errors-zod.js';
import { FallbackHint, JobStatus } from '../enums.js';

import {
  API_BASE_PATH,
  API_HEADERS,
  IDEMPOTENCY_TTL_HOURS,
  PROBLEM_CONTENT_TYPE,
  SESSION_COOKIE_NAME,
} from '../http/index.js';

export {
  API_BASE_PATH,
  API_HEADERS,
  IDEMPOTENCY_TTL_HOURS,
  PROBLEM_CONTENT_TYPE,
  SESSION_COOKIE_NAME,
};

/** 服务端生成的请求链路 id。 */
export const RequestId = z.string().min(1).max(64);
/** {@link RequestId} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RequestId = z.infer<typeof RequestId>;

/** 资源标识：UUID（服务端生成 UUIDv7）。 */
export const Id = z.uuid();
/** {@link Id} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Id = z.infer<typeof Id>;

/** 时间戳：ISO-8601 UTC，例如 `2026-11-08T09:00:00Z`。 */
export const Timestamp = z.iso.datetime();
/** {@link Timestamp} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Timestamp = z.infer<typeof Timestamp>;

/** 自然日：`YYYY-MM-DD`，有效期/购买日等日期型字段使用；语义时区为家庭时区。 */
export const DateOnly = z.iso.date();
/** {@link DateOnly} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type DateOnly = z.infer<typeof DateOnly>;

/** 字段级校验错误；`path` 为点分字段路径（如 `sections.0.rows.2.heightRatio`）。 */
export const FieldError = z.object({
  path: z.string(),
  message: z.string(),
  /**
   * 该字段/该项的稳定错误码（可选）：批量聚合 422 时逐项保留各自阻断码
   * （如 `codeIds[i]` 分别是 `LABEL_FIELD_MISSING` / `CODE_TYPE_MISMATCH`），
   * 前端据此分类修复，而不是只看首条整体错误码。
   */
  code: ErrorCode.optional(),
});
/** {@link FieldError} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FieldError = z.infer<typeof FieldError>;

/**
 * WebAuthn 挑战失败分类（仅 `AUTH_CHALLENGE_INVALID` 携带）。
 *
 * 前端据此决定是否值得换一张新挑战重试；`verify_failed` 与 `credential_duplicate`
 * 属于确定性失败，换新挑战不会改变结果。
 */
export const ChallengeState = z.enum([
  'not_found',
  'expired',
  'consumed',
  'purpose_mismatch',
  'verify_failed',
  'credential_duplicate',
]);
/** {@link ChallengeState} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ChallengeState = z.infer<typeof ChallengeState>;

/**
 * 硬删除引用守卫的引用计数（`MODEL_IN_USE` 的 Problem 扩展）。
 *
 * 约束：三个计数都是当前事务内读取的一致快照；任一大于 0 即拒绝删除，不提供强制删除。
 */
export const ProblemReferenceCounts = z.object({
  /** 指向该模型的物品绑定数。 */
  bindings: z.number().int().nonnegative(),
  /** 未终结 target 数（queued/running/review_pending）。 */
  activeTargets: z.number().int().nonnegative(),
  /** 活跃 run 数（queued/running）。 */
  activeRuns: z.number().int().nonnegative(),
});
/** {@link ProblemReferenceCounts} 的 TypeScript 类型。 */
export type ProblemReferenceCounts = z.infer<typeof ProblemReferenceCounts>;

/**
 * 导入冲突项（`MODEL_RELEASE_CONFLICT` 的 Problem 扩展）。
 *
 * `kind` 取发行物冲突分类（`family_scope_collision`/`bound_model_removal`/
 * `active_workbench_removal`/`invalid_revision`/`duplicate_id`/`asset_missing`/
 * `asset_checksum_mismatch`）。
 */
export const ProblemConflict = z.object({
  /** 冲突分类（稳定标识）。 */
  kind: z.string().min(1).max(64),
  /** 涉及的模型 id（可空）。 */
  modelId: z.uuid().optional(),
  /** 涉及的物品 id（可空）。 */
  itemId: z.uuid().optional(),
  /** 人类可读的冲突详情（不含存储路径与堆栈）。 */
  detail: z.string().min(1).max(500),
});
/** {@link ProblemConflict} 的 TypeScript 类型。 */
export type ProblemConflict = z.infer<typeof ProblemConflict>;

/**
 * 发行链/Profile 缺口项（`MODEL_REVISION_NOT_PUBLISHABLE` 导出缺口与
 * `MODEL_PROFILE_PREFLIGHT_GAP` 升级缺口的 Problem 扩展）。
 *
 * `kind` 由端点决定语义：导出为 `missing_revision`/`profile_mismatch`/`asset_missing`/
 * `asset_checksum_mismatch`；preflight 为 `uncompilable`/`not_approved`/`asset_missing`/
 * `binding_without_mapping`。
 */
export const ProblemGap = z.object({
  /** 缺口分类（稳定标识）。 */
  kind: z.string().min(1).max(64),
  /** 涉及的模型 id（可空）。 */
  modelId: z.uuid().optional(),
  /** 涉及的原 revision 摘要（可空）。 */
  fromDigest: z.string().max(80).optional(),
  /** 涉及的物品 id（可空）。 */
  itemId: z.uuid().optional(),
  /** 人类可读的缺口详情（不含存储路径与堆栈）。 */
  detail: z.string().min(1).max(500),
});
/** {@link ProblemGap} 的 TypeScript 类型。 */
export type ProblemGap = z.infer<typeof ProblemGap>;

/**
 * RFC 9457 Problem+JSON 错误响应。
 *
 * 端点引用：全部错误响应；`code` 来自错误码注册表（`errors.ts`），前端只按 `code` 映射文案。
 * 约束：不含堆栈、SQL、供应商原文或其他家庭存在性信息；409 携带 `current`/`currentVersion`，
 * 库存不足携带 `remaining`/`requested`，降级提示携带 `fallback`。
 */
export const Problem = z.object({
  /** 问题类型 URI（RFC 9457）。 */
  type: z.url(),
  /** 面向开发者的简短标题。 */
  title: z.string(),
  /** HTTP 状态码，与响应行一致。 */
  status: z.number().int(),
  /** 稳定错误码；必须已在注册表登记。 */
  code: ErrorCode,
  /** 中文详情模板；仅用于开发与兜底，前端不直接展示。 */
  detail: z.string(),
  /** 具体实例 URI（可空）。 */
  instance: z.string().optional(),
  /** 请求链路 id，便于服务端排查。 */
  requestId: z.string(),
  /** 字段级错误；`VALIDATION_FAILED` 与领域 422 携带。 */
  errors: z.array(FieldError).optional(),
  /** 冲突时的当前资源摘要；仅 409 `CONFLICT`。 */
  current: z.unknown().optional(),
  /** 冲突时的当前版本；仅 409 `CONFLICT`。 */
  currentVersion: z.number().int().optional(),
  /** 库存不足时的当前剩余量（库存单位）。 */
  remaining: z.number().optional(),
  /** 库存不足时的请求量（库存单位）。 */
  requested: z.number().optional(),
  /** 降级出口；前端据此给出手动/关键词/基础统计入口。 */
  fallback: FallbackHint.optional(),
  /** 限流或配额耗尽后的建议等待秒数。 */
  retryAfter: z.number().int().nonnegative().optional(),
  /** 挑战失败分类；仅 `AUTH_CHALLENGE_INVALID` 携带，用于区分可重试与确定性失败。 */
  challengeState: ChallengeState.optional(),
  /** 硬删除引用守卫的引用计数；仅 `MODEL_IN_USE` 携带。 */
  references: ProblemReferenceCounts.optional(),
  /** 导入冲突清单；仅 `MODEL_RELEASE_CONFLICT` 携带。 */
  conflicts: z.array(ProblemConflict).max(200).optional(),
  /** 发行链/Profile 缺口清单；仅 `MODEL_REVISION_NOT_PUBLISHABLE` 导出与 preflight 缺口携带。 */
  gaps: z.array(ProblemGap).max(500).optional(),
});
/** {@link Problem} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Problem = z.infer<typeof Problem>;

/**
 * 容量展示值（单位：件位）。
 *
 * 约束：`displayOnly` 恒为 `true`——容量只展示、不裁决，任何写入都不因容量被拒绝，
 * 也不存在容量错误码（ADR-131）。`usedPoints` 与 `over` 最多 1 位小数。
 */
export const Capacity = z.object({
  /** 已用件位（派生值，不落库；最多 1 位小数）。 */
  usedPoints: z.number(),
  /** 配置容量（件位；来自格位/容器/行配置或类型默认值）。 */
  capacityPoints: z.number(),
  /** 超出件位（`max(0, usedPoints - capacityPoints)`，仅展示）。 */
  over: z.number(),
  /** 固定标记：容量值只用于展示，不构成写入限制。 */
  displayOnly: z.literal(true),
});
/** {@link Capacity} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Capacity = z.infer<typeof Capacity>;

/**
 * 计量链：外包装 → 内包装 → 最小单位；库存数量以链中的记账层计。
 *
 * 约束：`level` 必须是三层之一；换算只允许沿链按整数因子进行
 * （`outer→inner = perOuter`、`inner→base = perInner`、`outer→base = perOuter × perInner`）。
 */
export const UnitChain = z.object({
  /** 外包装名称（如「箱」）。 */
  outer: z.string().min(1).max(10),
  /** 内包装名称（如「包」）。 */
  inner: z.string().min(1).max(10),
  /** 最小单位名称（如「抽」）。 */
  base: z.string().min(1).max(10),
  /** 1 外包装 = N 内包装，正整数。 */
  perOuter: z.number().int().min(1).max(10000),
  /** 1 内包装 = N 最小单位，正整数。 */
  perInner: z.number().int().min(1).max(10000),
  /** 记账层；`inventory.unit` 必须是该层的名称。 */
  level: z.enum(['outer', 'inner', 'base']),
});
/** {@link UnitChain} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type UnitChain = z.infer<typeof UnitChain>;

/** 幂等键；客户端生成 ULID 或等长随机字符串，16–128 字符。 */
export const IdempotencyKey = z.string().min(16).max(128);
/** {@link IdempotencyKey} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type IdempotencyKey = z.infer<typeof IdempotencyKey>;

/** 弱 ETag：`W/"<版本或内容哈希前缀>"`，大写 W、双引号包裹、内容为数字或小写十六进制。 */
export const WeakEtag = z.string().regex(/^W\/"[0-9a-z]{1,64}"$/);
/** {@link WeakEtag} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type WeakEtag = z.infer<typeof WeakEtag>;

export { formatContentEtag, formatVersionEtag, parseVersionEtag } from '../http/index.js';
/**
 * 游标分页查询参数。
 *
 * 约束：游标为 `base64url(JSON { k: [排序键值..., id] })` 的不透明字符串，客户端不得构造或解析；
 * 服务端校验游标与筛选组合，非法返回 400 `INVALID_CURSOR`。默认 `limit=20`、上限 100。
 */
export const CursorQuery = z.object({
  /** 上一页返回的 `nextCursor`；首页不传。 */
  cursor: z.string().max(512).optional(),
  /** 每页条数；默认 20，搜索端点上限 50、管理台上限 100。 */
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
/** {@link CursorQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CursorQuery = z.infer<typeof CursorQuery>;

/**
 * 查询布尔参数：显式解析 `0/1/true/false`，其余值 422（ADR-153）。
 *
 * @remarks 用于查询串中的布尔筛选（`?trash=1`、`?inbox=1`），避免 `z.coerce.boolean()`
 * 把字符串 `"0"` 解析为真值。前端/后端共用本 schema，布尔字面值（真实 JSON 布尔）也接受。
 */
export const BooleanQuery = z
  .union([z.boolean(), z.literal('0'), z.literal('1'), z.literal('true'), z.literal('false')])
  .transform((value) => value === true || value === '1' || value === 'true');
/** {@link BooleanQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BooleanQuery = z.infer<typeof BooleanQuery>;

/**
 * 游标分页响应工厂：为任意条目 schema 生成 `Page<T>`。
 *
 * @param item 单条条目 schema。
 * @returns 分页响应 schema：`items`、`nextCursor`、`hasMore` 与可选的 `total`。
 * @remarks `total` 仅管理台与通知列表返回，用于展示，不参与翻页。
 */
export function Page<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    hasMore: z.boolean(),
    total: z.number().int().nonnegative().optional(),
  });
}

/** 无请求体端点使用的严格空对象；未知字段按 422 拒绝。 */
export const EmptyRequest = z.strictObject({});
/** {@link EmptyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type EmptyRequest = z.infer<typeof EmptyRequest>;

/** 无响应体端点使用的统一成功响应。 */
export const EmptyResponse = z.object({ ok: z.literal(true) });
/** {@link EmptyResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type EmptyResponse = z.infer<typeof EmptyResponse>;

/**
 * 排序白名单（data-and-api §6.5）。
 *
 * 单一事实源在 `src/http/index.ts`；此处 re-export 以保持 `schemas/common.js` 的历史导入面。
 */
export { SORT_WHITELISTS } from '../http/index.js';
export type { SortWhitelistResource } from '../http/index.js';

export {
  SSE_EVENT_RETENTION_HOURS,
  SSE_HEARTBEAT_COMMENT,
  SSE_HEARTBEAT_INTERVAL_MS,
} from '../http/index.js';
/** SSE 事件类型；只承载任务/导出/模型进度与终态，不推送业务数据失效（ADR-147）。 */
export const SseEventType = z.enum(['progress', 'done', 'error']);
/** {@link SseEventType} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SseEventType = z.infer<typeof SseEventType>;

/** SSE `progress` 事件数据；`stage` 仅用于展示，不参与状态判定。 */
export const SseProgressEvent = z.object({
  /** 任务 id。 */
  jobId: z.string(),
  /** 任务当前状态（通常为 `running`）。 */
  status: JobStatus,
  /** 展示阶段；无阶段时为 `null`。 */
  stage: z.string().nullable(),
  /** 进度百分比 0–100。 */
  progress: z.number().int().min(0).max(100),
  /** 展示文案（可选，随阶段变化）。 */
  message: z.string().optional(),
});
/** {@link SseProgressEvent} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SseProgressEvent = z.infer<typeof SseProgressEvent>;

/** SSE `done` 事件数据；终态事件后服务端关闭连接。 */
export const SseDoneEvent = z.object({
  /** 任务 id。 */
  jobId: z.string(),
  /** 任务终态（`done`）。 */
  status: JobStatus,
  /** 终态阶段，通常为 `done`。 */
  stage: z.string().nullable(),
  /** 进度百分比 0–100。 */
  progress: z.number().int().min(0).max(100),
  /** 任务结果摘要；结构由任务类型决定。 */
  result: z.record(z.string(), z.unknown()).optional(),
});
/** {@link SseDoneEvent} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SseDoneEvent = z.infer<typeof SseDoneEvent>;

/** SSE `error` 事件数据；`code` 必须是已登记错误码。 */
export const SseErrorEvent = z.object({
  /** 任务 id。 */
  jobId: z.string(),
  /** 任务终态（通常为 `dead` 或 `canceled`）。 */
  status: JobStatus,
  /** 失败发生的阶段。 */
  stage: z.string().nullable(),
  /** 稳定错误码；前端按 code 映射文案。 */
  code: ErrorCode,
  /** 展示文案。 */
  message: z.string(),
});
/** {@link SseErrorEvent} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SseErrorEvent = z.infer<typeof SseErrorEvent>;

/** SSE 事件信封：`event` 为事件名，`data` 为对应数据体（由 `text/event-stream` 编码）。 */
export const SseEvent = z.discriminatedUnion('event', [
  z.object({ event: z.literal('progress'), data: SseProgressEvent }),
  z.object({ event: z.literal('done'), data: SseDoneEvent }),
  z.object({ event: z.literal('error'), data: SseErrorEvent }),
]);
/** {@link SseEvent} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SseEvent = z.infer<typeof SseEvent>;
