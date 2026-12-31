/**
 * 稳定错误码、警告码与 AI 失败分类码（无 Zod 依赖的纯常量模块）。
 *
 * 职责：为浏览器首屏、Worker 与脚本提供零依赖的错误码/警告码/失败分类常量与文案 key；
 * 需要 Zod 校验时从 `errors-zod.ts` 取 `ErrorCode`/`WarningCode`/`AiFailureCodeSchema`。
 * 子路径导出：`@guiwei/shared/errors`（不引入 zod，首屏可安全导入）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §8（错误码注册表）；
 * AI 失败分类见 `docs/architecture/implementation/model-and-ai.md` §11.1。
 *
 * 约束：错误码是稳定标识，不得改名或复用；未登记码不得出现在响应中。
 * 维护归属：共享契约（contracts）。
 */
/** 全部稳定错误码取值（顺序与接口文档注册表一致，供 Zod 枚举与 OpenAPI 生成消费）。 */
export const ERROR_CODES = [
  'AUTH_REQUIRED',
  'INVALID_CREDENTIALS',
  'AUTH_CHALLENGE_INVALID',
  'RECOVERY_CODE_INVALID',
  'PAIR_INVALID',
  'PAIR_EXPIRED',
  'PAIR_DENIED',
  'PAIR_CONSUMED',
  'PAIR_STEPUP_REQUIRED',
  'SESSION_REVOKED',
  'FORBIDDEN',
  'BOOTSTRAP_CLOSED',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'PHOTO_LIMIT_EXCEEDED',
  'INVALID_CURSOR',
  'PRECONDITION_REQUIRED',
  'CONFLICT',
  'IDEMPOTENCY_KEY_REUSED',
  'FAMILY_EXISTS',
  'LAST_OWNER_REQUIRED',
  'FAMILY_DELETION_PENDING',
  'INVITE_INVALID',
  'STRUCTURE_INVALID',
  'STRUCTURE_TOO_LARGE',
  'STRUCTURE_ID_INVALID',
  'STRUCTURE_CONFLICT',
  'ROOM_NOT_EMPTY',
  'MIGRATION_FAILED',
  'PLACEMENT_INVALID',
  'STACK_CONFLICT',
  'LOCATION_INVALID',
  'CONTAINER_DEPTH_EXCEEDED',
  'ITEM_NOT_SPLITTABLE',
  'QUANTITY_MANAGED_BY_INVENTORY',
  'INVENTORY_NOT_ENABLED',
  'STOCK_INSUFFICIENT',
  'STOCK_CONFLICT',
  'UNIT_CHAIN_INVALID',
  'LOT_STATE_INVALID',
  'PRODUCT_BARCODE_EXISTS',
  'BARCODE_INVALID',
  'BARCODE_CHECKSUM_FAILED',
  'BARCODE_SYMBOLOGY_UNSUPPORTED',
  'UNSUPPORTED_FORMAT',
  'PAYLOAD_TOO_LARGE',
  'UPLOAD_STATE_INVALID',
  'STORAGE_FULL',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'AI_UNAVAILABLE',
  'MODEL_VALIDATION_FAILED',
  'MODEL_GENERATION_FAILED',
  'MODEL_BUDGET_EXCEEDED',
  'MODEL_REFERENCE_UNSUPPORTED',
  'MODEL_NAME_CONFLICT',
  'MODEL_NOT_REVIEWABLE',
  'PREVIEW_CONFIRM_REQUIRED',
  'PUBLISH_CONFLICT',
  'RUN_NOT_WAITING_HUMAN',
  'MODEL_SCOPE_INVALID',
  'MODEL_TARGET_CONFLICT',
  'MODEL_RUN_NOT_CANCELABLE',
  'MODEL_REVIEW_CONFLICT',
  'MODEL_REVISION_NOT_PUBLISHABLE',
  'MODEL_NOT_PROMOTABLE',
  'MODEL_IN_USE',
  'MODEL_ASSET_INVALID',
  'MODEL_PROFILE_PREFLIGHT_GAP',
  'MODEL_PROFILE_PLAN_STALE',
  'MODEL_RELEASE_INVALID',
  'MODEL_RELEASE_CONFLICT',
  'MODEL_RELEASE_PLAN_STALE',
  'MODEL_RELEASE_LOCKED',
  'JOB_NOT_CANCELABLE',
  'CATALOG_UNAVAILABLE',
  'NOT_READY',
  'INTERNAL',
  'CODE_INVALID',
  'CODE_CHECKSUM_FAILED',
  'CODE_NOT_FOUND',
  'CODE_RETIRED',
  'CODE_ALREADY_BOUND',
  'CODE_TYPE_MISMATCH',
  'CODE_SPACE_EXHAUSTED',
  'CODE_INCONSISTENT',
  'LABEL_TEMPLATE_INVALID',
  'LABEL_SIZE_UNSUPPORTED',
  'LABEL_FIELD_MISSING',
  'LABEL_FONT_MISSING_GLYPH',
  'LABEL_EXPORT_REQUIRED',
  'LABEL_RENDER_KEY_STALE',
  'LABEL_RENDER_FAILED',
] as const;

/** {@link ERROR_CODES} 的 TypeScript 联合类型（无 Zod 依赖）。 */
export type ErrorCodeValue = (typeof ERROR_CODES)[number];

/** 错误码元数据：HTTP 状态与中文场景摘要（不进入响应体，供实现与文档检索对齐）。 */
export interface ErrorSpec {
  /** 稳定错误码。 */
  readonly code: ErrorCodeValue;
  /** 该错误码唯一允许的 HTTP 状态码；同一 code 不得在不同端点返回不同状态。 */
  readonly httpStatus: number;
  /** 前端文案 key，固定为 `errors.<code>`。 */
  readonly copyKey: `errors.${ErrorCodeValue}`;
  /** 中文场景摘要，说明触发条件与给用户的可解释出口。 */
  readonly summary: string;
}

/** 错误码 → （HTTP 状态、中文场景摘要）；顺序与 {@link ERROR_CODES} 无关，键集合必须完全一致。 */
const ERROR_DEFINITIONS: Readonly<Record<ErrorCodeValue, { httpStatus: number; summary: string }>> = {
  AUTH_REQUIRED: { httpStatus: 401, summary: '未登录或会话缺失，需要先完成认证' },
  INVALID_CREDENTIALS: { httpStatus: 401, summary: '凭据错误；统一文案，不暴露账号是否存在' },
  AUTH_CHALLENGE_INVALID: { httpStatus: 401, summary: 'WebAuthn 挑战无效、过期或已被消费' },
  RECOVERY_CODE_INVALID: { httpStatus: 401, summary: '恢复码错误或已被使用' },
  PAIR_INVALID: { httpStatus: 404, summary: '配对票据不存在、secret/用户码不匹配或已失效；统一文案不泄露存在性' },
  PAIR_EXPIRED: { httpStatus: 410, summary: '配对付码已过期，需要在 PC 重新生成' },
  PAIR_DENIED: { httpStatus: 403, summary: '手机已拒绝本次 PC 登录' },
  PAIR_CONSUMED: { httpStatus: 409, summary: '配对付码已被消费，不能再次兑换会话' },
  PAIR_STEPUP_REQUIRED: { httpStatus: 422, summary: '当前账号没有可用于扫码批准的 Passkey，需要先设置 Passkey 或改用恢复码' },
  SESSION_REVOKED: { httpStatus: 401, summary: '会话已吊销或过期，需要重新登录' },
  FORBIDDEN: { httpStatus: 403, summary: '角色不足、只读成员写操作、AI 未授予或系统资源写保护' },
  BOOTSTRAP_CLOSED: { httpStatus: 403, summary: '部署已有家庭后，无邀请的初始化注册被拒绝' },
  NOT_FOUND: { httpStatus: 404, summary: '资源不存在、已删除或跨家庭；不泄露存在性' },
  VALIDATION_FAILED: { httpStatus: 422, summary: '入参 schema 校验失败，响应携带字段级 errors' },
  PHOTO_LIMIT_EXCEEDED: { httpStatus: 422, summary: '物品照片合计超过 10 张（含主图）' },
  INVALID_CURSOR: { httpStatus: 400, summary: '分页游标损坏或与当前筛选组合不匹配' },
  PRECONDITION_REQUIRED: { httpStatus: 428, summary: '版本化写操作缺少 If-Match 请求头' },
  CONFLICT: { httpStatus: 409, summary: '版本过期；响应携带 current 与 currentVersion，不自动合并' },
  IDEMPOTENCY_KEY_REUSED: { httpStatus: 409, summary: '同一幂等键提交了不同请求体' },
  FAMILY_EXISTS: { httpStatus: 409, summary: '已属家庭时再次创建家庭' },
  LAST_OWNER_REQUIRED: { httpStatus: 409, summary: '移除或降级家庭最后一个 owner' },
  FAMILY_DELETION_PENDING: { httpStatus: 409, summary: '家庭处于注销冷静期，禁止写操作' },
  INVITE_INVALID: { httpStatus: 410, summary: '邀请已过期、用尽或撤销；detail 说明具体原因' },
  STRUCTURE_INVALID: { httpStatus: 422, summary: '柜体结构 JSON 非法；携带字段路径与错误信息' },
  STRUCTURE_TOO_LARGE: { httpStatus: 422, summary: '结构行总数或格位总数超出规模上限' },
  STRUCTURE_ID_INVALID: { httpStatus: 422, summary: '分区/行 id 非法、重复或复用了已删除 id' },
  STRUCTURE_CONFLICT: { httpStatus: 409, summary: '结构版本冲突（CONFLICT 的领域子码）' },
  ROOM_NOT_EMPTY: { httpStatus: 409, summary: '房间仍有柜子；需先移动或删除柜子' },
  MIGRATION_FAILED: { httpStatus: 422, summary: '结构迁移执行异常，事务已回滚' },
  PLACEMENT_INVALID: { httpStatus: 422, summary: '叠放坐标非法：层不连续、units 越界或缺支撑' },
  STACK_CONFLICT: { httpStatus: 409, summary: '叠放整组重排的 ids 与当前顶层容器集合不一致' },
  LOCATION_INVALID: { httpStatus: 422, summary: '目标位置非法：跨柜、跨家庭或容器深度超限' },
  CONTAINER_DEPTH_EXCEEDED: { httpStatus: 422, summary: '容器嵌套超过一层' },
  ITEM_NOT_SPLITTABLE: { httpStatus: 422, summary: '库存型物品或数量不足，不可拆分' },
  QUANTITY_MANAGED_BY_INVENTORY: { httpStatus: 422, summary: '库存型物品禁止直接修改 quantity' },
  INVENTORY_NOT_ENABLED: { httpStatus: 422, summary: '物品没有库存能力却调用库存操作' },
  STOCK_INSUFFICIENT: { httpStatus: 409, summary: '超量取用；响应携带 remaining 与 requested，不截断' },
  STOCK_CONFLICT: { httpStatus: 409, summary: '库存并发冲突；响应携带当前值与版本' },
  UNIT_CHAIN_INVALID: { httpStatus: 422, summary: '计量链或换算因子非法（因子必须为正整数）' },
  LOT_STATE_INVALID: { httpStatus: 422, summary: '批次数量、有效期或归零删除非法' },
  PRODUCT_BARCODE_EXISTS: { httpStatus: 409, summary: '同条码已存在家庭商品' },
  BARCODE_INVALID: { httpStatus: 422, summary: '条码格式非法（含非法字符或长度不受支持）' },
  BARCODE_CHECKSUM_FAILED: { httpStatus: 422, summary: '条码校验位失败，不查询商品目录' },
  BARCODE_SYMBOLOGY_UNSUPPORTED: { httpStatus: 422, summary: '不支持的条码制式' },
  UNSUPPORTED_FORMAT: { httpStatus: 415, summary: '上传格式或文件魔数不在白名单（含首版不支持的 HEIC/HEIF、GLB 等）' },
  PAYLOAD_TOO_LARGE: { httpStatus: 413, summary: '请求体或文件体积超过上限' },
  UPLOAD_STATE_INVALID: { httpStatus: 409, summary: '上传会话状态不允许该操作（含重复 complete）' },
  STORAGE_FULL: { httpStatus: 507, summary: '磁盘水位超限，拒绝写入' },
  RATE_LIMITED: { httpStatus: 429, summary: '触发限流；响应携带 retryAfter' },
  QUOTA_EXCEEDED: { httpStatus: 429, summary: 'AI 或存储配额耗尽；响应携带配额上下文与 retryAfter' },
  AI_UNAVAILABLE: { httpStatus: 503, summary: '部署级 AI 关闭时显式请求强依赖能力' },
  MODEL_VALIDATION_FAILED: { httpStatus: 422, summary: 'ModelDocument schema、引用或预算校验失败' },
  MODEL_GENERATION_FAILED: { httpStatus: 422, summary: '模型生成任务失败（SSE error 与任务错误体）' },
  MODEL_BUDGET_EXCEEDED: { httpStatus: 429, summary: '单任务或月度模型预算耗尽' },
  MODEL_REFERENCE_UNSUPPORTED: { httpStatus: 415, summary: '参考输入格式不受支持（首版仅照片）' },
  MODEL_NAME_CONFLICT: { httpStatus: 409, summary: '同家庭已存在同名模型；生成复用原模型身份或改名重试' },
  MODEL_NOT_REVIEWABLE: { httpStatus: 409, summary: '系统模型或未进入审查态的模型不可经 Web 审查' },
  PREVIEW_CONFIRM_REQUIRED: { httpStatus: 409, summary: '家庭模型未预览确认即发布' },
  PUBLISH_CONFLICT: { httpStatus: 409, summary: '发布并发冲突（目录或条目版本变化）' },
  RUN_NOT_WAITING_HUMAN: { httpStatus: 409, summary: '人工闸门动作时 Run 不在 waiting_human' },
  MODEL_SCOPE_INVALID: { httpStatus: 422, summary: '作用域与家庭不匹配，或对模型作用域执行了不支持的模型库命令' },
  MODEL_TARGET_CONFLICT: { httpStatus: 409, summary: '同模型已有未终结 target、target 已有 run 或 target 状态不允许该动作' },
  MODEL_RUN_NOT_CANCELABLE: { httpStatus: 409, summary: 'Run 已进入 succeeded/failed 终态，不可取消' },
  MODEL_REVIEW_CONFLICT: { httpStatus: 409, summary: '期望审核状态不匹配或并发审核后到者，审核状态保持原值' },
  MODEL_REVISION_NOT_PUBLISHABLE: { httpStatus: 409, summary: '发布门禁不满足：非本模型、未 approved、RuntimeProfile 非当前值或资产不完整' },
  MODEL_NOT_PROMOTABLE: { httpStatus: 409, summary: '模型已是系统作用域，或缺少满足条件的 approved 当前 profile revision' },
  MODEL_IN_USE: { httpStatus: 409, summary: '模型硬删除命中引用：物品绑定或未终结 target/活跃 run；不提供强制删除' },
  MODEL_ASSET_INVALID: { httpStatus: 422, summary: '资产摘要/大小/校验不一致、同摘要不同内容或 revision 资产缺失' },
  MODEL_PROFILE_PREFLIGHT_GAP: { httpStatus: 422, summary: 'RuntimeProfile cutover 缺少映射或映射目标不满足 approved/当前 profile' },
  MODEL_PROFILE_PLAN_STALE: { httpStatus: 409, summary: 'cutover 计划摘要与当前状态不一致，整体回滚' },
  MODEL_RELEASE_INVALID: { httpStatus: 422, summary: '发行物格式版本、manifest 摘要、结构或资产校验失败' },
  MODEL_RELEASE_CONFLICT: { httpStatus: 409, summary: '导入冲突：作用域占用、被引用删除或目标仍有活跃工作台；整包失败' },
  MODEL_RELEASE_PLAN_STALE: { httpStatus: 409, summary: 'apply 前目标状态变化，计划摘要不一致' },
  MODEL_RELEASE_LOCKED: { httpStatus: 409, summary: '全局模型库写锁被其他导入/切换占用，非阻塞获取失败' },
  JOB_NOT_CANCELABLE: { httpStatus: 409, summary: '任务已进入终态，不可取消' },
  CATALOG_UNAVAILABLE: { httpStatus: 503, summary: '第三方目录不可用且调用方要求强结果（扫码默认 200 降级）' },
  NOT_READY: { httpStatus: 503, summary: '启动或迁移未完成（readyz 与写接口短暂出现）' },
  CODE_INVALID: { httpStatus: 422, summary: '扫码原文/URL 形态/码串结构非法；不记录原文、不回显原始链接' },
  CODE_CHECKSUM_FAILED: { httpStatus: 422, summary: '码串校验位失败（只防手误，不是安全边界）' },
  CODE_NOT_FOUND: { httpStatus: 404, summary: '按 id 取码不存在或跨家庭；resolve 非成员/跨家庭统一文案' },
  CODE_RETIRED: { httpStatus: 409, summary: '已退役码仍尝试打印/转移/记录；终态不可逆' },
  CODE_ALREADY_BOUND: { httpStatus: 409, summary: '为已有开放绑定的实体补发码；仅余 retired 码历史时允许补发' },
  CODE_TYPE_MISMATCH: { httpStatus: 422, summary: '转移目标/模板 kind 与码类型不一致' },
  CODE_SPACE_EXHAUSTED: { httpStatus: 409, summary: '家庭该类型序列耗尽（>999999），不回绕、不回收断号' },
  CODE_INCONSISTENT: { httpStatus: 409, summary: '码域异常数据（active 无绑定/绑定指向硬删实体）；提示运行 reconcile，不猜修复' },
  LABEL_TEMPLATE_INVALID: { httpStatus: 422, summary: '模板 spec/枚举/选项/minimal 槽位/介质档案校验失败；errors[] 聚合全部' },
  LABEL_SIZE_UNSUPPORTED: { httpStatus: 422, summary: '尺寸超打印头或版式不可排（预设外自定义须通过 layout 下限）' },
  LABEL_FIELD_MISSING: { httpStatus: 422, summary: '标签必填字段为空（名称为空）' },
  LABEL_FONT_MISSING_GLYPH: { httpStatus: 422, summary: '标签 CJK 字体子集缺字；不渲染 tofu，detail 列 ≤3 个字符' },
  LABEL_EXPORT_REQUIRED: { httpStatus: 422, summary: '未导出/分享过就确认“已贴好”；stuck 只克隆最近导出/分享记录' },
  LABEL_RENDER_KEY_STALE: { httpStatus: 409, summary: '记录写入时 renderKey 与当前 spec/fields 不一致；提示重新生成，不写记录' },
  LABEL_RENDER_FAILED: { httpStatus: 500, summary: '渲染/编码/载荷超限/读取失败；附 requestId，不返回占位图' },
  INTERNAL: { httpStatus: 500, summary: '未预期错误；响应含 requestId，不含堆栈' },
};

/** 错误码注册表：code → HTTP 状态、文案 key 与场景摘要；契约测试据此断言码集合封闭。 */
export const ERROR_CATALOG: Readonly<Record<ErrorCodeValue, ErrorSpec>> = Object.fromEntries(
  ERROR_CODES.map((code) => {
    const definition = ERROR_DEFINITIONS[code];
    return [
      code,
      {
        code,
        httpStatus: definition.httpStatus,
        copyKey: `errors.${code}`,
        summary: definition.summary,
      } satisfies ErrorSpec,
    ];
  }),
) as Readonly<Record<ErrorCodeValue, ErrorSpec>>;

/**
 * 返回错误码对应的前端文案 key。
 *
 * @param code 稳定错误码。
 * @returns 固定形如 `errors.<code>` 的 i18n key。
 */
export function errorCopyKey(code: ErrorCodeValue): `errors.${ErrorCodeValue}` {
  return `errors.${code}`;
}

/**
 * 判断任意字符串是否为已登记错误码。
 *
 * @param value 待判断值（通常来自上游或日志）。
 * @returns 为已登记错误码时返回 `true`。
 */
export function isErrorCode(value: string): value is ErrorCodeValue {
  return (ERROR_CODES as readonly string[]).includes(value);
}

/** 全部警告码：出现在 200/202 响应的 `warnings[]`，不是错误，不触发回滚。 */
export const WARNING_CODES = [
  'CAPACITY_CHANGE',
  'STACK_STABILITY',
  'READABILITY',
  'MODEL_FALLBACK_PREVIOUS',
  'CATALOG_DEGRADED',
  'AI_DEGRADED',
  'LABEL_TEXT_TRUNCATED',
  'LABEL_TEXT_HIDDEN',
  'LABEL_FONT_TOO_SMALL',
  'LABEL_FAMILY_NAME_VISIBLE',
] as const;

/** {@link WARNING_CODES} 的 TypeScript 联合类型（无 Zod 依赖）。 */
export type WarningCodeValue = (typeof WARNING_CODES)[number];

/** 警告码中文摘要；与错误码分离，避免把提示误实现为失败路径。 */
export const WARNING_SUMMARIES: Readonly<Record<WarningCodeValue, string>> = {
  CAPACITY_CHANGE: '容量配置变化导致展示占用变化，仅提示，不阻断写入',
  STACK_STABILITY: '叠放稳定性建议：上层总占位明显大于下层时提示可能不稳',
  READABILITY: '可读性建议：层数或容器数量偏多时提示折叠/隐藏',
  MODEL_FALLBACK_PREVIOUS: '模型精确 revision 不可用，已回退到上一可用 revision',
  CATALOG_DEGRADED: '商品目录不可用或已关闭，已降级为手动填写',
  AI_DEGRADED: 'AI 能力不可用或输出非法，已降级为基础能力',
  LABEL_TEXT_TRUNCATED: '标签文本按显示宽度截断，末行以省略号结束（不自动缩字号）',
  LABEL_TEXT_HIDDEN: '标签槽位为空被隐藏（位置/footer 等），仅提示',
  LABEL_FONT_TOO_SMALL: '标签槽位有效字号低于可读阈值（name/location <6pt、短码 <5.5pt）',
  LABEL_FAMILY_NAME_VISIBLE: '物品标签 meta 开启了家庭名，属隐私提示（默认关闭）',
};

/**
 * 返回警告码对应的前端文案 key。
 *
 * @param code 警告码。
 * @returns 固定形如 `warnings.<CODE>` 的 i18n key。
 */
export function warningCopyKey(code: WarningCodeValue): `warnings.${WarningCodeValue}` {
  return `warnings.${code}`;
}

/**
 * AI 执行失败分类码（统一分类；与 `model-and-ai` §11.1 一致，另含 §4.2 有界修订的 `revision_limit`）。
 *
 * @remarks 分类码不是 HTTP 错误码：它决定重试/回退/降级/终止路径，写入 `jobs.last_error`、`runs.error`
 * 与 Harness 结构化失败；需要暴露为 Problem 时才经 {@link aiFailureErrorCode} 映射到已注册错误码。
 * 新增分类必须先改 `model-and-ai` §11.1（或本文件 TSDoc 注明的来源章节）再同步本表。
 */
export const AI_FAILURE_CODES = [
  'config_disabled',
  'permission_denied',
  'quota_exceeded',
  'rate_limited',
  'provider_timeout',
  'provider_error',
  'provider_refusal',
  'schema_invalid',
  'tool_failure',
  'validation_failed',
  'compile_failed',
  'render_failed',
  'review_rejected',
  'revision_limit',
  'gate_timeout',
  'publish_conflict',
  'determinism_failed',
  'budget_exceeded',
  'canceled',
] as const;

/** {@link AI_FAILURE_CODES} 的 TypeScript 联合类型。 */
export type AiFailureCodeValue = (typeof AI_FAILURE_CODES)[number];

/** 失败分类码中文摘要（面向运维/审计；不含上游原文与敏感数据）。 */
export const AI_FAILURE_SUMMARIES: Readonly<Record<AiFailureCodeValue, string>> = {
  config_disabled: '部署 kill switch / 家庭关闭 / 成员不可用',
  permission_denied: '角色不足、跨家庭或参考来源不属于本家庭',
  quota_exceeded: '配额或成本预算超限（等周期重置）',
  rate_limited: '速率限制或 Provider 429（可退避重试）',
  provider_timeout: 'Provider 超时或网络中断（切回退/重试）',
  provider_error: 'Provider 5xx 或非法响应（切回退/重试）',
  provider_refusal: '内容拒绝或安全拦截（不重试，交人工判断）',
  schema_invalid: '输出不符合 schema（修复一次后降级/转人工）',
  tool_failure: '工具超时或执行错误（按 Profile 重试）',
  validation_failed: '文档/参数/预算不合法（需修订，附字段路径）',
  compile_failed: '编译失败（回退链，记录编译器版本）',
  render_failed: '渲染失败（重试一次后转人工/占位）',
  review_rejected: 'AI/人工/家庭预览拒绝（终止或有界修订）',
  revision_limit: '生产 Run 有界修订次数超限',
  gate_timeout: '人工闸门等待超时（告警，不自动发布）',
  publish_conflict: '并发发布或版本不一致（409，重试或刷新）',
  determinism_failed: '跨端哈希不一致（阻断发布并检查编译器版本）',
  budget_exceeded: '单任务或部署预算耗尽（终止任务，记录缺口）',
  canceled: '用户或管理员取消（Run/Job 终态 canceled，回收临时产物）',
};

/** 默认允许重试的失败分类（业务侧可按 Profile 收紧，但不得放宽内容拒绝等不可重试分类）。 */
export const RETRYABLE_AI_FAILURE_CODES: readonly AiFailureCodeValue[] = [
  'rate_limited',
  'provider_timeout',
  'provider_error',
  'tool_failure',
  'render_failed',
];

/**
 * 判断失败分类默认可重试性。
 *
 * @param code 失败分类码。
 * @returns 默认可重试时返回 `true`。
 */
export function isRetryableAiFailure(code: AiFailureCodeValue): boolean {
  return RETRYABLE_AI_FAILURE_CODES.includes(code);
}

/**
 * 失败分类到稳定 HTTP 错误码的映射（仅用于需要以 Problem+JSON 暴露的失败）。
 *
 * @remarks 未列出的分类（如 `canceled`、`provider_refusal`、`schema_invalid`、`tool_failure`、
 * `review_rejected`、`revision_limit`、`gate_timeout`）不直接映射为 HTTP 错误：
 * 它们走降级响应或任务/Run 终态；其中 `canceled` 按 ADR-155 以 SSE `done` + `status=canceled` 表达。
 */
export const AI_FAILURE_HTTP_CODES: Readonly<Partial<Record<AiFailureCodeValue, ErrorCodeValue>>> = {
  config_disabled: 'AI_UNAVAILABLE',
  permission_denied: 'FORBIDDEN',
  quota_exceeded: 'QUOTA_EXCEEDED',
  rate_limited: 'RATE_LIMITED',
  provider_timeout: 'AI_UNAVAILABLE',
  provider_error: 'AI_UNAVAILABLE',
  validation_failed: 'VALIDATION_FAILED',
  compile_failed: 'MODEL_VALIDATION_FAILED',
  render_failed: 'MODEL_GENERATION_FAILED',
  publish_conflict: 'PUBLISH_CONFLICT',
  determinism_failed: 'MODEL_VALIDATION_FAILED',
  budget_exceeded: 'MODEL_BUDGET_EXCEEDED',
};

/**
 * 把 AI 失败分类映射到稳定错误码。
 *
 * @param code 失败分类码。
 * @returns 已注册错误码；该分类不应暴露为 HTTP 错误时返回 `null`。
 */
export function aiFailureErrorCode(code: AiFailureCodeValue): ErrorCodeValue | null {
  return AI_FAILURE_HTTP_CODES[code] ?? null;
}
