/**
 * 模型库领域模块的共享类型：数据库行、执行者、端口契约与内部读模型。
 *
 * 职责：集中模型库聚合（Model/Revision/Target/Batch/Run/LibraryState）的持久化行形状、
 * 权限判定所需的执行者快照，以及与内容生产链、物品绑定、媒体资产之间的端口类型。
 *
 * 边界：不包含 SQL、事务开闭与 HTTP 形状；对外 DTO 来自 `@guiwei/shared` 的模型库契约，
 * 本文件只提供 row → row 的内部类型，避免路由层直接接触数据库列名。
 *
 * 依赖方向：允许依赖 `@guiwei/shared` 的枚举/DTO 类型与 `@guiwei/backend` 内的 `db/*` 类型；
 * 禁止依赖 Fastify、路由或 `apps/*`。内容生产链端口只定义签名，不实现生成/评价/渲染。
 *
 * 关键不变量：
 * - `ModelRow.scope` 与 `family_id` 恒匹配（system 无家庭，family 必有家庭）；
 * - revision 身份是 `(model_id, content_digest)`，内容列不可变；
 * - `TargetRow` 不复制 scope/family，权限始终从模型派生；
 * - 每个 target 至多一个 run（0..1），重试是新建 target+run。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §3、§9、§10；
 * 领域契约见 `docs/architecture/backend/model-library.md`。
 */
import type { ModelLibraryScope, ModelReviewStatus } from '@guiwei/shared';

/** 执行者角色；与身份域角色同源（`child` 按 viewer 处理）。 */
export type ModelLibraryRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'child';

/**
 * 模型库执行者快照（一次请求内不可变）。
 *
 * 约束：`familyId` 必须来自服务端会话；family 作用域命令不读取请求体中的家庭标识。
 */
export interface ModelLibraryActor {
  /** 用户 id（`users.id`）。 */
  readonly userId: string;
  /** 家庭成员关系 id（`family_members.id`；UoW 家庭作用域需要）。 */
  readonly memberId: string;
  /** 当前会话家庭 id；无家庭会话为 null（不能执行家庭命令）。 */
  readonly familyId: string | null;
  /** 当前会话在该家庭的角色。 */
  readonly role: ModelLibraryRole;
}

/** `models` 表行。 */
export interface ModelRow {
  /** 全局不透明 id（UUIDv7）。 */
  readonly id: string;
  /** 作用域。 */
  readonly scope: ModelLibraryScope;
  /** 家庭 id；系统作用域为 null。 */
  readonly family_id: string | null;
  /** 展示名。 */
  readonly name: string;
  /** 简介。 */
  readonly description: string | null;
  /** 分类。 */
  readonly category: string | null;
  /** 标签。 */
  readonly tags: readonly string[];
  /** 封面资产摘要。 */
  readonly cover_asset_digest: string | null;
  /** 当前发布 revision 内容摘要；null 表示草稿。 */
  readonly current_revision_digest: string | null;
  /** 当前指针最近一次设置时间。 */
  readonly published_at: Date | null;
  /** 当前指针最近一次执行者。 */
  readonly published_by: string | null;
  /** 乐观锁版本。 */
  readonly version: number;
  /** 创建者。 */
  readonly created_by: string | null;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 更新时间。 */
  readonly updated_at: Date;
}

/** `model_revisions` 表行。 */
export interface ModelRevisionRow {
  /** 所属模型 id。 */
  readonly model_id: string;
  /** revision 内容摘要。 */
  readonly content_digest: string;
  /** 内容所属 RuntimeProfile。 */
  readonly runtime_profile: string;
  /** 创作 Source 规范化摘要；导入环境为 null。 */
  readonly source_digest: string | null;
  /** 内容生产链 Source 存储引用；不可重编译时为 null。 */
  readonly source_ref: string | null;
  /** 运行 IR 资产摘要。 */
  readonly ir_asset_digest: string;
  /** revision 资产清单（JSON 数组）。 */
  readonly assets: readonly ModelRevisionAssetRow[];
  /** 版本向量（JSON 对象）。 */
  readonly version_vector: Readonly<Record<string, unknown>>;
  /** 编译测量摘要（JSON 对象）。 */
  readonly measurements: Readonly<Record<string, unknown>>;
  /** 评价证据摘要（JSON 对象）。 */
  readonly evaluation: Readonly<Record<string, unknown>>;
  /** 当前审核状态。 */
  readonly review_status: ModelReviewStatus;
  /** 审核备注。 */
  readonly review_note: string | null;
  /** 最近审核时间。 */
  readonly reviewed_at: Date | null;
  /** 最近审核执行者。 */
  readonly reviewed_by: string | null;
  /** 登记此 revision 的 run；run 清理后为 null。 */
  readonly registered_by_run_id: string | null;
  /** 登记时间。 */
  readonly created_at: Date;
}

/** revision 资产清单项（与 `@guiwei/shared` 的 `ModelRevisionAsset` 同形，列存储为 JSON）。 */
export interface ModelRevisionAssetRow {
  /** 内容寻址摘要。 */
  readonly digest: string;
  /** 资产角色。 */
  readonly role:
    | 'preview_hero'
    | 'preview_front'
    | 'preview_right'
    | 'preview_back'
    | 'preview_left'
    | 'cover'
    | 'evidence'
    | 'ir';
  /** 同角色序号。 */
  readonly ordinal: number;
  /** 字节数。 */
  readonly sizeBytes: number;
  /** 媒体类型。 */
  readonly mime: string;
}

/** `model_targets` 表行。 */
export interface ModelTargetRow {
  /** target id。 */
  readonly id: string;
  /** 所属模型 id。 */
  readonly model_id: string;
  /** 所属批次。 */
  readonly batch_id: string | null;
  /** 生成上下文物品。 */
  readonly item_id: string | null;
  /** 生产规格（内容链定义）。 */
  readonly spec: Readonly<Record<string, unknown>>;
  /** target 状态。 */
  readonly status: ModelTargetStatusRow;
  /** 创建者。 */
  readonly created_by: string | null;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 更新时间。 */
  readonly updated_at: Date;
}

/** target 状态（与数据库 CHECK 一致）。 */
export type ModelTargetStatusRow =
  | 'queued'
  | 'running'
  | 'review_pending'
  | 'done'
  | 'failed'
  | 'cancelled';

/** `model_batches` 表行。 */
export interface ModelBatchRow {
  /** batch id。 */
  readonly id: string;
  /** 批次名。 */
  readonly name: string;
  /** 批次状态。 */
  readonly status: ModelBatchStatusRow;
  /** 创建者。 */
  readonly created_by: string | null;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 更新时间。 */
  readonly updated_at: Date;
}

/** 批次状态（与数据库 CHECK 一致）。 */
export type ModelBatchStatusRow = 'open' | 'running' | 'done' | 'failed' | 'cancelled';

/** `model_runs` 表行。 */
export interface ModelRunRow {
  /** run id。 */
  readonly id: string;
  /** 所属 target id。 */
  readonly target_id: string;
  /** run 状态。 */
  readonly status: ModelRunStatusRow;
  /** 内容生产链执行引用。 */
  readonly execution_ref: string | null;
  /** 成功登记的候选 revision 摘要。 */
  readonly content_digest: string | null;
  /** 失败分类码。 */
  readonly error_code: string | null;
  /** 失败脱敏摘要。 */
  readonly error_summary: string | null;
  /** 取消请求时间。 */
  readonly cancel_requested_at: Date | null;
  /** 创建者。 */
  readonly created_by: string | null;
  /** 创建时间。 */
  readonly created_at: Date;
  /** 开始时间。 */
  readonly started_at: Date | null;
  /** 结束时间。 */
  readonly finished_at: Date | null;
}

/** run 状态（与数据库 CHECK 一致）。 */
export type ModelRunStatusRow = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

/** `library_state` 单例行。 */
export interface LibraryStateRow {
  /** 固定单例 id（=1）。 */
  readonly id: number;
  /** 当前 RuntimeProfile。 */
  readonly active_runtime_profile: string;
  /** 目录版本号（ETag/缓存失效）。 */
  readonly catalog_version: number;
  /** 最近成功导入发行物摘要提示。 */
  readonly current_release_digest: string | null;
  /** 最近一次环境级状态变更时间。 */
  readonly updated_at: Date;
}

/** 目录读查询的规范化参数。 */
export interface CatalogQuery {
  /** 作用域过滤；null 表示 system + 当前家庭。 */
  readonly scope: ModelLibraryScope | null;
  /** 名称/描述包含匹配。 */
  readonly q: string | null;
  /** 分类过滤。 */
  readonly category: string | null;
  /** 标签过滤。 */
  readonly tag: string | null;
  /** 游标（已解码的排序键 + id）。 */
  readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
  /** 每页条数（1–100）。 */
  readonly limit: number;
}

/** 工作台列表查询的规范化参数。 */
export interface WorkbenchQuery {
  /** 作用域过滤；null 表示管理员看 system + 本家庭，普通成员只看本家庭。 */
  readonly scope: ModelLibraryScope | null;
  /** 草稿/已发布过滤。 */
  readonly status: 'draft' | 'published' | null;
  /** 游标（已解码的排序键 + id）。 */
  readonly cursor: { readonly updatedAt: Date; readonly id: string } | null;
  /** 每页条数（1–100）。 */
  readonly limit: number;
}

/** 游标位置（排序键 + 唯一 id）。 */
export interface ListCursor {
  /** 排序键（时间）；null 表示首页。 */
  readonly updatedAt: Date | null;
  /** 唯一 id。 */
  readonly id: string | null;
}

/**
 * 一次 revision 候选登记端口输入（内容生产链 → 模型库）。
 *
 * 约束：候选内容必须由端口一次提交完整；模型库校验后登记 revision，端口不得直接写 revision 行。
 */
export interface ModelCandidateRegistration {
  /** 运行 id（端口回调身份）。 */
  readonly runId: string;
  /** 内容身份摘要：`sha256:` + 64 位小写十六进制。 */
  readonly contentDigest: string;
  /** 内容所属 RuntimeProfile。 */
  readonly runtimeProfile: string;
  /** 创作 Source 规范化摘要；导入/不可重编译内容为 null。 */
  readonly sourceDigest: string | null;
  /** Source 存储引用；不可重编译为 null。 */
  readonly sourceRef: string | null;
  /** 运行 IR 资产摘要。 */
  readonly irAssetDigest: string;
  /** 资产清单（含 ir 项）。 */
  readonly assets: readonly ModelRevisionAssetRow[];
  /** 版本向量。 */
  readonly versionVector: Readonly<Record<string, unknown>>;
  /** 编译测量摘要。 */
  readonly measurements: Readonly<Record<string, unknown>>;
  /** 评价证据摘要。 */
  readonly evaluation: Readonly<Record<string, unknown>>;
}

/**
 * 内容生产链端口（P3 适配实现）。
 *
 * 模型库只调用端口，不执行生成/评价/渲染/编译内部；端口不可用时命令 fail-closed（503 NOT_READY）。
 *
 * 执行状态映射：端口把模型库 Run 与内容生产链执行（生产 Run + `clay.*` 任务 + 工作区）建立
 * 一对一引用（`model_runs.execution_ref`），继续/检查/取消/只读执行视图都经该引用定位执行侧状态；
 * 端口不得写模型库 revision、target 状态或当前指针（候选登记与终态回调用模型库服务完成）。
 */
export interface ModelGenerationPort {
  /**
   * 将已创建的 run 入队执行（任务行必须与本命令写在同一事务；端口实现使用 `executor` 写 jobs）。
   *
   * @param executor 调用方事务执行器。
   * @param input run/target/model 身份、生产规格与调用者快照（AI 可用性校验需要成员身份）。
   */
  enqueueRun(executor: ModelLibrarySqlExecutor, input: {
    readonly runId: string;
    readonly targetId: string;
    readonly modelId: string;
    readonly familyId: string | null;
    readonly spec: Readonly<Record<string, unknown>>;
    readonly itemId: string | null;
    /** 调用者快照；家庭作用域用于成员 AI 可用性校验，系统作用域可为空。 */
    readonly actor?: {
      readonly userId: string;
      readonly memberId: string;
    };
  }): Promise<void>;
  /** 继续执行中的 run（用户补充要求；任务入队与状态写在调用方事务内）。 */
  continueRun(executor: ModelLibrarySqlExecutor, input: { readonly runId: string; readonly feedback: string }): Promise<void>;
  /** 重试 run 内缺失的检查。 */
  retryCheck(executor: ModelLibrarySqlExecutor, input: { readonly runId: string }): Promise<void>;
  /** 登记取消请求（内容链在检查点停止后回调终态）。 */
  cancelExecution(executor: ModelLibrarySqlExecutor, input: { readonly runId: string }): Promise<void>;
  /** 读取执行只读视图（阶段/等待原因/预览引用/评价摘要）。 */
  readExecution(input: { readonly runId: string }): Promise<ModelExecutionView>;
}

/** 内容链执行只读视图（模型库不解释内部结构）。 */
export interface ModelExecutionView {
  /** 内容链阶段标识。 */
  readonly stage?: string;
  /** 等待原因标识。 */
  readonly waitingReason?: string;
  /** 工作预览引用。 */
  readonly previewRefs?: readonly string[];
  /** 评价证据摘要。 */
  readonly evaluation?: Readonly<Record<string, unknown>>;
}

/**
 * 物品绑定端口（物品域实现）。
 *
 * 约束：绑定写入必须在本命令事务内执行；可见性/内容不可用统一 404/409；不得跨家庭。
 */
export interface ModelBindingPort {
  /** 统计指向模型的物品绑定数（删除守卫）。 */
  countBindings(executor: ModelLibrarySqlExecutor, modelId: string): Promise<number>;
  /**
   * 列出全部物品绑定指向的 revision（RuntimeProfile preflight 枚举被引用 revision）。
   *
   * @param executor 调用方事务执行器。
   * @param limit 最多返回条数（≥1）；调用方按超出上限报缺口，不做静默截断。
   * @returns 绑定清单；旧序号绑定经迁移桥推导摘要，推导不到时 `boundDigest` 为 null。
   */
  listBoundRevisions(
    executor: ModelLibrarySqlExecutor,
    limit: number,
  ): Promise<
    readonly {
      readonly itemId: string;
      readonly modelId: string;
      readonly familyId: string | null;
      readonly boundDigest: string | null;
    }[]
  >;
  /**
   * RuntimeProfile cutover：在调用方事务内把所有命中映射的绑定从 `fromDigest` 切到 `toDigest`。
   *
   * @param executor 调用方事务执行器。
   * @param input 映射清单；映射按模型/摘要去重后执行，保留物品原实例参数与 `updated_by`。
   * @returns 实际迁移的绑定数。
   * @throws 端口实现遇到不可迁移行时抛错，由调用方整体回滚。
   */
  migrateRevisionMappings(
    executor: ModelLibrarySqlExecutor,
    input: {
      readonly mappings: readonly {
        readonly modelId: string;
        readonly fromDigest: string;
        readonly toDigest: string;
      }[];
    },
  ): Promise<number>;
  /** 读取绑定清单（删除守卫与健康视图）。 */
  listBindings(
    executor: ModelLibrarySqlExecutor,
    modelId: string,
    limit: number,
  ): Promise<readonly { readonly itemId: string; readonly boundDigest: string | null }[]>;
  /** 校验物品可绑定到该 revision（存在、可写、可编辑；与绑定写在同一事务）。 */
  assertBindable(executor: ModelLibrarySqlExecutor, input: {
    readonly modelId: string;
    readonly contentDigest: string;
    readonly itemId: string;
    readonly familyId: string | null;
  }): Promise<void>;
  /**
   * 在调用方事务内把物品绑定切换到 revision，并写入实例参数。
   *
   * @returns 实际写入的物品 id。
   * @throws 绑定物理列尚未支持新摘要时由实现 fail-closed（NOT_READY），不得静默降级。
   */
  bind(
    executor: ModelLibrarySqlExecutor,
    input: {
      readonly itemId: string;
      readonly modelId: string;
      readonly contentDigest: string;
      readonly instance: Readonly<Record<string, unknown>> | null;
      readonly actorId: string;
      readonly familyId: string | null;
    },
  ): Promise<void>;
}

/**
 * 媒体资产端口（媒体域实现）：按内容摘要读取文件元数据并登记 revision 引用。
 *
 * 约束：资产字节不可回滚；事务内只登记引用与清单；缺失资产 fail-closed。
 */
export interface ModelAssetPort {
  /** 按摘要读取已提交文件元数据；缺失返回 null。 */
  stat(
    executor: ModelLibrarySqlExecutor,
    sha256Hex: string,
    familyId: string | null,
  ): Promise<ModelAssetStat | null>;
  /**
   * 按摘要读取已提交文件元数据，不区分归属家庭（发行物导出/校验跨环境内容身份）。
   *
   * @param executor 调用方事务执行器。
   * @param sha256Hex 64 位小写十六进制摘要。
   * @returns 元数据；缺失返回 null。
   */
  statAny(executor: ModelLibrarySqlExecutor, sha256Hex: string): Promise<ModelAssetStat | null>;
  /** 在调用方事务内登记 revision 资产引用。 */
  attachRevision(
    executor: ModelLibrarySqlExecutor,
    input: {
      readonly modelId: string;
      readonly contentDigest: string;
      readonly sha256Hexes: readonly string[];
    },
  ): Promise<void>;
  /**
   * 事务外把导入暂存字节写入内容寻址存储（导入资产预暂存；事务内禁止字节流 IO）。
   *
   * @param bytes 资产字节。
   * @param expectedSha256Hex 期望摘要（来自发行物/上传路径）；不一致时抛 `MODEL_ASSET_INVALID`。
   * @returns 内容寻址存储键、摘要与大小。
   * @throws 摘要不一致或存储不可用时抛 {@link import('./errors.js').ModelLibraryError}。
   */
  stage(
    bytes: Buffer,
    expectedSha256Hex: string,
  ): Promise<{ readonly storageKey: string; readonly sha256Hex: string; readonly sizeBytes: number }>;
  /**
   * 在调用方事务内登记导入暂存文件行与暂存引用（幂等）。
   *
   * @param executor 调用方事务执行器。
   * @param input 暂存资产的存储键/摘要/大小/媒体类型。
   * @throws 同摘要内容大小不一致时 `MODEL_ASSET_INVALID`。
   */
  registerStaging(
    executor: ModelLibrarySqlExecutor,
    input: {
      readonly storageKey: string;
      readonly sha256Hex: string;
      readonly sizeBytes: number;
      readonly mime: string;
    },
  ): Promise<void>;
  /**
   * 在调用方事务内清理由导入流程登记的暂存引用（apply 成功后调用；文件行由媒体 GC 回收）。
   *
   * @param executor 调用方事务执行器。
   * @param sha256Hexes 摘要集合。
   */
  releaseStaging(executor: ModelLibrarySqlExecutor, sha256Hexes: readonly string[]): Promise<void>;
}

/** 媒体资产元数据。 */
export interface ModelAssetStat {
  /** 内容 sha256（64 位小写十六进制）。 */
  readonly sha256Hex: string;
  /** 字节数。 */
  readonly sizeBytes: number;
  /** 媒体类型。 */
  readonly mime: string;
}

/** 模型库 SQL 执行器（与 `db/query` 的 `SqlExecutor` 同形；此处用结构化别名避免领域类型外泄）。 */
export interface ModelLibrarySqlExecutor {
  /**
   * 执行参数化 SQL。
   *
   * @param text SQL 文本（单语句）。
   * @param values 位置参数。
   * @returns 行集合与行数。
   */
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ readonly rows: readonly R[]; readonly rowCount: number | null }>;
}
