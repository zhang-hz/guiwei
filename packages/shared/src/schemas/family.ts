/**
 * 家庭、成员、邀请、偏好与家庭设置 DTO（data-and-api §7.2，设置 schema 见 §5.1）。
 *
 * 职责：家庭信息与设置、成员角色、邀请、所有权转移、家庭导出、成员偏好；
 * 家庭设置是容量/AI/目录/通知/外观/模型的家庭级开关唯一来源。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §5.1（families.settings）、§7.2（家庭端点）、
 * §6.6（权限标签）；ADR-139（角色）、ADR-145（成员级收藏）、ADR-149（目录开关）。
 *
 * 约束：家庭设置按深合并语义 PATCH（未提供键不变）；`timezone` 是 `settings.timezone` 的写入快捷方式，
 * 禁止双写；成员头像/颜色由展示名派生，不单独存列；邀请 token 明文只返回一次。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ApiRole, ExportFormat, FamilyStatus, InviteRole } from '../enums.js';
import { Timestamp } from './common.js';

/** 容量默认档位：格位/容器类型共用的容量配置键。 */
const CapacityProfile = z.enum([
  'shelf',
  'drawer',
  'hanging',
  'box',
  'basket',
  'divider',
  'stack',
]);

/** 家庭容量设置（无默认值的基础形状；完整设置用 prefault 补默认）。 */
const FamilyCapacitySettings = z.object({
  /** 新建柜位/容器的默认容量档位。 */
  defaultProfile: CapacityProfile,
  /** 档位 → 默认件位（展示用，不构成写入限制）。 */
  points: z.record(z.string(), z.number().min(0)),
});

/** 家庭 AI 设置：家庭级开关（部署级关闭优先；成员可用性在 family_members.ai_enabled）。 */
const FamilyAiSettings = z.object({
  /** 家庭级 AI 开关。 */
  enabled: z.boolean(),
});

/** 家庭商品目录设置：家庭级开关（部署级 kill switch 优先）。 */
const FamilyCatalogSettings = z.object({
  /** 第三方目录可用性。 */
  enabled: z.boolean(),
});

/** 家庭库存设置：低库存比例、临期窗口与过期策略。 */
const FamilyInventorySettings = z.object({
  /** 低库存派生比例（0–1）。 */
  lowRatio: z.number().min(0).max(1),
  /** 临期提醒窗口（自然日，0–180；0 表示不启用临期提醒，默认 30）。 */
  expiringWarnDays: z.number().int().min(0).max(180),
  /** 过期批次提示策略；`block` 是提示策略，不是容量裁决。 */
  expiredLotPolicy: z.enum(['warn', 'block']),
  /** 新建物品是否默认启用批次记录。 */
  lotsEnabledByDefault: z.boolean(),
});

/** 家庭通知设置（家庭级规则；成员级展示偏好见 `PreferencesResponse`）。 */
const FamilyNotificationSettings = z.object({
  /** 是否产生低库存提醒。 */
  lowStock: z.boolean(),
  /** 是否产生临期提醒。 */
  expiring: z.boolean(),
  /** 是否产生待归位提醒。 */
  inbox: z.boolean(),
  /** 是否产生借出到期提醒（P1 预留，首版不产生）。 */
  borrowDue: z.boolean(),
  /** dismissed 后的免打扰天数（0–30）。 */
  dismissQuietDays: z.number().int().min(0).max(30),
  /** 免打扰时段；null 表示不限制。 */
  quietHours: z.object({ start: z.string(), end: z.string() }).nullable(),
});

/** 家庭外观设置：情绪主题、玻璃档位与减少动态。 */
const FamilyAppearanceSettings = z.object({
  /** 主题情绪：暖瓷 / 工作室 / 暮色。 */
  mood: z.enum(['porcelain', 'studio', 'dusk']),
  /** 玻璃材质档位（显式、用户可见，不做静默降级）。 */
  glass: z.enum(['full', 'reduced', 'opaque']),
  /** 是否减少动态效果。 */
  reduceMotion: z.boolean(),
});

/** 家庭模型设置：管理员是否可创建私有模型。 */
const FamilyModelSettings = z.object({
  /** 家庭管理员是否可创建私有模型。 */
  allowFamilyGeneration: z.boolean(),
});

/**
 * 家庭设置（`families.settings`，JSONB，Zod 校验唯一来源）。
 *
 * 端点引用：`GET /family`、`PATCH /family`（深合并）、`POST /family`。
 * 约束：`timezone` 为 IANA 名称且是家庭时区唯一权威；其余键缺省时按 schema 默认值补齐。
 */
export const FamilySettings = z.object({
  /** 家庭时区（IANA 名称，默认 `Asia/Shanghai`）；提醒与日期派生以它为准。 */
  timezone: z.string().prefault('Asia/Shanghai'),
  /** 容量默认档位与默认件位。 */
  capacity: FamilyCapacitySettings.prefault({ defaultProfile: 'shelf', points: {} }),
  /** 家庭级 AI 开关。 */
  ai: FamilyAiSettings.prefault({ enabled: true }),
  /** 家庭级商品目录开关。 */
  catalog: FamilyCatalogSettings.prefault({ enabled: true }),
  /** 库存派生设置。 */
  inventory: FamilyInventorySettings.prefault({
    lowRatio: 0.25,
    expiringWarnDays: 30,
    expiredLotPolicy: 'warn',
    lotsEnabledByDefault: false,
  }),
  /** 通知规则设置。 */
  notifications: FamilyNotificationSettings.prefault({
    lowStock: true,
    expiring: true,
    inbox: true,
    borrowDue: true,
    dismissQuietDays: 7,
    quietHours: null,
  }),
  /** 外观设置。 */
  appearance: FamilyAppearanceSettings.prefault({
    mood: 'porcelain',
    glass: 'full',
    reduceMotion: false,
  }),
  /** 模型生成设置。 */
  model: FamilyModelSettings.prefault({ allowFamilyGeneration: true }),
});
/** {@link FamilySettings} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilySettings = z.infer<typeof FamilySettings>;

/**
 * 家庭设置的部分更新形状（PATCH 深合并输入）。
 *
 * @remarks 等价的深部分语义：仅顶层键可选，未提供的子键保持不变，不套用默认值；
 * 因此 PATCH 不会把缺省键意外重置为默认值。
 */
export const FamilySettingsPartial = z.strictObject({
  /** 家庭时区（写入快捷方式，服务端归一化写入 settings.timezone）。 */
  timezone: z.string().optional(),
  /** 容量设置（深合并）。 */
  capacity: FamilyCapacitySettings.partial().optional(),
  /** AI 设置（深合并）。 */
  ai: FamilyAiSettings.partial().optional(),
  /** 商品目录设置（深合并）。 */
  catalog: FamilyCatalogSettings.partial().optional(),
  /** 库存设置（深合并）。 */
  inventory: FamilyInventorySettings.partial().optional(),
  /** 通知设置（深合并）。 */
  notifications: FamilyNotificationSettings.partial().optional(),
  /** 外观设置（深合并）。 */
  appearance: FamilyAppearanceSettings.partial().optional(),
  /** 模型设置（深合并）。 */
  model: FamilyModelSettings.partial().optional(),
});
/** {@link FamilySettingsPartial} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilySettingsPartial = z.infer<typeof FamilySettingsPartial>;

/** 创建家庭请求（注册后首个成员创建家庭并成为 owner）。 */
export const CreateFamilyRequest = z.strictObject({
  /** 家庭名称（1–40 字符）。 */
  name: z.string().trim().min(1).max(40),
  /** 可选：家庭时区（IANA 名称；缺省 Asia/Shanghai）。 */
  timezone: z.string().optional(),
});
/** {@link CreateFamilyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateFamilyRequest = z.infer<typeof CreateFamilyRequest>;

/**
 * 家庭 DTO（`GET /family` 内的 `family` 节点；`timezone` 是 `settings.timezone` 的读取快捷方式）。
 *
 * 端点引用：`POST /family`、`GET /family`、`PATCH /family` 的 `FamilyResponse.family`。
 */
export const Family = z.object({
  /** 家庭 id。 */
  id: z.string(),
  /** 家庭名称。 */
  name: z.string(),
  /** 家庭时区（settings.timezone 的快捷读取，不双写）。 */
  timezone: z.string(),
  /** 乐观锁版本（PATCH /family 的 If-Match 依据）。 */
  version: z.number().int(),
  /** 家庭状态。 */
  status: FamilyStatus,
  /** 注销冷静期计划删除时间；非 pending_deletion 时为 null。 */
  deletionScheduledAt: Timestamp.nullable(),
  /** 家庭设置（完整结构，含默认值）。 */
  settings: FamilySettings,
  /** 成员数量。 */
  memberCount: z.number().int(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
});
/** {@link Family} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Family = z.infer<typeof Family>;

/** 家庭详情响应（`timezone` 为 `settings.timezone` 的读取快捷方式，不双写）。 */
export const FamilyResponse = z.object({
  /** 家庭信息。 */
  family: Family,
});
/** {@link FamilyResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type FamilyResponse = z.infer<typeof FamilyResponse>;

/** PATCH 家庭请求（`If-Match` 必填；settings 深合并，未提供键不变）。 */
export const PatchFamilyRequest = z.strictObject({
  /** 家庭名称（可选）。 */
  name: z.string().trim().min(1).max(40).optional(),
  /** 家庭时区写入快捷方式（与 settings.timezone 禁止同时双写语义）。 */
  timezone: z.string().optional(),
  /** 家庭设置部分更新（深合并）。 */
  settings: FamilySettingsPartial.optional(),
});
/** {@link PatchFamilyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchFamilyRequest = z.infer<typeof PatchFamilyRequest>;

/** 家庭成员。 */
export const Member = z.object({
  /** 成员 id。 */
  id: z.string(),
  /** 用户 id。 */
  userId: z.string(),
  /** 展示名。 */
  displayName: z.string(),
  /** 家庭内称呼（可空）。 */
  nickname: z.string().nullable(),
  /** 角色（不含历史兼容值 child）。 */
  role: ApiRole,
  /** 是否获得管理员授予的 AI 可用性。 */
  aiEnabled: z.boolean(),
  /** 是否为当前请求成员。 */
  isSelf: z.boolean(),
  /** 加入时间（UTC）。 */
  joinedAt: Timestamp,
  /** 头像首字符（由展示名派生）。 */
  initial: z.string(),
  /** 稳定派生色（由展示名派生）。 */
  color: z.string(),
});
/** {@link Member} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Member = z.infer<typeof Member>;

/** 成员列表响应。 */
export const MemberListResponse = z.object({
  /** 成员条目。 */
  items: z.array(Member),
});
/** {@link MemberListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MemberListResponse = z.infer<typeof MemberListResponse>;

/** 单个成员响应。 */
export const MemberResponse = z.object({
  /** 成员。 */
  member: Member,
});
/** {@link MemberResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MemberResponse = z.infer<typeof MemberResponse>;

/** PATCH 成员请求（管理权限；owner 不可授予，最后一个 owner 不可降级）。 */
export const PatchMemberRequest = z.strictObject({
  /** 新角色（admin/editor/viewer；owner 通过 transfer-owner 转移）。 */
  role: z.enum(['admin', 'editor', 'viewer']).optional(),
  /** AI 可用性授予。 */
  aiEnabled: z.boolean().optional(),
  /** 家庭内称呼（≤40 字符，可清空）。 */
  nickname: z.string().trim().max(40).nullable().optional(),
});
/** {@link PatchMemberRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchMemberRequest = z.infer<typeof PatchMemberRequest>;

/** 成员 id 路径参数。 */
export const MemberIdParams = z.strictObject({
  /** 成员 id。 */
  id: z.string(),
});
/** {@link MemberIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MemberIdParams = z.infer<typeof MemberIdParams>;

/** 创建邀请请求（角色仅 editor/viewer）。 */
export const CreateInvitationRequest = z.strictObject({
  /** 授予角色。 */
  role: InviteRole,
  /** 有效天数（1–30，默认 7）。 */
  ttlDays: z.number().int().min(1).max(30).default(7),
  /** 最大使用次数（1–20，默认 1）。 */
  maxUses: z.number().int().min(1).max(20).default(1),
});
/** {@link CreateInvitationRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;

/** 邀请列表筛选：`pending` 只看待处理，`all` 含保留期内的终态历史。 */
export const InvitationListStatus = z.enum(['pending', 'all']);
/** {@link InvitationListStatus} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitationListStatus = z.infer<typeof InvitationListStatus>;

/**
 * 邀请列表查询参数。
 *
 * 默认只返回待处理邀请（未撤销、未用尽、未过期）；「全部记录」显式传 `status=all` 才返回
 * 终态历史。终态记录在过期时刻起保留 30 天后由服务端清理，历史不会永久出现在列表里。
 */
export const InvitationListQuery = z.strictObject({
  /** 筛选：`pending`（默认）只含待处理；`all` 含终态历史。 */
  status: InvitationListStatus.default('pending'),
  /** 最多返回条数（1–100，默认 50）。 */
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
/** {@link InvitationListQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitationListQuery = z.infer<typeof InvitationListQuery>;

/** 邀请条目（不返回 token 明文）。 */
export const Invitation = z.object({
  /** 邀请 id。 */
  id: z.string(),
  /** 授予角色。 */
  role: InviteRole,
  /** token 前 6 位（便于识别）。 */
  tokenPrefix: z.string(),
  /** 过期时间（UTC）。 */
  expiresAt: Timestamp,
  /** 最大使用次数。 */
  maxUses: z.number().int(),
  /** 已使用次数。 */
  usedCount: z.number().int(),
  /** 撤销时间；未撤销为 null。 */
  revokedAt: Timestamp.nullable(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
});
/** {@link Invitation} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Invitation = z.infer<typeof Invitation>;

/** 创建邀请响应；`token` 明文仅本次返回。 */
export const InvitationCreatedResponse = z.object({
  /** 邀请条目。 */
  invitation: Invitation,
  /** 邀请 token 明文（仅本次返回，客户端负责构造邀请链接）。 */
  token: z.string(),
});
/** {@link InvitationCreatedResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitationCreatedResponse = z.infer<typeof InvitationCreatedResponse>;

/** 邀请列表响应（管理权限）。 */
export const InvitationListResponse = z.object({
  /** 当前筛选结果（按创建时间倒序，最多 `limit` 条）。 */
  items: z.array(Invitation),
  /** 家庭全部邀请记录数（含终态；供「待处理 N · 历史 M」摘要，不受筛选与 limit 影响）。 */
  total: z.number().int().nonnegative(),
  /** 家庭内待处理邀请数（不受筛选与 limit 影响）。 */
  pendingCount: z.number().int().nonnegative(),
  /** 当前筛选是否还有被 limit 截断的记录。 */
  hasMore: z.boolean(),
});
/** {@link InvitationListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitationListResponse = z.infer<typeof InvitationListResponse>;

/** 邀请 id 路径参数。 */
export const InvitationIdParams = z.strictObject({
  /** 邀请 id。 */
  id: z.string(),
});
/** {@link InvitationIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type InvitationIdParams = z.infer<typeof InvitationIdParams>;

/**
 * 所有权转移请求（**新端点**：`POST /family/ownership-transfer`，幂等键必填）。
 *
 * 语义：仅当前 owner 可调用；目标必须是本家庭其它有效成员。成功后目标成员升为 owner，
 * 原 owner 降为 admin，写审计与家庭通知。
 */
export const OwnershipTransferRequest = z.strictObject({
  /** 目标成员 id（必须是本家庭其它有效成员，不能是自己）。 */
  targetMemberId: z.string(),
});
/** {@link OwnershipTransferRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type OwnershipTransferRequest = z.infer<typeof OwnershipTransferRequest>;

/**
 * 兼容别名：家庭所有权转移的旧请求体（新代码使用 {@link OwnershipTransferRequest}）。
 *
 * @deprecated `POST /family/ownership-transfer` 的旧请求体；仅保留兼容，不新增使用。
 */
export const TransferOwnerRequest = z.strictObject({
  /** 新 owner 的成员 id。 */
  memberId: z.string(),
});
/** {@link TransferOwnerRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TransferOwnerRequest = z.infer<typeof TransferOwnerRequest>;

/** 家庭注销请求响应（30 天冷静期；P1 边界，首版不渲染入口）。 */
export const DeletionRequestResponse = z.object({
  /** 计划删除时间（UTC）。 */
  scheduledAt: Timestamp,
});
/** {@link DeletionRequestResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type DeletionRequestResponse = z.infer<typeof DeletionRequestResponse>;

/** 家庭导出请求（异步任务，进度经 `GET /jobs/:id/events`）。 */
export const ExportFamilyRequest = z.strictObject({
  /** 导出格式（默认 json_zip）。 */
  format: ExportFormat.default('json_zip'),
  /** 是否包含照片文件（默认 true）。 */
  includePhotos: z.boolean().default(true),
});
/** {@link ExportFamilyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ExportFamilyRequest = z.infer<typeof ExportFamilyRequest>;

/** 导出任务状态响应；`taskJobId` 用于进度/SSE，`exportJobId` 用于状态与下载。 */
export const ExportJobResponse = z.object({
  /** `jobs.id`：进度与 SSE 用它。 */
  taskJobId: z.string(),
  /** `export_jobs.id`：下载与状态查询用它。 */
  exportJobId: z.string(),
  /** 导出格式。 */
  format: ExportFormat,
  /** 导出任务状态。 */
  status: z.enum(['queued', 'processing', 'ready', 'failed', 'expired']),
  /** 进度百分比 0–100。 */
  progress: z.number().int().min(0).max(100),
  /** 展示阶段（可空）。 */
  stage: z.string().nullable(),
  /** 下载地址（同源鉴权，短期有效）；未就绪时为 null。 */
  downloadUrl: z.string().nullable(),
  /** 下载链接过期时间（UTC，可空）。 */
  expiresAt: Timestamp.nullable(),
  /** 导出行数（可空）。 */
  rowCount: z.number().int().nullable(),
  /** 失败信息（可空）。 */
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
/** {@link ExportJobResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ExportJobResponse = z.infer<typeof ExportJobResponse>;

/** 导出任务 id 路径参数（路由段名为 `exportJobId`）。 */
export const ExportJobIdParams = z.strictObject({
  /** `export_jobs.id`。 */
  exportJobId: z.string(),
});
/** {@link ExportJobIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ExportJobIdParams = z.infer<typeof ExportJobIdParams>;

/** 成员偏好响应（按成员隔离；最近搜索跨设备同步）。 */
export const PreferencesResponse = z.object({
  /** 偏好集合。 */
  preferences: z.object({
    /** 最近搜索（按成员，最多 20 条字符串）。 */
    recentSearches: z.array(z.string()).max(20),
    /** 成员级通知显示偏好；家庭提醒规则在 `families.settings.notifications`。 */
    notificationPrefs: z.object({
      /** 不在个人提醒中心展示的通知类型。 */
      mutedKinds: z
        .array(z.enum(['low_stock', 'expiring', 'expired', 'inbox', 'system']))
        .default([]),
    }),
  }),
});
/** {@link PreferencesResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PreferencesResponse = z.infer<typeof PreferencesResponse>;

/** PATCH 成员偏好请求（部分更新）。 */
export const PatchPreferencesRequest = PreferencesResponse.shape.preferences.partial();
/** {@link PatchPreferencesRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchPreferencesRequest = z.infer<typeof PatchPreferencesRequest>;
