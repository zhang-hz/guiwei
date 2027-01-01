/**
 * 共享枚举字典：角色、状态、任务类型、AI 能力、降级模式等全部机器可读取值。
 *
 * 职责：为 `packages/shared` 的 DTO、错误码、纯函数与服务端 CHECK 约束提供同一份取值定义；
 * 数据库 `text + CHECK` 列允许的取值与本文件一一对应，禁止在文档或实现中出现第二套枚举。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §3.1（枚举一览）、§3.2（状态机）；
 * 任务阶段词典见 §7.14；降级 mode 词典见 §8。
 *
 * 约定：每个枚举同时导出 Zod enum（运行期校验与 OpenAPI 生成）与同名 TS 类型（编译期）；
 * 只表达「取值集合」，状态迁移合法性见 `state-machines.ts`，由 service 层判定。
 */
import { z } from 'zod';

/** 用户账号状态；`users.status` 唯一取值来源，停用/删除后会话失效。 */
export const UserStatus = z.enum(['active', 'suspended', 'deleted']);
/** {@link UserStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type UserStatus = z.infer<typeof UserStatus>;

/** 家庭状态；`families.status`。`pending_deletion` 为注销冷静期，期间禁止写操作。 */
export const FamilyStatus = z.enum(['active', 'pending_deletion', 'deleted']);
/** {@link FamilyStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type FamilyStatus = z.infer<typeof FamilyStatus>;

/**
 * 成员角色；`family_members.role`。`child` 仅为历史数据兼容值：
 * API 不接受该取值，权限等同 `viewer`，且不出现在成员管理 UI（ADR-139）。
 */
export const Role = z.enum(['owner', 'admin', 'editor', 'viewer', 'child']);
/** {@link Role} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type Role = z.infer<typeof Role>;

/** API 接受的成员角色（不含历史兼容值 `child`）；用于 DTO 与权限矩阵（data-and-api §6.6）。 */
export const ApiRole = z.enum(['owner', 'admin', 'editor', 'viewer']);
/** {@link ApiRole} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ApiRole = z.infer<typeof ApiRole>;

/** 邀请角色；`invitations.role`。邀请只能授予编辑或只读权限。 */
export const InviteRole = z.enum(['editor', 'viewer']);
/** {@link InviteRole} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type InviteRole = z.infer<typeof InviteRole>;

/** 认证挑战用途；`auth_challenges.purpose`，挑战一次一用。 */
export const ChallengePurpose = z.enum(['register', 'login', 'recovery']);
/** {@link ChallengePurpose} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ChallengePurpose = z.infer<typeof ChallengePurpose>;

/** 物品状态；`items.status`。状态与位置正交：借出/丢失不改变位置，待归位不是状态。 */
export const ItemStatus = z.enum(['stored', 'lent', 'lost', 'discarded', 'donated', 'wishlist']);
/** {@link ItemStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ItemStatus = z.infer<typeof ItemStatus>;

/** 物品位置变更原因；`item_moves.reason`，用于历史追溯与迁移报告。 */
export const ItemMoveReason = z.enum([
  'move',
  'structure_migration',
  'container_delete',
  'split',
  'inbox_restore',
  'bulk_import',
]);
/** {@link ItemMoveReason} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ItemMoveReason = z.infer<typeof ItemMoveReason>;

/** 格位类型；`cells.kind` 与结构行 `kind`，决定默认件位容量与渲染形态。 */
export const CellKind = z.enum(['shelf', 'drawer', 'hanging']);
/** {@link CellKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CellKind = z.infer<typeof CellKind>;

/** 收纳盒类型；`containers.kind`，决定默认容量与顶层占位件位。 */
export const ContainerKind = z.enum(['box', 'basket', 'divider', 'stack']);
/** {@link ContainerKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ContainerKind = z.infer<typeof ContainerKind>;

/** 柜体模板；`cabinets.template`。模板只影响新建默认结构，不构成校验豁免。 */
export const CabinetTemplate = z.enum([
  'wardrobe',
  'drawer_unit',
  'wall_cabinet',
  'bookshelf',
  'shoe_rack',
  'custom',
]);
/** {@link CabinetTemplate} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CabinetTemplate = z.infer<typeof CabinetTemplate>;

/** 库存流水动作；`stock_logs.action`。`amount` 带符号：out 为负、in 为正、adjust 为差值。 */
export const StockAction = z.enum(['in', 'out', 'adjust']);
/** {@link StockAction} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type StockAction = z.infer<typeof StockAction>;

/** 文件类型；`files.kind`。原图与派生图都是 `files` 行，列表只消费内容寻址 URL。 */
export const FileKind = z.enum([
  'item_photo',
  'item_photo_display',
  'item_photo_thumb',
  'cabinet_photo',
  'room_cover',
  'avatar',
  'reference_source',
  'model_thumb',
  'model_preview',
  'export_archive',
  'import_csv',
]);
/** {@link FileKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type FileKind = z.infer<typeof FileKind>;

/** 上传模式；`upload_sessions.mode`。首版只实现 `api_stream`，其余为扩展点。 */
export const UploadMode = z.enum(['api_stream', 'api_resumable', 'presigned']);
/** {@link UploadMode} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type UploadMode = z.infer<typeof UploadMode>;

/** 上传会话状态；`upload_sessions.status`，状态机见 {@link UPLOAD_SESSION_TRANSITIONS}。 */
export const UploadStatus = z.enum(['open', 'completed', 'aborted', 'expired']);
/** {@link UploadStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type UploadStatus = z.infer<typeof UploadStatus>;

/** 模型/商品条目发布状态；`catalog_entries.status` 是发布状态的唯一来源（ADR-142）。 */
export const CatalogEntryStatus = z.enum([
  'draft',
  'validated',
  'in_review',
  'approved',
  'published',
  'deprecated',
  'archived',
  'rejected',
]);
/** {@link CatalogEntryStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CatalogEntryStatus = z.infer<typeof CatalogEntryStatus>;

/** 模型目录作用域；`catalog_entries.scope` 与 `catalog_snapshots.scope`。 */
export const CatalogScope = z.enum(['system', 'family']);
/** {@link CatalogScope} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CatalogScope = z.infer<typeof CatalogScope>;

/** 商品目录作用域；`catalog_products.scope`。`third_party_cache` 仅缓存第三方公共字段。 */
export const CatalogProductScope = z.enum(['system', 'family', 'third_party_cache']);
/** {@link CatalogProductScope} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CatalogProductScope = z.infer<typeof CatalogProductScope>;

/** 商品目录条目状态；`catalog_products.status`。合并后旧条目 `merged` 并指向新条目。 */
export const CatalogProductStatus = z.enum(['active', 'deprecated', 'merged']);
/** {@link CatalogProductStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CatalogProductStatus = z.infer<typeof CatalogProductStatus>;

/** 模型审查类型；`model_reviews.kind`。系统人工审批由部署级离线 CLI 写入。 */
export const ModelReviewKind = z.enum(['ai_review', 'human_review', 'family_preview', 'sampling']);
/** {@link ModelReviewKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ModelReviewKind = z.infer<typeof ModelReviewKind>;

/** 模型审查结论；`model_reviews.decision`。`changes_requested` 不等于发布状态，条目退回 draft。 */
export const ModelReviewDecision = z.enum(['approved', 'rejected', 'changes_requested']);
/** {@link ModelReviewDecision} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ModelReviewDecision = z.infer<typeof ModelReviewDecision>;

/** 异步任务状态；`jobs.status`。`queued` 是唯一排队状态，终态不可逆。 */
export const JobStatus = z.enum(['queued', 'running', 'done', 'dead', 'canceled']);
/** {@link JobStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type JobStatus = z.infer<typeof JobStatus>;

/** 异步任务类型；`jobs.type`。与 DDL CHECK 同源，禁止文档/DDL 两套。 */
export const JobType = z.enum([
  'media.thumbnail',
  'media.gc',
  'model.generate',
  'model.render',
  'model.review',
  'model.publish',
  'model.continue',
  'model.batch',
  'clay.generate',
  'clay.render',
  'clay.review',
  'clay.publish',
  'clay.continue',
  'clay.recompile',
  'clay.batch',
  'search.index.item',
  'search.reindex.family',
  'ai.storage_advice',
  'ai.memory.aggregate',
  'export.family',
  'notify.reminder.scan',
  'ops.cleanup',
]);
/** {@link JobType} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type JobType = z.infer<typeof JobType>;

/** AI 运行类型；`runs.kind`。runtime Run 只有执行状态，不写 `run_steps`、不进入人工闸门。 */
export const RunKind = z.enum(['runtime', 'production']);
/** {@link RunKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type RunKind = z.infer<typeof RunKind>;

/** AI 运行状态；`runs.status`。`waiting_human` 仅生产 Run。 */
export const RunStatus = z.enum([
  'queued',
  'running',
  'waiting_human',
  'done',
  'failed',
  'canceled',
]);
/** {@link RunStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type RunStatus = z.infer<typeof RunStatus>;

/** 运行步骤类型；`run_steps.type`。 */
export const RunStepType = z.enum(['model', 'tool', 'human', 'stage']);
/** {@link RunStepType} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type RunStepType = z.infer<typeof RunStepType>;

/**
 * 人工闸门等待原因；`GET /jobs/:id` 的 `waitingReason`。
 *
 * `model_action` 表示模型 Run 等待用户在工作区内继续修订、重试检查或确认使用；
 * 具体动作由 `model_workspaces.status` 区分，不使用 Run/Kind 推断。
 */
export const RunWaitReason = z.enum([
  'family_preview',
  'human_approval',
  'sampling_review',
  'model_action',
]);
/** {@link RunWaitReason} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type RunWaitReason = z.infer<typeof RunWaitReason>;

/** AI 能力；`ai_usage.kind`、`ai_quotas.kind`、`ai_cache.capability`。配额按能力独立计算。 */
export const AiCapability = z.enum([
  'add_item',
  'complete_item',
  'storage_advice',
  'find.parse',
  'find.answer',
  'web.search',
  'model.author',
  'model.review',
  'system.memory',
]);
/** {@link AiCapability} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type AiCapability = z.infer<typeof AiCapability>;

/** AI 调用结果；`ai_usage.status`。非 `ok` 也计入用量与成本审计。 */
export const AiCallStatus = z.enum(['ok', 'error', 'rate_limited', 'disabled', 'blocked']);
/** {@link AiCallStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type AiCallStatus = z.infer<typeof AiCallStatus>;

/**
 * 通知类型；`notifications.kind`。P0 产生 `low_stock/expiring/expired/inbox/system`；
 * `borrow_due/seasonal` 为 P1 保留枚举，首版不产生（ADR-151）。
 */
export const NotificationKind = z.enum([
  'low_stock',
  'expiring',
  'expired',
  'inbox',
  'system',
  'borrow_due',
  'seasonal',
]);
/** {@link NotificationKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type NotificationKind = z.infer<typeof NotificationKind>;

/** 通知状态；`notifications.state`。`dismissed` 触发家庭配置的免打扰窗口，不新增状态。 */
export const NotificationState = z.enum(['unread', 'read', 'dismissed', 'handled']);
/** {@link NotificationState} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type NotificationState = z.infer<typeof NotificationState>;

/** 提醒类型；`reminders.type`。`borrow_due/seasonal` 为 P1 保留，首版不产生。 */
export const ReminderType = z.enum([
  'low_stock',
  'expiring',
  'expired',
  'inbox',
  'borrow_due',
  'seasonal',
]);
/** {@link ReminderType} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ReminderType = z.infer<typeof ReminderType>;

/** 导出格式；`export_jobs.format`。`json_zip` 为全量归档，`csv` 为表格导出。 */
export const ExportFormat = z.enum(['json_zip', 'csv']);
/** {@link ExportFormat} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ExportFormat = z.infer<typeof ExportFormat>;

/** 导出任务状态；`export_jobs.status`。产物链接短期有效，过期置 `expired`。 */
export const ExportStatus = z.enum(['queued', 'processing', 'ready', 'failed', 'expired']);
/** {@link ExportStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ExportStatus = z.infer<typeof ExportStatus>;

/** 审计结果；`audit_logs.result`。审计只追加，业务请求不可删改。 */
export const AuditResult = z.enum(['success', 'failure']);
/** {@link AuditResult} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type AuditResult = z.infer<typeof AuditResult>;

/** 场景聚合详细度；`GET /cabinets/:id/scene?detail=`，`summary` 供列表消费。 */
export const SceneDetail = z.enum(['summary', 'full']);
/** {@link SceneDetail} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type SceneDetail = z.infer<typeof SceneDetail>;

/** 检索降级模式；响应 `mode`。`empty` 表示零结果，不伪造匹配。 */
export const SearchMode = z.enum(['hybrid', 'keyword', 'fuzzy', 'empty']);
/** {@link SearchMode} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type SearchMode = z.infer<typeof SearchMode>;

/** AI 草稿响应模式；`draft` 正常产草稿，`disabled`/`degraded` 仅保留向后兼容（运行时不再返回）。 */
export const AiDraftMode = z.enum(['draft', 'disabled', 'degraded']);
/** {@link AiDraftMode} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type AiDraftMode = z.infer<typeof AiDraftMode>;

/** 商品目录解析状态；`hit` 命中、`miss` 未收录、`unavailable` 外部目录不可用。 */
export const CatalogLookupStatus = z.enum(['hit', 'miss', 'unavailable']);
/** {@link CatalogLookupStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CatalogLookupStatus = z.infer<typeof CatalogLookupStatus>;

/** 模型解析状态：精确可用 / 不可用（无回退；物品绑定精确 revision）。 */
export const ModelResolveStatus = z.enum(['exact', 'unavailable']);
/** {@link ModelResolveStatus} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type ModelResolveStatus = z.infer<typeof ModelResolveStatus>;

/** 降级提示；`Problem.fallback` 与 AI/检索响应的降级出口，前端据此给出手动入口。 */
export const FallbackHint = z.enum(['manual', 'keyword', 'basic_stats']);
/** {@link FallbackHint} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type FallbackHint = z.infer<typeof FallbackHint>;

/** 叠放预设；`buildStackPreset` 的输入，只改 placement 不改容器内容。 */
export const StackPreset = z.enum([
  'side_by_side',
  'one_over_two',
  'two_over_one',
  'one_over_four',
  'two_by_two',
]);
/** {@link StackPreset} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type StackPreset = z.infer<typeof StackPreset>;

/**
 * 任务阶段词典：`stage` 只用于展示与 SSE 文案，不参与状态判定。
 *
 * 权威文档：data-and-api §7.14「任务 stage 词典」；新增任务类型必须同时登记阶段集合。
 */
export const JOB_STAGES: Readonly<Record<JobType, readonly string[]>> = {
  'model.generate': [
    'authoring',
    'validating',
    'compiling',
    'rendering',
    'reviewing',
    'revising',
    'awaiting_approval',
    'awaiting_preview',
    'publishing',
    'deriving',
  ],
  'model.continue': [
    'authoring',
    'validating',
    'compiling',
    'rendering',
    'reviewing',
    'revising',
    'awaiting_approval',
    'awaiting_preview',
    'publishing',
    'deriving',
  ],
  'model.render': ['loading', 'rendering', 'storing'],
  'model.review': ['loading', 'reviewing', 'settling'],
  'model.publish': ['validating', 'publishing', 'snapshotting'],
  'media.thumbnail': ['decoding', 'resizing', 'encoding'],
  'search.index.item': ['loading', 'tokenizing', 'indexing'],
  'export.family': ['collecting', 'packing', 'finalizing'],
  'ai.storage_advice': ['context', 'analyzing', 'finalizing'],
  'notify.reminder.scan': ['scanning', 'persisting'],
  'media.gc': [],
  'model.batch': [],
  'clay.generate': [
    'authoring',
    'validating',
    'compiling',
    'rendering',
    'reviewing',
    'revising',
    'awaiting_approval',
    'awaiting_preview',
    'publishing',
    'deriving',
  ],
  'clay.continue': [
    'authoring',
    'validating',
    'compiling',
    'rendering',
    'reviewing',
    'revising',
    'awaiting_approval',
    'awaiting_preview',
    'publishing',
    'deriving',
  ],
  'clay.render': ['loading', 'rendering', 'storing'],
  'clay.review': ['loading', 'reviewing', 'settling'],
  'clay.publish': ['validating', 'publishing', 'snapshotting'],
  'clay.recompile': ['loading', 'compiling', 'storing'],
  'clay.batch': [],
  'search.reindex.family': [],
  'ai.memory.aggregate': [],
  'ops.cleanup': [],
};

/* -------------------------------------------------------------------------------------------------
 * 标签域（编码 / 二维码 / 标签打印）取值集合。
 * 权威：`docs/architecture/implementation/data-and-api.md` §3.1（枚举一览）、§4.9（标签域）；
 * 数据库 CHECK 与本文件同源。
 * ----------------------------------------------------------------------------------------------- */

/** 码状态：`active` 已发码且恰有一个开放绑定；`retired` 终态（标签丢失/损坏/人工退役/转移替换/实体硬删）。 */
export const CodeState = z.enum(['active', 'retired']);
/** {@link CodeState} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CodeState = z.infer<typeof CodeState>;

/** 标签实体类型：物品 / 收纳盒（柜体与房间不需要标签，只作为位置印在物品标签上）。 */
export const LabelEntityType = z.enum(['item', 'container']);
/** {@link LabelEntityType} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelEntityType = z.infer<typeof LabelEntityType>;

/** 模板种类；与实体类型一一对应，创建后不可改。 */
export const LabelTemplateKind = z.enum(['item', 'container']);
/** {@link LabelTemplateKind} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelTemplateKind = z.infer<typeof LabelTemplateKind>;

/** 版式：`standard`（QR 左 + 右列 + 底部短码）/ `minimal`（QR 居中 + 名称 + 短码）。 */
export const LabelLayout = z.enum(['standard', 'minimal']);
/** {@link LabelLayout} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelLayout = z.infer<typeof LabelLayout>;

/** 输出变体；`png_1x` PDF 内嵌源/桌面下载，`png_2x` 照片打印，`label_pdf` 单件，`batch_pdf` 多页批量。 */
export const LabelVariant = z.enum(['png_1x', 'png_2x', 'label_pdf', 'batch_pdf']);
/** {@link LabelVariant} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelVariant = z.infer<typeof LabelVariant>;

/** 打印动作（记录写入口的唯一动作集合）：导出 / 分享 / 已贴好确认。 */
export const LabelPrintAction = z.enum(['exported', 'shared', 'stuck']);
/** {@link LabelPrintAction} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelPrintAction = z.infer<typeof LabelPrintAction>;

/**
 * 位置打印模式（仅影响打印/预览内容，不写入模板 spec 或实体位置）：
 * `auto` 按当前位置自动解析；`off` 不打印位置；`full` 完整位置；`relative` 相对位置。
 */
export const LabelLocationPrint = z.enum(['auto', 'off', 'full', 'relative']);
/** {@link LabelLocationPrint} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelLocationPrint = z.infer<typeof LabelLocationPrint>;

/** 实体标签展示状态（互斥，优先级 `retired > stuck > exported > unprinted > noCode`）。 */
export const EntityLabelState = z.enum(['noCode', 'unprinted', 'exported', 'stuck', 'retired']);
/** {@link EntityLabelState} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type EntityLabelState = z.infer<typeof EntityLabelState>;

/** 列表筛选值：展示状态 + 叠加的“内容有更新”。 */
export const PrintStateFilter = z.enum([
  'noCode',
  'unprinted',
  'exported',
  'stuck',
  'retired',
  'contentUpdated',
]);
/** {@link PrintStateFilter} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type PrintStateFilter = z.infer<typeof PrintStateFilter>;

/** 退役原因；API 只接受前三个，`replaced_by_transfer` 由转移事务写，`entity_purged` 由删除触发器写。 */
export const CodeRetiredReason = z.enum([
  'label_lost',
  'label_damaged',
  'manual',
  'replaced_by_transfer',
  'entity_purged',
]);
/** {@link CodeRetiredReason} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CodeRetiredReason = z.infer<typeof CodeRetiredReason>;

/** 绑定关闭原因；绑定行只关闭、不删除。 */
export const CodeBindingCloseReason = z.enum(['transferred', 'retired', 'entity_purged']);
/** {@link CodeBindingCloseReason} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type CodeBindingCloseReason = z.infer<typeof CodeBindingCloseReason>;

/** 介质预设（shared 常量 `MEDIA_PRESETS` 的键；无表）。 */
export const LabelMediaPresetId = z.enum([
  'media-40x30-gap',
  'media-45x30-gap',
  'media-48x30-gap',
  'media-48x40-gap',
  'media-30x40-gap',
  'custom',
]);
/** {@link LabelMediaPresetId} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelMediaPresetId = z.infer<typeof LabelMediaPresetId>;

/** 介质纸张形态：缝标 / 连续纸（仅打印指引差异，不影响像素）。 */
export const LabelPaper = z.enum(['gap', 'continuous']);
/** {@link LabelPaper} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelPaper = z.infer<typeof LabelPaper>;

/** 介质材质：热敏 / 合成（仅指引与建议差异，不影响像素）。 */
export const LabelMaterial = z.enum(['thermal', 'synthetic']);
/** {@link LabelMaterial} 的 TypeScript 类型（由 Zod 枚举推导）。 */
export type LabelMaterial = z.infer<typeof LabelMaterial>;
