/**
 * 管理台与运维 DTO（data-and-api §7.16）。
 *
 * 职责：PC 管理台统计、物品表格（含 total）、批量操作、导出、任务列表、审计（P1）、存储统计；
 * 资源列表复用公开读端点，只有需要 `total`/聚合的视图使用本域端点。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.16、§6.6（管理权限）、§8（错误码）；
 * ADR-143（管理台鉴权 = 家庭 owner/admin）、ADR-151（审计/任务看板/CSV 为 P1 边界）。
 *
 * 约束：管理台不设 `/admin/{resource}` 专用列表（避免第二套查询语义）；
 * 批量操作逐行返回结果、失败不吞行；量级受 §6.7 限流与体积约束。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ApiRole, JobStatus, JobType } from '../enums.js';
import { BooleanQuery, CursorQuery, Id, Page, Timestamp } from './common.js';
import { ExportJobResponse } from './family.js';
import { HomeSummaryResponse } from './home.js';
import { ItemsQuery, ItemSummaryDTO } from './items.js';
import { Job } from './jobs.js';

/** 管理台统计响应（概览 KPI + 模型覆盖 + 存储）。 */
export const AdminStatsResponse = z.object({
  /** 与首页同口径的计数。 */
  counts: HomeSummaryResponse.shape.counts,
  /** 按分类计数。 */
  byCategory: z.array(z.object({ category: z.string(), count: z.number().int() })),
  /** 按房间计数。 */
  byRoom: z.array(
    z.object({
      roomId: z.string(),
      roomName: z.string(),
      itemCount: z.number().int(),
      cabinetCount: z.number().int(),
    }),
  ),
  /** 低库存物品（最多 20 条）。 */
  lowStock: z.array(ItemSummaryDTO).max(20),
  /** 临期物品（最多 20 条）。 */
  expiring: z.array(ItemSummaryDTO).max(20),
  /** 模型库指标（目录是当前态查询：当前指针非空即已发布，无目录条目/发布台账表）。 */
  model: z.object({
    /** 可见模型总数（system + 本家庭，含草稿）。 */
    entries: z.number().int(),
    /** 按派生发布状态计数（`published` 当前指针非空 / `draft` 当前指针为空）。 */
    byStatus: z.record(z.string(), z.number().int()),
    /** 系统模型中占位类别（`category='placeholder'`）比例 0–1。 */
    placeholderRate: z.number(),
    /** 覆盖度（可空；未计算时为 null）。 */
    coverage: z.number().nullable(),
    /** 按 `scope:published|draft` 统计的模型数（`models`，无软删/状态枚举）。 */
    modelsByScopeStatus: z.record(z.string(), z.number().int()).optional(),
    /** 按审核当前状态统计的 revision 数（`model_revisions.review_status`）。 */
    revisionsByStatus: z.record(z.string(), z.number().int()).optional(),
    /** 已发布系统模型数（`models` scope=system 且当前指针非空）。 */
    systemModels: z.number().int().optional(),
  }),
  /** 存储指标。 */
  storage: z.object({
    /** 媒体字节数。 */
    mediaBytes: z.number().int(),
    /** 文件数。 */
    fileCount: z.number().int(),
    /** 磁盘使用比例 0–1。 */
    diskUsedRatio: z.number(),
  }),
  /** 统计生成时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link AdminStatsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminStatsResponse = z.infer<typeof AdminStatsResponse>;

/** 管理台物品表格查询（复用物品查询 + 管理端排序/筛选 + total 展示）。 */
export const AdminItemsQuery = ItemsQuery.extend({
  /** 排序字段（管理台白名单）。 */
  sort: z.enum(['updatedAt', 'createdAt', 'name']).default('updatedAt'),
  /** 只看低库存（等价 `filter=low`；`filter` 存在时以 `filter` 为准）。 */
  lowOnly: BooleanQuery.optional(),
  /** 快捷入口筛选：`low`/`expiring` 优先于常规筛选（不取交集）；`inbox` 等价常规 `inbox=1` 并参与交集。 */
  filter: z.enum(['low', 'expiring', 'inbox']).optional(),
});
/** {@link AdminItemsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminItemsQuery = z.infer<typeof AdminItemsQuery>;

/** 管理台物品表格响应（含 `total` 仅用于展示）。 */
export const AdminItemsResponse = Page(ItemSummaryDTO);
/** {@link AdminItemsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminItemsResponse = z.infer<typeof AdminItemsResponse>;

/** 批量操作类型。 */
export const BulkItemAction = z.enum(['move', 'status', 'delete', 'restore']);
/** {@link BulkItemAction} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BulkItemAction = z.infer<typeof BulkItemAction>;

/** 批量物品操作请求（幂等键必填；逐行独立事务，部分成功显式列出）。 */
export const BulkItemsRequest = z.strictObject({
  /** 操作类型。 */
  action: BulkItemAction,
  /** 物品 id 列表（1–200）。 */
  itemIds: z.array(z.string()).min(1).max(200),
  /** 操作载荷：移动 / 状态 / 空。 */
  payload: z.union([
    z.object({
      to: z.union([
        z.object({ cellKey: z.string() }),
        z.object({ containerId: z.string() }),
        z.object({ inbox: z.literal(true) }),
      ]),
    }),
    z.object({ status: z.enum(['stored', 'lost', 'discarded', 'donated', 'wishlist']) }),
    z.object({}),
  ]),
});
/** {@link BulkItemsRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BulkItemsRequest = z.infer<typeof BulkItemsRequest>;

/** 批量物品操作响应（逐行结果，失败不吞行）。 */
export const BulkItemsResponse = z.object({
  /** 请求 id（审计与幂等追踪）。 */
  requestId: z.string(),
  /** 总行数。 */
  total: z.number().int(),
  /** 成功行数。 */
  succeeded: z.number().int(),
  /** 失败行数。 */
  failed: z.number().int(),
  /** 逐行结果。 */
  items: z.array(
    z.object({
      /** 请求内行号（从 0 开始）。 */
      index: z.number().int(),
      /** 物品 id。 */
      itemId: z.string(),
      /** 该行是否成功。 */
      ok: z.boolean(),
      /** 失败错误码（成功为 null）。 */
      code: z.string().nullable(),
      /** 失败说明（成功为 null）。 */
      message: z.string().nullable(),
      /** 该物品新版本号（成功时）。 */
      version: z.number().int().nullable(),
    }),
  ),
});
/** {@link BulkItemsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BulkItemsResponse = z.infer<typeof BulkItemsResponse>;

/** 管理台导出查询（异步任务；进度经 `/jobs/:id/events`）。 */
export const AdminExportQuery = z.strictObject({
  /** 导出格式（默认 csv）。 */
  format: z.enum(['csv', 'json_zip']).default('csv'),
  /** 筛选条件（原样传给导出任务）。 */
  filters: z.record(z.string(), z.unknown()).default({}),
});
/** {@link AdminExportQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminExportQuery = z.infer<typeof AdminExportQuery>;

/** 管理台任务列表查询（模型工作室用 `typePrefix=clay.`）。 */
export const AdminJobsQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 按状态筛选。 */
  status: JobStatus.optional(),
  /** 按任务类型筛选。 */
  type: JobType.optional(),
  /** 按类型前缀筛选（必须以 `.` 结尾，如 `clay.`）。 */
  typePrefix: z
    .string()
    .max(40)
    .refine((value) => value === '' || value.endsWith('.'), { message: 'typePrefix 必须以 . 结尾' })
    .optional(),
});
/** {@link AdminJobsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminJobsQuery = z.infer<typeof AdminJobsQuery>;

/** 管理台任务列表响应（含 total 仅用于展示）。 */
export const AdminJobsResponse = Page(Job);
/** {@link AdminJobsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminJobsResponse = z.infer<typeof AdminJobsResponse>;

/** 审计查询参数（P1 边界；只读筛选：动作/操作者/实体/结果/时间窗口）。 */
export const AdminAuditQuery = z.strictObject({
  ...CursorQuery.shape,
  /** 按动作精确筛选。 */
  action: z.string().max(120).optional(),
  /** 按动作前缀筛选（如 `item.`；以 `.` 结尾时按前缀匹配）。 */
  actionPrefix: z.string().max(120).optional(),
  /** 按操作者用户 id 筛选。 */
  actorId: z.string().optional(),
  /** 按实体类型筛选（如 `item`、`import_batch`）。 */
  entityType: z.string().max(60).optional(),
  /** 按实体 id 筛选（uuid；如物品 id）。 */
  entityId: z.string().uuid().optional(),
  /** 按结果筛选。 */
  result: z.enum(['success', 'failure']).optional(),
  /** 发生时间下界（含，UTC ISO 时间）。 */
  createdFrom: Timestamp.optional(),
  /** 发生时间上界（含，UTC ISO 时间）。 */
  createdTo: Timestamp.optional(),
});
/** {@link AdminAuditQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminAuditQuery = z.infer<typeof AdminAuditQuery>;

/** 审计条目（P1 边界；只追加、不可删改）。 */
export const AdminAuditEntry = z.object({
  /** 审计 id。 */
  id: z.string(),
  /** 动作标识（如 `family.settings.update`）。 */
  action: z.string(),
  /** 操作者展示名（可空）。 */
  actorName: z.string().nullable(),
  /** 实体类型（可空）。 */
  entityType: z.string().nullable(),
  /** 实体 id（可空）。 */
  entityId: z.string().nullable(),
  /** 结果。 */
  result: z.enum(['success', 'failure']),
  /** 失败错误码（成功为 null）。 */
  failureCode: z.string().nullable(),
  /** 摘要（脱敏字段）。 */
  summary: z.record(z.string(), z.unknown()),
  /** 请求链路 id（可空）。 */
  requestId: z.string().nullable(),
  /** 发生时间（UTC）。 */
  createdAt: Timestamp,
});
/** {@link AdminAuditEntry} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminAuditEntry = z.infer<typeof AdminAuditEntry>;

/** 管理台审计响应（游标分页）。 */
export const AdminAuditResponse = Page(AdminAuditEntry);
/** {@link AdminAuditResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminAuditResponse = z.infer<typeof AdminAuditResponse>;

/** 管理端账号状态（`users.status` 的可展示子集；软删账号不出现在用户目录）。 */
export const AdminUserStatus = z.enum(['active', 'suspended']);
/** {@link AdminUserStatus} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserStatus = z.infer<typeof AdminUserStatus>;

/**
 * 管理端用户目录条目（账号 + 当前家庭成员关系）。
 *
 * 端点引用：`GET /admin/users`（owner 只读）。
 * 边界：只包含登录名、展示名、角色、账号状态与时间戳；不返回密码哈希、Passkey 凭据、会话或任何密钥。
 */
export const AdminUser = z.object({
  /** 用户 id（改用户名/改密码的目标）。 */
  id: z.string(),
  /** 家庭成员关系 id（角色变更/移除的目标；与 `GET /family/members` 的成员 id 同源）。 */
  memberId: z.string(),
  /** 家庭内展示名。 */
  displayName: z.string(),
  /** 登录用户名（实例内唯一，大小写不敏感）。 */
  loginId: z.string(),
  /** 家庭角色。 */
  role: ApiRole,
  /** 账号状态。 */
  status: AdminUserStatus,
  /** 最近登录时间（UTC）；从未登录为 null。 */
  lastLoginAt: Timestamp.nullable(),
  /** 账号创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 加入家庭时间（UTC）。 */
  joinedAt: Timestamp,
  /** 是否为当前请求者。 */
  isSelf: z.boolean(),
});
/** {@link AdminUser} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUser = z.infer<typeof AdminUser>;

/** 管理端用户目录响应（家庭内全部有效账号，按加入时间升序）。 */
export const AdminUsersResponse = z.object({
  /** 用户条目。 */
  items: z.array(AdminUser),
});
/** {@link AdminUsersResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUsersResponse = z.infer<typeof AdminUsersResponse>;

/** 管理端单个用户响应（添加用户与改用户名返回）。 */
export const AdminUserResponse = z.object({
  /** 用户条目。 */
  user: AdminUser,
});
/** {@link AdminUserResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserResponse = z.infer<typeof AdminUserResponse>;

/** 管理端用户目录查询。 */
export const AdminUsersQuery = z.strictObject({
  /** 按展示名或用户名模糊筛选（可选；空串等价不过滤）。 */
  q: z.string().trim().max(40).optional(),
});
/** {@link AdminUsersQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUsersQuery = z.infer<typeof AdminUsersQuery>;

/** 用户名约束（3–40 字符且不含空白；登录名唯一，大小写不敏感）。 */
const AdminLoginId = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^\S+$/u, '用户名不能包含空格');

/**
 * 管理端添加用户请求：一次创建账号并加入当前家庭。
 *
 * 端点引用：`POST /admin/users`。
 * 约束：密码为直接设置值（12–128 位），服务端用 Argon2id 保存且不回传；角色不接受 owner
 * （所有权只能通过所有权转移变更）。
 */
export const CreateAdminUserRequest = z.strictObject({
  /** 家庭内展示名（1–40 字符）。 */
  displayName: z.string().trim().min(1).max(40),
  /** 登录用户名（3–40 字符，唯一）。 */
  loginId: AdminLoginId,
  /** 登录密码（12–128 字符）。 */
  password: z.string().min(12).max(128),
  /** 新成员角色；默认可编辑。 */
  role: z.enum(['admin', 'editor', 'viewer']).default('editor'),
});
/** {@link CreateAdminUserRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateAdminUserRequest = z.infer<typeof CreateAdminUserRequest>;

/** 管理端改用户名请求（保存即生效；不影响现有会话）。 */
export const AdminUsernamePatch = z.strictObject({
  /** 新用户名（3–40 字符，唯一）。 */
  loginId: AdminLoginId,
});
/** {@link AdminUsernamePatch} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUsernamePatch = z.infer<typeof AdminUsernamePatch>;

/** 管理端改密码请求（管理员直接设置新密码；不需要旧密码）。 */
export const AdminPasswordPatch = z.strictObject({
  /** 新密码（12–128 字符）。 */
  password: z.string().min(12).max(128),
});
/** {@link AdminPasswordPatch} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminPasswordPatch = z.infer<typeof AdminPasswordPatch>;

/** 管理端用户路径参数（用户 id）。 */
export const AdminUserIdParams = z.strictObject({
  /** 用户 id。 */
  id: Id,
});
/** {@link AdminUserIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserIdParams = z.infer<typeof AdminUserIdParams>;

/** 管理端导出响应（复用导出任务状态 DTO）。 */
export const AdminExportResponse = ExportJobResponse;
/** {@link AdminExportResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminExportResponse = z.infer<typeof AdminExportResponse>;

/** 存储统计响应（媒体配额与磁盘水位）。 */
export const StorageStatsResponse = z.object({
  /** 媒体字节数。 */
  mediaBytes: z.number().int(),
  /** 文件数。 */
  fileCount: z.number().int(),
  /** 导出产物字节数。 */
  exportBytes: z.number().int(),
  /** 磁盘使用比例 0–1。 */
  diskUsedRatio: z.number(),
  /** 家庭媒体配额（字节）。 */
  mediaQuotaBytes: z.number().int(),
});
/** {@link StorageStatsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StorageStatsResponse = z.infer<typeof StorageStatsResponse>;

/**
 * 运维中心一键操作类型（固定动作白名单）。
 *
 * 仅允许备份/校验/清理/证书续期并部署；升级部署、恢复、演练与回滚只允许通过 `ops` CLI 执行，
 * 不提供 Web 入口，避免把危险运维能力暴露给浏览器会话。
 */
const OpsActionKind = z.enum(['backup', 'verify', 'gc', 'cert-renew']);

/** 一键操作生命周期状态：queued（已写队列）→ running → succeeded/failed。 */
const OpsActionStatus = z.enum(['queued', 'running', 'succeeded', 'failed']);

/** 备份/校验/演练的结果状态；`unknown` 表示无记录或无法判定。 */
const OpsResultStatus = z.enum(['ok', 'failed', 'unknown']);

/** 证书状态；`warning` 表示可用但临近到期，`not-enabled` 表示未启用 CDN 证书检查，`unknown` 表示尚未检查。 */
const OpsCertificateStatus = z.enum(['ok', 'warning', 'failed', 'unknown', 'not-enabled']);

/**
 * 运维中心一键操作请求（owner）。
 *
 * 端点引用：`POST /admin/ops/actions`。请求只声明动作类型，不接受任意命令/参数，也不接受主机路径；
 * 同 action 已有排队或运行中的请求时返回 409 `CONFLICT`。可选 `replayOf` 只用于重放已失败且
 * 动作一致的原请求：新请求独立入队、独立审计，不复用原 requestId。
 */
export const AdminOpsActionRequest = z.strictObject({
  /** 动作类型：立即备份 / 校验最近备份 / 清理保留 / 证书续期并部署。 */
  action: OpsActionKind,
  /** 可选：要重放的已失败原请求 UUID；仅原请求 `failed` 且动作一致时接受。 */
  replayOf: Id.optional(),
});
/** {@link AdminOpsActionRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminOpsActionRequest = z.infer<typeof AdminOpsActionRequest>;

/**
 * 运维中心一键操作状态（管理台轮询）。
 *
 * 端点引用：`POST /admin/ops/actions`（202 返回）与 `GET /admin/ops/actions/{requestId}`（owner/admin）。
 * 状态由 host agent 串行消费队列后写入 results 目录；`exitCode`/`message` 为执行结果摘要，
 * 不包含主机路径、命令全文或凭据。
 */
export const AdminOpsAction = z.object({
  /** 操作请求 id（服务端生成的 UUID；host 队列文件名与之一致）。 */
  requestId: Id,
  /** 动作类型（固定白名单）。 */
  action: OpsActionKind,
  /** 生命周期状态。 */
  status: OpsActionStatus,
  /** 请求排队时间（UTC）。 */
  requestedAt: Timestamp,
  /** 开始执行时间（UTC）；未开始为 null。 */
  startedAt: Timestamp.nullable(),
  /** 结束时间（UTC）；未结束为 null。 */
  finishedAt: Timestamp.nullable(),
  /** 可读结果说明（中文，无主机路径/密钥）；无说明为 null。 */
  message: z.string().max(500).nullable(),
  /** 进程退出码；未结束或无退出码为 null。 */
  exitCode: z.number().int().nullable(),
});
/** {@link AdminOpsAction} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminOpsAction = z.infer<typeof AdminOpsAction>;

/**
 * 运维中心聚合状态（owner/admin 只读）。
 *
 * 端点引用：`GET /admin/ops/status`。数据来自 host `ops status --write` 生成的只读状态文件；
 * 各区块独立降级：状态文件缺失/字段非法时对应区块为 `null`，原因写入 `warnings`（中文），
 * **不返回 500、不暴露主机路径/密钥/备份凭据**。
 */
export const AdminOpsStatus = z.object({
  /** 状态生成时间（UTC）。 */
  generatedAt: Timestamp,
  /** 备份与恢复状态（状态文件缺失/非法为 null）。 */
  backup: z
    .object({
      /** 最近一次备份（无记录为 null）。 */
      lastBackup: z
        .object({
          /** 完成时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 结果状态。 */
          status: OpsResultStatus,
          /** 备份标签（定时 `scheduled` / 手动标签）。 */
          label: z.string().max(100).nullable(),
          /** OSS 远端目录 URI（如 `oss://…/backups/<时间戳>`；不是主机路径）。 */
          remoteDir: z.string().max(300).nullable(),
          /** 数据库转储 SHA-256（64 位小写十六进制）；未知为 null。 */
          dbSha256: z
            .string()
            .regex(/^[0-9a-f]{64}$/u)
            .nullable(),
          /** 数据库转储字节数；未知为 null。 */
          dbBytes: z.number().int().nonnegative().nullable(),
          /** 媒体归档文件数；未知为 null。 */
          mediaFiles: z.number().int().nonnegative().nullable(),
          /** 媒体归档字节数；未知为 null。 */
          mediaBytes: z.number().int().nonnegative().nullable(),
          /** OSS 对象数；未知为 null。 */
          ossObjects: z.number().int().nonnegative().nullable(),
          /** OSS 对象总字节数；未知为 null。 */
          ossBytes: z.number().int().nonnegative().nullable(),
          /** 是否已完成远端逐文件校验（上传且校验通过才为 true）。 */
          verified: z.boolean(),
          /** 失败原因摘要（无失败时省略）。 */
          error: z.string().max(500).optional(),
        })
        .nullable(),
      /** 最近一次备份校验（无记录为 null）。 */
      lastVerify: z
        .object({
          /** 校验时间（UTC）。 */
          at: Timestamp.nullable(),
          /** 结果状态。 */
          status: OpsResultStatus,
          /** 远端期望对象数；未知为 null。 */
          objects: z.number().int().nonnegative().nullable(),
          /** 实际对账对象数；未知为 null。 */
          actualObjects: z.number().int().nonnegative().nullable(),
          /** 校验的 OSS 远端目录 URI；未知为 null。 */
          remoteDir: z.string().max(300).nullable(),
          /** 可读说明/失败原因（无内容时省略）。 */
          message: z.string().max(500).optional(),
        })
        .nullable(),
      /** 最近一次隔离库恢复演练（无记录为 null）。 */
      lastDrill: z
        .object({
          /** 演练时间（UTC）。 */
          at: Timestamp.nullable(),
          /** 结果状态。 */
          status: OpsResultStatus,
          /** 恢复耗时（秒），用于 RTO 观测；未知为 null。 */
          rtoSeconds: z.number().int().nonnegative().nullable(),
          /** OSS 解冻耗时（秒）；未知为 null。 */
          thawSeconds: z.number().int().nonnegative().nullable(),
          /** 关键表计数（键由演练脚本定义，如 `schema_migrations`/`models`）。 */
          counts: z.record(z.string(), z.number().int().nonnegative()),
          /** 可读说明/失败原因（无内容时省略）。 */
          message: z.string().max(500).optional(),
        })
        .nullable(),
      /**
       * 最近一次校验失败（若有；旧服务端可能缺省）。
       *
       * 与 `lastVerify.status` 分开表达：成功校验可能晚于失败，但失败原因仍需可见，
       * 且校验失败必须让「可恢复」结论降级（由服务端 warnings 与前端结论共同表达）。
       */
      lastVerifyFailure: z
        .object({
          /** 失败时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 失败说明（中文，无主机路径/密钥）。 */
          message: z.string().max(500).nullable(),
          /** 失败校验的 OSS 远端目录；未知为 null。 */
          remoteDir: z.string().max(300).nullable(),
        })
        .nullable()
        .optional(),
      /** 最近一次备份失败（若有；旧服务端可能缺省）。 */
      lastFailure: z
        .object({
          /** 失败时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 失败说明（中文，无主机路径/密钥）。 */
          message: z.string().max(500).nullable(),
        })
        .nullable()
        .optional(),
      /** 最近一次恢复/演练记录（若由 host 提供；旧服务端可能缺省）。 */
      lastRestore: z
        .object({
          /** 恢复时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 结果状态。 */
          status: OpsResultStatus,
          /** 恢复来源备份点标识（标签/UUID；不含主机路径）。 */
          backupId: z.string().max(120).nullable(),
          /** 恢复耗时（秒）；未知为 null。 */
          rtoSeconds: z.number().int().nonnegative().nullable(),
          /** 可读说明/失败原因。 */
          message: z.string().max(500).nullable(),
        })
        .nullable()
        .optional(),
      /**
       * 备份权威口径：`oss` 表示权威存储在 OSS；`local-archive-deviation` 表示开发环境
       * 使用隔离本地归档（口径偏差，页面必须显式标注）。旧服务端缺省为 `oss` 语义。
       */
      authority: z.enum(['oss', 'local-archive-deviation']).optional(),
      /** 备份历史（最新在前，≤30 条；旧服务端可能缺省）。 */
      history: z
        .array(
          z.object({
            /** 备份标识（标签/UUID）。 */
            backupId: z.string().max(120).nullable(),
            /** 完成时间（UTC）；未知为 null。 */
            at: Timestamp.nullable(),
            /** 结果状态。 */
            status: OpsResultStatus,
            /** OSS 远端目录 URI；未知为 null。 */
            remoteDir: z.string().max(300).nullable(),
            /** 数据库转储字节数；未知为 null。 */
            dbBytes: z.number().int().nonnegative().nullable(),
            /** 媒体归档文件数；未知为 null。 */
            mediaFiles: z.number().int().nonnegative().nullable(),
            /** 是否已完成远端逐文件校验。 */
            verified: z.boolean(),
          }),
        )
        .max(30)
        .optional(),
      /** OSS 备份保留策略。 */
      retention: z.object({
        /** 保留天数。 */
        days: z.number().int().nonnegative(),
        /** 保留份数（OSS 生命周期；旧服务端可能缺省）。 */
        keep: z.number().int().nonnegative().optional(),
      }),
      /** 恢复点目标（小时）；未知为 null。 */
      rpoHours: z.number().nonnegative().nullable(),
    })
    .nullable(),
  /** 静态发布版本与 CDN 状态（状态文件缺失/非法为 null）。 */
  releases: z
    .object({
      /** 当前版本目录名（版本标识，不是主机路径）；未知为 null。 */
      current: z.string().max(100).nullable(),
      /** 上一个可回滚版本目录名；无则为 null。 */
      previous: z.string().max(100).nullable(),
      /** 当前构建使用的 CDN 基址；未使用 CDN 为 null。 */
      cdnBase: z.string().max(300).nullable(),
      /** 清单更新时间（UTC）；未知为 null。 */
      updatedAt: Timestamp.nullable(),
      /** 版本保留策略。 */
      retention: z.object({
        /** 保留版本数。 */
        releases: z.number().int().nonnegative(),
        /** 保留天数。 */
        days: z.number().int().nonnegative(),
      }),
      /** 版本列表（最新在前，最多 50 条）。 */
      items: z
        .array(
          z.object({
            /** 版本标识（目录名）。 */
            version: z.string().max(100),
            /** 发布时间（UTC）；未知为 null。 */
            createdAt: Timestamp.nullable(),
            /** 入口 `index.html` 的 SHA-256；未知为 null。 */
            indexSha256: z
              .string()
              .regex(/^[0-9a-f]{64}$/u)
              .nullable(),
            /** 文件数；未知为 null。 */
            fileCount: z.number().int().nonnegative().nullable(),
            /** 总字节数；未知为 null。 */
            bytes: z.number().int().nonnegative().nullable(),
            /** 该版本构建使用的 CDN 基址；未使用为 null。 */
            cdnBase: z.string().max(300).nullable(),
            /** 是否为当前版本。 */
            current: z.boolean(),
          }),
        )
        .max(50),
    })
    .nullable(),
  /** CDN 证书状态（状态文件缺失/非法为 null）。 */
  certificate: z
    .object({
      /** 证书域名（如 `cdn.abcde.example.invalid`）。 */
      domain: z.string().max(253),
      /** 证书状态。 */
      status: OpsCertificateStatus,
      /** 到期时间（UTC）；未知为 null。 */
      notAfter: Timestamp.nullable(),
      /** 距离到期的剩余天数（已过期为负数）；未知为 null。 */
      daysLeft: z.number().int().nullable(),
      /** 上次检查时间（UTC）；未知为 null。 */
      lastCheckedAt: Timestamp.nullable(),
      /**
       * 主机检查说明（如「使用内部 CA」「未找到证书」；无内容为 null）。
       *
       * 旧服务端可能缺省；前端不得把缺省当作「证书正常」。
       */
      message: z.string().max(300).nullable().optional(),
      /** 证书签发模式（`acme` 公网签发 / `internal-ca` 内部 CA）；未知为 null。 */
      mode: z.enum(['acme', 'internal-ca']).nullable().optional(),
    })
    .nullable(),
  /** 主机与 CI 系统状态（状态文件缺失/非法为 null）。 */
  system: z
    .object({
      /** 磁盘使用率（0–100）。 */
      diskUsedPercent: z.number().min(0).max(100),
      /** 磁盘可用字节数。 */
      diskAvailableBytes: z.number().int().nonnegative(),
      /** systemd 定时器（最多 50 条）。 */
      timers: z
        .array(
          z.object({
            /** 单元名（如 `example-prod-backup.timer`）。 */
            unit: z.string().max(120),
            /** 下次运行时间（UTC）；无下次运行为 null。 */
            nextRun: Timestamp.nullable(),
            /** 是否处于 active 状态。 */
            active: z.boolean(),
          }),
        )
        .max(50),
      /** 最近一次部署结果（host deploy-history；旧服务端可能缺省）。 */
      deploy: z
        .object({
          /** 部署的提交 SHA；未知为 null。 */
          sha: z.string().max(64).nullable(),
          /** 发布 tag/版本标识；未知为 null。 */
          tag: z.string().max(100).nullable(),
          /** 部署结果。 */
          result: z.enum(['success', 'failed', 'unknown']),
          /** 部署时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 失败原因摘要（成功或无记录为 null；不含主机路径/命令全文）。 */
          failureReason: z.string().max(500).nullable(),
        })
        .nullable()
        .optional(),
      /** 部署历史（最新在前，≤20 条；旧服务端可能缺省）。 */
      deployHistory: z
        .array(
          z.object({
            /** 发布 tag/版本标识。 */
            tag: z.string().max(100).nullable(),
            /** 提交 SHA；未知为 null。 */
            sha: z.string().max(64).nullable(),
            /** 部署结果。 */
            result: z.enum(['success', 'failed', 'unknown']),
            /** 部署时间（UTC）；未知为 null。 */
            at: Timestamp.nullable(),
            /** 失败原因摘要（成功为 null）。 */
            failureReason: z.string().max(500).nullable(),
          }),
        )
        .max(20)
        .optional(),
      /**
       * 服务/容器健康（`ops doctor`/healthcheck 投影；旧服务端可能缺省）。
       *
       * 每项三态：ok/failed/unknown。`unknown` 不得被前端当作正常。
       */
      services: z
        .array(
          z.object({
            /** 服务名（postgres/api/worker/renderer/redis 等）。 */
            name: z.string().max(40),
            /** 健康状态。 */
            status: z.enum(['ok', 'failed', 'unknown']),
            /** 检查说明/失败原因（无内容为 null）。 */
            message: z.string().max(300).nullable(),
            /** 检查时间（UTC）；未知为 null。 */
            checkedAt: Timestamp.nullable(),
          }),
        )
        .max(20)
        .optional(),
      /** 维护态（`ops maintenance`；旧服务端可能缺省）。 */
      maintenance: z
        .object({
          /** 是否处于维护态（API/worker 暂停）。 */
          active: z.boolean(),
          /** 维护开始时间（UTC）；未知为 null。 */
          since: Timestamp.nullable(),
          /** 维护原因摘要（无内容为 null）。 */
          reason: z.string().max(300).nullable(),
        })
        .nullable()
        .optional(),
      /** 诊断（doctor）结果摘要（旧服务端可能缺省）。 */
      doctor: z
        .object({
          /** 结果状态。 */
          status: z.enum(['ok', 'warning', 'failed', 'unknown']),
          /** 检查时间（UTC）；未知为 null。 */
          checkedAt: Timestamp.nullable(),
          /** 失败/告警项数。 */
          failingChecks: z.number().int().nonnegative(),
          /** 可读说明。 */
          message: z.string().max(500).nullable(),
        })
        .nullable()
        .optional(),
      /** CDN 生效/缓存状态（`ops cdn verify`；旧服务端可能缺省）。 */
      cdn: z
        .object({
          /** 是否已启用 CDN。 */
          enabled: z.boolean(),
          /** 最近一次生效校验结果。 */
          status: z.enum(['ok', 'failed', 'unknown']),
          /** 校验时间（UTC）；未知为 null。 */
          checkedAt: Timestamp.nullable(),
          /** 可读说明/失败原因。 */
          message: z.string().max(500).nullable(),
        })
        .nullable()
        .optional(),
      /** 最近一次 CI 部署（无部署记录为 null）。 */
      ci: z
        .object({
          /** 部署的提交 SHA；未知为 null。 */
          lastSha: z.string().max(64).nullable(),
          /** 部署结果。 */
          lastResult: z.enum(['success', 'failed', 'unknown']),
          /** 部署时间（UTC）；未知为 null。 */
          at: Timestamp.nullable(),
          /** 部署镜像 tag；未知为 null。 */
          tag: z.string().max(100).nullable(),
        })
        .nullable(),
    })
    .nullable(),
  /** 一键操作队列状态（队列目录不可读时为 null）。 */
  actions: z
    .object({
      /** 排队中的请求数。 */
      pending: z.number().int().nonnegative(),
      /** 运行中/排队中的动作明细（最新在前，最多 20 条；旧服务端可能缺省）。 */
      running: z
        .array(
          z.object({
            /** 操作请求 id。 */
            requestId: Id,
            /** 动作类型。 */
            action: OpsActionKind,
            /** 生命周期状态（queued/running）。 */
            status: OpsActionStatus,
            /** 请求排队时间（UTC）。 */
            requestedAt: Timestamp,
            /** 开始执行时间（UTC）；未开始为 null。 */
            startedAt: Timestamp.nullable(),
            /** 请求者展示名（可空；不含账号标识）。 */
            requestedBy: z.string().max(120).nullable(),
          }),
        )
        .max(20)
        .optional(),
      /** 最近操作记录（最新在前，最多 10 条）。 */
      recent: z
        .array(
          z.object({
            /** 操作请求 id。 */
            requestId: Id,
            /** 动作类型。 */
            action: OpsActionKind,
            /** 生命周期状态。 */
            status: OpsActionStatus,
            /** 请求排队时间（UTC）。 */
            requestedAt: Timestamp,
            /** 结束时间（UTC）；未结束为 null。 */
            finishedAt: Timestamp.nullable(),
            /** 结果说明（中文，无主机路径/密钥）；无说明为 null。 */
            message: z.string().max(500).nullable(),
          }),
        )
        .max(10),
    })
    .nullable(),
  /** 可读告警（状态文件缺失/备份失败/证书临期等）；无告警为空数组。 */
  warnings: z.array(z.string().max(200)).max(20),
});
/** {@link AdminOpsStatus} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminOpsStatus = z.infer<typeof AdminOpsStatus>;

/**
 * 一键操作 `requestId` 路径参数。
 *
 * 端点引用：`GET /admin/ops/actions/{requestId}`。仅接受 UUID 形态，服务端据此定位
 * `results/<uuid>.json`，严格校验可杜绝路径穿越（不接受 `../`、绝对路径或其他名称）。
 */
export const AdminOpsActionParams = z.strictObject({
  /** 操作请求 id（UUID）。 */
  requestId: Id,
});
/** {@link AdminOpsActionParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminOpsActionParams = z.infer<typeof AdminOpsActionParams>;
/**
 * CSV 导入模板列定义（物品侧字段映射的机器可读契约）。
 *
 * 端点引用：`GET /admin/items/import/template`。
 */
export const ImportTemplateColumn = z.object({
  /** CSV 表头（与 `sampleCsv` 首行一致）。 */
  name: z.string(),
  /** 是否必填。 */
  required: z.boolean(),
  /** 中文说明与取值约束。 */
  description: z.string(),
  /** 示例值。 */
  example: z.string(),
});
/** {@link ImportTemplateColumn} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportTemplateColumn = z.infer<typeof ImportTemplateColumn>;

/** CSV 导入模板响应（物品侧映射/样例/限制；上传由导入上传端点负责）。 */
export const ImportTemplateResponse = z.object({
  /** 模板版本（字段集合变化时递增）。 */
  version: z.number().int().min(1),
  /** 编码（固定 UTF-8，允许 BOM）。 */
  encoding: z.literal('utf-8'),
  /** 单次最大数据行数（不含表头）。 */
  maxRows: z.number().int().min(1),
  /** 单次最大字节数。 */
  maxBytes: z.number().int().min(1),
  /** 列定义（顺序即建议表头顺序）。 */
  columns: z.array(ImportTemplateColumn),
  /** 可直接另存的样例 CSV 文本（含表头与一行示例）。 */
  sampleCsv: z.string(),
  /** 使用说明（中文，如放置位置/分类标签自动创建规则）。 */
  notes: z.array(z.string().max(200)).max(20),
});
/** {@link ImportTemplateResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportTemplateResponse = z.infer<typeof ImportTemplateResponse>;

/** 导入预览响应（P1 边界 CSV 导入：先 dry-run 差异报告，不写业务数据）。 */
export const ImportPreviewResponse = z.object({
  /** 预览数据行数（不含表头）。 */
  rowCount: z.number().int(),
  /** 字段级错误（逐行/字段）。 */
  errors: z.array(z.object({ row: z.number().int(), field: z.string(), message: z.string() })),
  /** 差异摘要（兼容字段；含 validRows/invalidRows/columns/mapping 等）。 */
  diff: z.record(z.string(), z.unknown()),
  /** 文件内容 SHA-256（apply 必须回传同一值）。 */
  contentHash: z.string(),
  /** 通过校验的行数。 */
  validRows: z.number().int(),
  /** 未通过校验的行数。 */
  invalidRows: z.number().int(),
  /** 解析到的表头列（去空白、保留顺序）。 */
  columns: z.array(z.string()),
  /** 列映射（源列 → 目标字段；未识别列为 null）。 */
  mapping: z.array(
    z.object({
      /** CSV 列名。 */
      source: z.string(),
      /** 映射到的物品字段（未识别为 null）。 */
      target: z.string().nullable(),
      /** 映射说明（如单位默认值、位置固定为待归位）。 */
      note: z.string().nullable(),
    }),
  ),
  /** 前 5 行原文样例（仅回显，不写库；便于确认分隔与引号）。 */
  sampleRows: z.array(z.record(z.string(), z.string())).max(5),
  /** 非阻断警告（如未知列被忽略、数量用默认值）。 */
  warnings: z.array(z.object({ row: z.number().int(), field: z.string(), message: z.string() })),
});
/** {@link ImportPreviewResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportPreviewResponse = z.infer<typeof ImportPreviewResponse>;

/** 导入预览请求（P1 边界）。 */
export const ImportPreviewRequest = z.strictObject({
  /** 已上传的 CSV 文件 id。 */
  fileId: z.string(),
});
/** {@link ImportPreviewRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportPreviewRequest = z.infer<typeof ImportPreviewRequest>;

/** 导入应用请求（P1 边界；幂等键必填）。 */
export const ImportApplyRequest = z.strictObject({
  /** 已上传的 CSV 文件 id。 */
  fileId: z.string(),
  /** 行内容哈希（用于幂等与重复导入检测）。 */
  contentHash: z.string(),
});
/** {@link ImportApplyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportApplyRequest = z.infer<typeof ImportApplyRequest>;

/** 导入应用响应（逐行结果 + 批次 id，供回滚与审计定位）。 */
export const ImportApplyResponse = BulkItemsResponse.extend({
  /** 导入批次 id（`item_import_batches.id`；回滚端点使用）。 */
  batchId: z.string(),
  /** 文件内容 SHA-256（与请求一致）。 */
  contentHash: z.string(),
});
/** {@link ImportApplyResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportApplyResponse = z.infer<typeof ImportApplyResponse>;

/** 导入批次路径参数。 */
export const ImportBatchParams = z.strictObject({
  /** 导入批次 id（uuid）。 */
  batchId: z.string().uuid(),
});
/** {@link ImportBatchParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportBatchParams = z.infer<typeof ImportBatchParams>;

/** 导入回滚响应（逐行结果；只回滚批次创建且导入后未被修改的物品）。 */
export const ImportRollbackResponse = z.object({
  /** 导入批次 id。 */
  batchId: z.string(),
  /** 原导入请求 id（幂等键/审计链路）。 */
  requestId: z.string(),
  /** 批次回滚后的状态。 */
  status: z.enum(['rolled_back', 'partially_rolled_back']),
  /** 批次创建物品总数。 */
  total: z.number().int(),
  /** 成功回滚（软删）数量。 */
  rolledBack: z.number().int(),
  /** 跳过数量（已被删除或被修改）。 */
  skipped: z.number().int(),
  /** 逐行结果。 */
  items: z.array(
    z.object({
      /** 物品 id。 */
      itemId: z.string(),
      /** 是否回滚成功。 */
      ok: z.boolean(),
      /** 跳过/失败原因码（成功为 null）。 */
      code: z.string().nullable(),
      /** 说明（成功为 null）。 */
      message: z.string().nullable(),
    }),
  ),
});
/** {@link ImportRollbackResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ImportRollbackResponse = z.infer<typeof ImportRollbackResponse>;

// ---------------------------------------------------------------------------
// 账号/成员治理（owner-only，additive）
// ---------------------------------------------------------------------------

/** 管理端改显示名请求（账号级 `users.display_name`；不影响登录名）。 */
export const AdminDisplayNamePatch = z.strictObject({
  /** 新显示名（1–40 字符）。 */
  displayName: z.string().trim().min(1).max(40),
});
/** {@link AdminDisplayNamePatch} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminDisplayNamePatch = z.infer<typeof AdminDisplayNamePatch>;

/**
 * 管理端停用/启用账号请求（`POST /admin/users/:id/suspend|resume`）。
 *
 * 停用语义：状态置 `suspended`、吊销该账号全部会话、后续登录被拒绝（明确错误码，不返回
 * 假成功）；恢复语义：状态置 `active`，不恢复旧会话（需重新登录）。
 */
export const AdminUserStatusRequest = z.strictObject({
  /** 操作原因（可选，≤200；写入审计与状态元数据，不通知成员的具体文案由此派生）。 */
  reason: z.string().trim().max(200).optional(),
});
/** {@link AdminUserStatusRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserStatusRequest = z.infer<typeof AdminUserStatusRequest>;

/** 管理端账号状态变更响应（返回最新用户目录条目）。 */
export const AdminUserStatusResponse = z.object({
  /** 最新用户条目。 */
  user: AdminUser,
  /** 本次操作吊销的会话数（停用/恢复路径均可为 0）。 */
  revokedSessions: z.number().int().nonnegative(),
});
/** {@link AdminUserStatusResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserStatusResponse = z.infer<typeof AdminUserStatusResponse>;

/** 成员登录方式摘要（Passkey；不含公钥/凭据 id 全文）。 */
export const AdminMemberPasskeySummary = z.object({
  /** Passkey 记录 id（定向吊销目标）。 */
  id: z.string(),
  /** 设备/凭据可读名。 */
  deviceName: z.string(),
  /** 注册时间（UTC）。 */
  createdAt: Timestamp,
  /** 最近使用时间（UTC）；从未为 null。 */
  lastUsedAt: Timestamp.nullable(),
  /** 传输方式（usb/nfc/ble/internal/hybrid）。 */
  transports: z.array(z.string()),
});
/** {@link AdminMemberPasskeySummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminMemberPasskeySummary = z.infer<typeof AdminMemberPasskeySummary>;

/** 成员会话摘要（owner 可见；不含会话 token/哈希）。 */
export const AdminMemberSessionSummary = z.object({
  /** 会话 id（定向吊销目标）。 */
  id: z.string(),
  /** 友好设备名（服务端回退链：用户标签 → UA 摘要 → 无法识别文案）。 */
  deviceName: z.string(),
  /** 设备类型。 */
  deviceKind: z.enum(['phone', 'tablet', 'desktop', 'unknown']),
  /** 登录方式；旧会话为 null。 */
  authMethod: z.string().nullable(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 最近活跃时间（UTC）。 */
  lastSeenAt: Timestamp,
  /** 过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link AdminMemberSessionSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminMemberSessionSummary = z.infer<typeof AdminMemberSessionSummary>;

/**
 * 成员安全总览响应（`GET /admin/users/:id/security`；owner-only）。
 *
 * 只返回「有没有可用凭据/活跃会话」的治理事实，不返回恢复码明文、Passkey 公钥或会话 token。
 */
export const AdminMemberSecurityResponse = z.object({
  /** 用户目录条目（角色/状态/最近登录）。 */
  user: AdminUser,
  /** 状态元数据（停用/启用原因与时间；旧数据为 null）。 */
  statusMeta: z.object({
    /** 最近一次状态变更时间（UTC）；未知为 null。 */
    changedAt: Timestamp.nullable(),
    /** 变更操作者展示名（可空）。 */
    changedByName: z.string().nullable(),
    /** 变更原因（可空）。 */
    reason: z.string().nullable(),
  }),
  /** 活跃会话（按最近活跃倒序）。 */
  sessions: z.array(AdminMemberSessionSummary),
  /** 可用 Passkey（按注册时间倒序）。 */
  passkeys: z.array(AdminMemberPasskeySummary),
  /** 恢复码治理状态（只给数量与格式；明文只在成员本人轮换时展示一次）。 */
  recovery: z.object({
    /** 未使用且未过期的恢复码数量。 */
    availableCount: z.number().int().nonnegative(),
    /** 可用恢复码格式分布。 */
    format: z.enum(['none', 'legacy', 'modern', 'mixed']),
    /** 可用码中最早到期时间（UTC）；无到期或无可用码为 null。 */
    expiresAt: Timestamp.nullable(),
  }),
  /** 是否已设置密码（无密码账号只能靠 Passkey/恢复码）。 */
  passwordSet: z.boolean(),
});
/** {@link AdminMemberSecurityResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminMemberSecurityResponse = z.infer<typeof AdminMemberSecurityResponse>;

/** 管理端成员会话路径参数（用户 id + 会话 id）。 */
export const AdminUserSessionParams = z.strictObject({
  /** 用户 id。 */
  id: Id,
  /** 会话 id。 */
  sessionId: Id,
});
/** {@link AdminUserSessionParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserSessionParams = z.infer<typeof AdminUserSessionParams>;

/** 管理端成员 Passkey 路径参数（用户 id + Passkey id）。 */
export const AdminUserPasskeyParams = z.strictObject({
  /** 用户 id。 */
  id: Id,
  /** Passkey 记录 id。 */
  passkeyId: Id,
});
/** {@link AdminUserPasskeyParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminUserPasskeyParams = z.infer<typeof AdminUserPasskeyParams>;

/** 定向吊销响应（会话/Passkey/恢复码共用；幂等）。 */
export const AdminRevokeResponse = z.object({
  /** 吊销数量（已不存在/已吊销为 0）。 */
  revoked: z.number().int().nonnegative(),
});
/** {@link AdminRevokeResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminRevokeResponse = z.infer<typeof AdminRevokeResponse>;

// ---------------------------------------------------------------------------
// 管理台 CSV 导入上传（替代「运维预置 fileId」）
// ---------------------------------------------------------------------------

/** 导入文件 MIME（服务端唯一接受类型）。 */
export const IMPORT_CSV_MIME = 'text/csv';

/** 导入 CSV 单文件上限（字节；100 MiB）。 */
export const IMPORT_CSV_MAX_BYTES = 100 * 1024 * 1024;

/** 导入文件行数上限（与预览/应用解析上限一致）。 */
export const IMPORT_CSV_MAX_ROWS = 5000;

/**
 * 创建导入上传会话请求（`POST /admin/items/import/uploads`）。
 *
 * 二段式上传：先声明大小/可选哈希，再 `PUT …/content` 写入字节流；服务端以实际字节数
 * 与内容 SHA-256 裁决（声明值只用于提前拒绝，不构成信任）。
 */
export const AdminImportUploadRequest = z.strictObject({
  /** 原始文件名（1–255；只展示，不参与存储路径）。 */
  filename: z.string().trim().min(1).max(255),
  /** 声明字节数（1–100 MiB）。 */
  sizeBytes: z.number().int().min(1).max(IMPORT_CSV_MAX_BYTES),
  /** 声明内容 SHA-256（64 位小写十六进制；可选，服务端写入后仍以实际值裁决）。 */
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
});
/** {@link AdminImportUploadRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminImportUploadRequest = z.infer<typeof AdminImportUploadRequest>;

/** 创建导入上传会话响应（201）。 */
export const AdminImportUploadResponse = z.object({
  /** 上传会话 id（后续 content/status/abort 路径参数）。 */
  uploadId: Id,
  /** 服务端允许的最大字节数（当前 = {@link IMPORT_CSV_MAX_BYTES}）。 */
  maxBytes: z.number().int().positive(),
  /** 接受的 MIME（固定 `text/csv`）。 */
  mime: z.literal(IMPORT_CSV_MIME),
  /** 内容写入端点（同源相对地址）。 */
  contentUrl: z.string(),
  /** 会话过期时间（UTC）。 */
  expiresAt: Timestamp,
});
/** {@link AdminImportUploadResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminImportUploadResponse = z.infer<typeof AdminImportUploadResponse>;

/** 导入上传状态（`GET /admin/items/import/uploads/:uploadId`）。 */
export const AdminImportUploadStatusResponse = z.object({
  /** 上传会话 id。 */
  uploadId: Id,
  /** 会话状态。 */
  status: z.enum(['open', 'completed', 'consumed', 'aborted', 'expired']),
  /** 原始文件名。 */
  filename: z.string(),
  /** 声明字节数。 */
  declaredSizeBytes: z.number().int().positive(),
  /** 已接收字节数（open 态有意义）。 */
  receivedBytes: z.number().int().nonnegative(),
  /** 实际内容 SHA-256（完成前为 null）。 */
  contentHash: z.string().nullable(),
  /** 已登记文件 id（完成前为 null；预览/应用使用）。 */
  fileId: z.string().nullable(),
  /** 会话过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 完成时间（UTC；未完成/已取消为 null）。 */
  completedAt: Timestamp.nullable(),
});
/** {@link AdminImportUploadStatusResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminImportUploadStatusResponse = z.infer<typeof AdminImportUploadStatusResponse>;

/** 完成上传响应（`PUT …/content` 成功）。 */
export const AdminImportUploadCompleteResponse = z.object({
  /** 上传会话 id。 */
  uploadId: Id,
  /** 已登记文件 id（预览/应用入参）。 */
  fileId: z.string(),
  /** 实际内容 SHA-256（64 位小写十六进制；应用入参）。 */
  contentHash: z.string().regex(/^[0-9a-f]{64}$/u),
  /** 实际字节数。 */
  sizeBytes: z.number().int().positive(),
  /** 原始文件名。 */
  filename: z.string(),
});
/** {@link AdminImportUploadCompleteResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminImportUploadCompleteResponse = z.infer<typeof AdminImportUploadCompleteResponse>;

/** 导入上传路径参数。 */
export const AdminImportUploadParams = z.strictObject({
  /** 上传会话 id。 */
  uploadId: Id,
});
/** {@link AdminImportUploadParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminImportUploadParams = z.infer<typeof AdminImportUploadParams>;

/** 管理台任务路径参数（重试/取消）。 */
export const AdminJobParams = z.strictObject({
  /** 任务 id。 */
  id: Id,
});
/** {@link AdminJobParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type AdminJobParams = z.infer<typeof AdminJobParams>;
