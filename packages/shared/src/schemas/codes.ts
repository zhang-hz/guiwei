/**
 * 标签码与扫码找物 DTO（共享契约唯一源）。
 *
 * 职责：定义 18 个标签域端点中的码生命周期（发码/解析/转移/退役）、标签实体列表、
 * 实体与码双口径汇总、码详情与扫码结果 DTO；服务端路由、OpenAPI 生成与前端类型共用。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（展示状态）、§7.19（标签与码端点/DTO）。
 *
 * 边界：不包含渲染/模板/记录 DTO（见 `labels.ts`）；不表达码串算法（见 `pure/label-code.ts`）
 * 与二维码载荷（见 `pure/label-payload.ts`）；不查库、不判定归属。
 *
 * 关键不变量：
 * - `GET /codes` 是实体口径（`code` 可为 null），`GET /codes/:id` 是码口径；
 * - 实体展示状态互斥且优先级 `retired > stuck > exported > unprinted > noCode`；
 *   `contentUpdated` 是叠加字段，只对 active 码实体成立；
 * - 跨家庭一律 404 `CODE_NOT_FOUND`/`NOT_FOUND`，不泄露存在性。
 */
import { z } from 'zod';

import '../zod-config.js';

import {
  CodeBindingCloseReason,
  CodeRetiredReason,
  CodeState,
  EntityLabelState,
  LabelEntityType,
  PrintStateFilter,
} from '../enums.js';
import { Id, Page, Timestamp } from './common.js';
import { LabelPrintView, LabelTemplateSpec } from './labels.js';

/** 开放绑定的码实体类型（与模板种类同值域）。 */
const EntityType = LabelEntityType;

/** 码摘要（实体行/记录行内嵌）：码串 + 状态 + 退役信息。 */
export const LabelCodeSummary = z.object({
  /** 码 id。 */
  id: Id,
  /** 17 字符码串。 */
  code: z.string(),
  /** 码状态。 */
  state: CodeState,
  /** 退役时间（active 为 null）。 */
  retiredAt: Timestamp.nullable(),
  /** 退役原因（active 为 null）。 */
  retiredReason: CodeRetiredReason.nullable(),
});
/** {@link LabelCodeSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelCodeSummary = z.infer<typeof LabelCodeSummary>;

/** 打印摘要：导出次数 + 最近导出/贴好时间（服务端计算）。 */
export const LabelPrintSummary = z.object({
  /** 导出/分享次数（不含 stuck）。 */
  exportCount: z.number().int().nonnegative(),
  /** 最近一次导出/分享时间。 */
  lastExportedAt: Timestamp.nullable(),
  /** 最近一次“已贴好”确认时间。 */
  stuckAt: Timestamp.nullable(),
});
/** {@link LabelPrintSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelPrintSummary = z.infer<typeof LabelPrintSummary>;

/** 实体口径行：标签中心列表与批量页共用的标签实体视图。 */
export const LabelEntityView = z.object({
  /** 实体类型。 */
  entityType: EntityType,
  /** 实体 id。 */
  entityId: Id,
  /** 实体名称。 */
  entityName: z.string(),
  /** 位置短路径（房间 · 柜体 · 可读位置；物品在盒内取盒名；无有效放置为 null，不含 raw cellKey）。 */
  locationShort: z.string().nullable(),
  /** 当前码（无码为 null；有 retired 历史时返回最近 retired 码）。 */
  code: LabelCodeSummary.nullable(),
  /** 实体展示状态（互斥，优先级见 `docs/architecture/implementation/data-and-api.md` §4.9）。 */
  printState: EntityLabelState,
  /** 叠加标记：最近导出/分享后名称或位置有更新（仅 active 码实体）。 */
  contentUpdated: z.boolean(),
  /** 打印摘要。 */
  printSummary: LabelPrintSummary,
  /** 实体创建时间（分页 tiebreak 的 created_at）。 */
  entityCreatedAt: Timestamp,
  /** 实体是否在回收站（软删）：列表/批量页据此标记行并在重打前要求恢复。 */
  entityDeleted: z.boolean(),
});
/** {@link LabelEntityView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelEntityView = z.infer<typeof LabelEntityView>;

/** 实体列表分页响应（`GET /codes`；不带 total，用 summary）。 */
export const LabelEntityListResponse = Page(LabelEntityView);
/** {@link LabelEntityListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelEntityListResponse = z.infer<typeof LabelEntityListResponse>;

/** 码视图（`POST /codes` 201、`POST /codes/:id/retire` 200）。 */
export const CodeView = z.object({
  /** 码 id。 */
  id: Id,
  /** 17 字符码串。 */
  code: z.string(),
  /** 码状态。 */
  state: CodeState,
  /** 当前（或最近）绑定的实体类型。 */
  entityType: EntityType,
  /** 实体 id。 */
  entityId: Id,
  /** 实体名称。 */
  entityName: z.string(),
  /** 位置短路径（可空）。 */
  locationShort: z.string().nullable(),
  /** 打印摘要 + 当前展示状态（码口径下不含 noCode）。 */
  printSummary: LabelPrintSummary.extend({
    /** 码口径展示状态：无码不适用。 */
    state: z.enum(['unprinted', 'exported', 'stuck', 'retired']),
    /** 叠加标记。 */
    contentUpdated: z.boolean(),
  }),
  /** 创建时间。 */
  createdAt: Timestamp,
  /** 更新时间。 */
  updatedAt: Timestamp,
  /** 退役时间（active 为 null）。 */
  retiredAt: Timestamp.nullable(),
  /** 退役原因（active 为 null）。 */
  retiredReason: CodeRetiredReason.nullable(),
});
/** {@link CodeView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeView = z.infer<typeof CodeView>;

/** 绑定历史行（只关闭不删除；实体硬删后仍保留）。 */
export const BindingView = z.object({
  /** 绑定 id。 */
  id: Id,
  /** 实体类型。 */
  entityType: EntityType,
  /** 实体 id（历史行在实体硬删后仍保留该值）。 */
  entityId: Id,
  /** 绑定时实体名称快照。 */
  entityNameSnapshot: z.string(),
  /** 绑定时间。 */
  boundAt: Timestamp,
  /** 解除时间（开放绑定为 null）。 */
  unboundAt: Timestamp.nullable(),
  /** 解除原因（开放绑定为 null）。 */
  closeReason: CodeBindingCloseReason.nullable(),
});
/** {@link BindingView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type BindingView = z.infer<typeof BindingView>;

/** 码详情视图：绑定历史 + 最近 20 条导出/分享记录 + 当前默认模板摘要。 */
export const CodeDetailView = CodeView.extend({
  /** 绑定历史（倒序，含当前与历史）。 */
  bindings: z.array(BindingView),
  /** 最近 20 条 exported/shared 记录（倒序）。 */
  recentPrints: z.array(LabelPrintView),
  /** 当前解析到的模板摘要（含 spec 供预览与提示）。 */
  template: z.object({
    /** 模板 id。 */
    id: Id,
    /** 模板名称。 */
    name: z.string(),
    /** 是否系统模板。 */
    system: z.boolean(),
    /** 规范化 spec。 */
    spec: LabelTemplateSpec,
  }),
});
/** {@link CodeDetailView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeDetailView = z.infer<typeof CodeDetailView>;

/** 扫码命中（物品）时的实体摘要。 */
export const CodeResolveItem = z.object({
  /** 物品 id。 */
  id: Id,
  /** 名称。 */
  name: z.string(),
  /** 主图文件 id（可空）。 */
  photoFileId: Id.nullable(),
  /** 分类路径（可空）。 */
  categoryPath: z.string().nullable(),
  /** 物品状态。 */
  status: z.string(),
  /** 件数（库存型物品仍回填该字段）。 */
  quantity: z.number().int().nonnegative(),
  /** 计量单位。 */
  unit: z.string(),
});
/** {@link CodeResolveItem} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeResolveItem = z.infer<typeof CodeResolveItem>;

/** 扫码命中（收纳盒）时的实体摘要。 */
export const CodeResolveContainer = z.object({
  /** 收纳盒 id。 */
  id: Id,
  /** 名称。 */
  name: z.string(),
  /** 颜色（可空）。 */
  color: z.string().nullable(),
  /** 盒内件数。 */
  itemCount: z.number().int().nonnegative(),
  /** 所属柜体 id。 */
  cabinetId: Id,
  /** 格位键（可空）。 */
  cellKey: z.string().nullable(),
});
/** {@link CodeResolveContainer} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeResolveContainer = z.infer<typeof CodeResolveContainer>;

/** 位置路径（首屏完整展示；容器自身/父容器已扩展到路径）。 */
export const CodeResolveLocation = z.object({
  /** 可读路径（房间 · 柜体 · 可读格位或盒名；待归位为「待归位」；不含 raw cellKey）。 */
  path: z.string(),
  /** 房间名（可空）。 */
  roomName: z.string().nullable(),
  /** 柜体 id（可空）。 */
  cabinetId: Id.nullable(),
  /** 柜体名（可空）。 */
  cabinetName: z.string().nullable(),
  /** 格位键（可空）。 */
  cellKey: z.string().nullable(),
  /** 收纳盒 id（可空）。 */
  containerId: Id.nullable(),
});
/** {@link CodeResolveLocation} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeResolveLocation = z.infer<typeof CodeResolveLocation>;

/**
 * `POST /codes/resolve` 响应（判别联合）。
 *
 * @remarks `unknown` 统一覆盖“恢复点之后/跨部署残余/非本家庭”；跨家庭与不存在都返回 `unknown`
 * 或 404 `CODE_NOT_FOUND` 的口径差异见 `docs/architecture/implementation/data-and-api.md` §7.19，
 * 前端文案一致，不泄露存在性。
 */
export const CodeResolveResponse = z.discriminatedUnion('kind', [
  z.object({
    /** 命中。 */
    kind: z.literal('hit'),
    /** 码串。 */
    code: z.string(),
    /** 码 id。 */
    codeId: Id,
    /** 实体类型。 */
    entityType: EntityType,
    /** 物品摘要（entityType=item）。 */
    item: CodeResolveItem.optional(),
    /** 收纳盒摘要（entityType=container）。 */
    container: CodeResolveContainer.optional(),
    /** 位置路径。 */
    location: CodeResolveLocation,
  }),
  z.object({
    /** 实体在回收站（软删）。 */
    kind: z.literal('target_deleted'),
    /** 码串。 */
    code: z.string(),
    /** 码 id。 */
    codeId: Id,
    /** 实体类型。 */
    entityType: EntityType,
    /** 实体 id。 */
    entityId: Id,
    /** 物品与收纳盒都返回 true（恢复入口按类型跳回收站页签）。 */
    restoreAvailable: z.literal(true),
  }),
  z.object({
    /** 码已退役（终态）。 */
    kind: z.literal('retired'),
    /** 码串。 */
    code: z.string(),
    /** 码 id。 */
    codeId: Id,
    /** 退役时间。 */
    retiredAt: Timestamp.nullable(),
    /** 退役原因。 */
    retiredReason: CodeRetiredReason.nullable(),
  }),
  z.object({
    /** 未找到（不区分不存在/非本家庭/恢复点之后）。 */
    kind: z.literal('unknown'),
  }),
]);
/** {@link CodeResolveResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeResolveResponse = z.infer<typeof CodeResolveResponse>;

/** 汇总分桶（六项互斥且和等于 total；`contentUpdated` 为叠加计数）。 */
export const LabelStateBucket = z.object({
  /** 无码实体。 */
  noCode: z.number().int().nonnegative(),
  /** 已发码但从未导出/分享。 */
  unprinted: z.number().int().nonnegative(),
  /** 已导出/分享，未确认贴好。 */
  exported: z.number().int().nonnegative(),
  /** 已贴好。 */
  stuck: z.number().int().nonnegative(),
  /** 最近码已退役。 */
  retired: z.number().int().nonnegative(),
});
/** {@link LabelStateBucket} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LabelStateBucket = z.infer<typeof LabelStateBucket>;

/** 汇总视图：实体口径分桶 + 码口径计数（`retired` 可 ≥ 实体 retired）。 */
export const CodesSummaryView = z.object({
  /** 统计口径（回显请求筛选）。 */
  scope: z.object({
    /** 实体类型过滤（可空=全部）。 */
    entityType: EntityType.optional(),
    /** 房间过滤（可空）。 */
    roomId: Id.optional(),
    /** 柜体过滤（可空）。 */
    cabinetId: Id.optional(),
  }),
  /** 实体总数（items + containers 未硬删，含无码/retired）。 */
  total: z.number().int().nonnegative(),
  /** 实体口径互斥分桶；五项之和 = total。 */
  entities: LabelStateBucket,
  /** 叠加计数：内容有更新（不与 entities 互斥）。 */
  contentUpdated: z.number().int().nonnegative(),
  /** 码口径：码行计数。 */
  codes: z.object({
    /** active 码数。 */
    active: z.number().int().nonnegative(),
    /** retired 码数（含历史码，故可 ≥ 实体 retired）。 */
    retired: z.number().int().nonnegative(),
  }),
  /** 按实体类型分桶。 */
  byType: z.object({
    /** 物品分桶。 */
    item: LabelStateBucket.extend({
      /** 实体总数。 */
      total: z.number().int().nonnegative(),
      /** 叠加计数。 */
      contentUpdated: z.number().int().nonnegative(),
    }),
    /** 收纳盒分桶。 */
    container: LabelStateBucket.extend({
      /** 实体总数。 */
      total: z.number().int().nonnegative(),
      /** 叠加计数。 */
      contentUpdated: z.number().int().nonnegative(),
    }),
  }),
  /** 生成时间。 */
  generatedAt: Timestamp,
});
/** {@link CodesSummaryView} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodesSummaryView = z.infer<typeof CodesSummaryView>;

/** 码 id 路径参数（`/codes/{id}` 及其子动作）。 */
export const CodeIdParams = z.object({
  /** 码 id。 */
  id: Id,
});
/** {@link CodeIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodeIdParams = z.infer<typeof CodeIdParams>;

/** 实体列表查询（`GET /codes`，实体口径）；`entityId` 必须与 `entityType` 同传。 */
export const CodesQuery = z
  .strictObject({
    /** 实体类型过滤。 */
    entityType: EntityType.optional(),
    /** 实体 id 过滤（必须与 entityType 同传）。 */
    entityId: Id.optional(),
    /** 展示状态筛选（六值）。 */
    printState: PrintStateFilter.optional(),
    /** 内容有更新筛选（叠加条件）。 */
    contentUpdated: z
      .union([z.boolean(), z.literal('0'), z.literal('1'), z.literal('true'), z.literal('false')])
      .transform((value) => value === true || value === '1' || value === 'true')
      .optional(),
    /** 房间过滤。 */
    roomId: Id.optional(),
    /** 柜体过滤。 */
    cabinetId: Id.optional(),
    /** 关键词（名称/码串）。 */
    q: z.string().trim().max(80).optional(),
    /** 游标（不透明）。 */
    cursor: z.string().max(512).optional(),
    /** 每页条数（1–100，默认 20）。 */
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((value) => (value.entityId === undefined ? true : value.entityType !== undefined), {
    message: 'entityId 必须与 entityType 同传',
    path: ['entityId'],
  });
/** {@link CodesQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodesQuery = z.infer<typeof CodesQuery>;

/** 汇总查询（`GET /codes/summary`）。 */
export const CodesSummaryQuery = z.strictObject({
  /** 实体类型过滤。 */
  entityType: EntityType.optional(),
  /** 房间过滤。 */
  roomId: Id.optional(),
  /** 柜体过滤。 */
  cabinetId: Id.optional(),
});
/** {@link CodesSummaryQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CodesSummaryQuery = z.infer<typeof CodesSummaryQuery>;

/** 发码请求：为无码实体补发并绑定（唯一单点出口；非幂等）。 */
export const IssueCodeRequest = z.strictObject({
  /** 实体类型。 */
  entityType: EntityType,
  /** 实体 id（必须同家庭、存在、未软删且无开放绑定）。 */
  entityId: Id,
});
/** {@link IssueCodeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type IssueCodeRequest = z.infer<typeof IssueCodeRequest>;

/**
 * 扫码解析请求：扫码原文（URL）或手输码串二选一。
 *
 * @remarks `raw` 最多 512 字节；`code` 为只读手输分支（20/分独立限流），不涉及 URL/origin。
 */
export const ResolveCodeRequest = z.union([
  z.strictObject({
    /** 扫码原文（服务端重新解析 origin/路径/码串，不信任客户端）。 */
    raw: z.string().max(512),
  }),
  z.strictObject({
    /** 手输码串（canonical 正则 + 校验位）。 */
    code: z.string().min(17).max(17),
  }),
]);
/** {@link ResolveCodeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ResolveCodeRequest = z.infer<typeof ResolveCodeRequest>;

/** 转移请求：标签物理移动到同家庭同类型的另一实体（单动作、无 force）。 */
export const TransferCodeRequest = z.strictObject({
  /** 目标实体类型（须与码类型一致）。 */
  entityType: EntityType,
  /** 目标实体 id（同家庭、未软删、非当前实体）。 */
  entityId: Id,
});
/** {@link TransferCodeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TransferCodeRequest = z.infer<typeof TransferCodeRequest>;

/** 转移响应：来源/目标 + 被替换的目标旧码；`idempotent` 标记重复提交命中。 */
export const TransferCodeResponse = z.object({
  /** 码视图（转移后绑定目标）。 */
  code: CodeView,
  /** 原实体摘要（转移后无码）。 */
  from: z.object({
    /** 实体类型。 */
    entityType: EntityType,
    /** 实体 id。 */
    entityId: Id,
    /** 实体名称。 */
    entityName: z.string(),
  }),
  /** 目标实体摘要。 */
  to: z.object({
    /** 实体类型。 */
    entityType: EntityType,
    /** 实体 id。 */
    entityId: Id,
    /** 实体名称。 */
    entityName: z.string(),
  }),
  /** 被同事务退役的目标旧码；无则为 null。 */
  replaced: z
    .object({
      /** 旧码 id。 */
      codeId: Id,
      /** 旧码串。 */
      code: z.string(),
      /** 退役时间。 */
      retiredAt: Timestamp,
    })
    .nullable(),
  /** 重复提交命中幂等时返回 true。 */
  idempotent: z.boolean().optional(),
});
/** {@link TransferCodeResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type TransferCodeResponse = z.infer<typeof TransferCodeResponse>;

/** 退役请求：API 只接受三个原因；已退役重复调用返回 200 幂等。 */
export const RetireCodeRequest = z.strictObject({
  /** 退役原因：标签丢失 / 标签损坏 / 人工。 */
  reason: z.enum(['label_lost', 'label_damaged', 'manual']),
});
/** {@link RetireCodeRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RetireCodeRequest = z.infer<typeof RetireCodeRequest>;
