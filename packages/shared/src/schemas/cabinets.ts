/**
 * 柜体、结构编辑、场景与位置树 DTO（data-and-api §7.4）。
 *
 * 职责：柜体 CRUD、结构 validate/apply 迁移、场景聚合（含 ETag）、格位/容器/物品分组、位置树与回收站操作；
 * 场景与位置树是客户端渲染的唯一输入，服务端负责容量展示值与派生位置字段。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.4（柜体端点）、§6.4（ETag/If-Match）、
 * §7.17（幂等与 If-Match 必填表）；`docs/architecture/backend/placement-and-capacity.md` §7–§8。
 *
 * 约束：结构 apply 必须携带 `If-Match` 与 `Idempotency-Key`；删除柜体只接受 `strategy=inbox`（物品进待归位，
 * 绝不级联删除）；容量只展示、不阻止任何写入；场景 ETag 为内容哈希，支持 `If-None-Match` 304；
 * 位置树的 `cells[].containers` 只含顶层容器摘要，子盒在顶层摘要的 `children` 中。
 */
import { z } from 'zod';

import '../zod-config.js';

import { CabinetTemplate, ItemStatus, ModelResolveStatus, SceneDetail } from '../enums.js';
import { CabinetStructure } from './cabinet-structure.js';
import { BooleanQuery, FieldError, Timestamp } from './common.js';
import { CellDTO, ContainerDTO } from './spaces.js';
import { ItemSummaryDTO } from './items.js';

/** 柜体列表查询参数。 */
export const CabinetsQuery = z.strictObject({
  /** 按房间筛选。 */
  roomId: z.string().optional(),
  /** 是否查询回收站（`trash=1` 需管理角色）。 */
  trash: BooleanQuery.optional(),
});
/** {@link CabinetsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetsQuery = z.infer<typeof CabinetsQuery>;

/** 柜体 id 路径参数。 */
export const CabinetIdParams = z.strictObject({
  /** 柜体 id。 */
  id: z.string(),
});
/** {@link CabinetIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetIdParams = z.infer<typeof CabinetIdParams>;

/** 柜体 DTO。 */
export const CabinetDTO = z.object({
  /** 柜体 id。 */
  id: z.string(),
  /** 所属房间 id。 */
  roomId: z.string(),
  /** 柜体名称。 */
  name: z.string(),
  /** 柜体模板。 */
  template: CabinetTemplate,
  /** 结构值对象（完整合法）。 */
  structure: CabinetStructure,
  /** 结构修订号（每次 apply 递增）。 */
  structureRevision: z.number().int(),
  /** 结构生成器版本（结构 JSON `generatorVersion` 的镜像列）。 */
  generatorVersion: z.number().int(),
  /** 乐观锁版本（PATCH/DELETE 的 If-Match 依据）。 */
  version: z.number().int(),
  /** 封面文件 id（可空）。 */
  coverFileId: z.string().nullable(),
  /** 排序键。 */
  sortOrder: z.number().int(),
  /** 备注（可空）。 */
  note: z.string().nullable(),
  /** 软删时间（回收站）；未删除为 null。 */
  deletedAt: Timestamp.nullable(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link CabinetDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetDTO = z.infer<typeof CabinetDTO>;

/** 单个柜体响应。 */
export const CabinetResponse = z.object({
  /** 柜体。 */
  cabinet: CabinetDTO,
});
/** {@link CabinetResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetResponse = z.infer<typeof CabinetResponse>;

/** 柜体列表响应。 */
export const CabinetListResponse = z.object({
  /** 柜体条目（按 roomId + sortOrder 排序）。 */
  items: z.array(CabinetDTO),
});
/** {@link CabinetListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetListResponse = z.infer<typeof CabinetListResponse>;

/** 创建柜体请求；`structure` 缺省时按模板生成默认结构。 */
export const CabinetWriteRequest = z.strictObject({
  /** 所属房间 id。 */
  roomId: z.string(),
  /** 柜体名称（1–40 字符）。 */
  name: z.string().trim().min(1).max(40),
  /** 柜体模板。 */
  template: CabinetTemplate,
  /** 可选结构（缺省按模板生成）。 */
  structure: CabinetStructure.optional(),
  /** 封面文件 id（可空）。 */
  coverFileId: z.string().nullable().optional(),
  /** 排序键。 */
  sortOrder: z.number().int().optional(),
  /** 备注（≤2000 字符，可空）。 */
  note: z.string().max(2000).nullable().optional(),
});
/** {@link CabinetWriteRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetWriteRequest = z.infer<typeof CabinetWriteRequest>;

/** PATCH 柜体请求（`If-Match` 必填；不含结构字段，结构走 validate/apply）。 */
export const CabinetPatchRequest = z.strictObject({
  /** 柜体名称（可选）。 */
  name: z.string().trim().min(1).max(40).optional(),
  /** 移动到其他房间。 */
  roomId: z.string().optional(),
  /** 排序键（可选）。 */
  sortOrder: z.number().int().optional(),
  /** 封面文件 id（可空）。 */
  coverFileId: z.string().nullable().optional(),
  /** 备注（可空）。 */
  note: z.string().max(2000).nullable().optional(),
  /** 模板（只影响后续默认结构，不改变既有结构）。 */
  template: CabinetTemplate.optional(),
});
/** {@link CabinetPatchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetPatchRequest = z.infer<typeof CabinetPatchRequest>;

/** 删除柜体查询参数；只接受 `strategy=inbox`（物品/容器进待归位，绝不级联删除）。 */
export const DeleteCabinetQuery = z.strictObject({
  /** 删除策略：只允许 `inbox`。 */
  strategy: z.literal('inbox'),
});
/** {@link DeleteCabinetQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type DeleteCabinetQuery = z.infer<typeof DeleteCabinetQuery>;

/** 删除柜体响应（软删进入 30 天回收站）。 */
export const CabinetDeleteResponse = z.object({
  /** 被删除的柜体 id。 */
  deletedCabinetId: z.string(),
  /** 软删后的新版本号（递增，ADR-155 ⑤）。 */
  version: z.number().int(),
  /** 进入待归位的物品数量。 */
  movedItems: z.number().int(),
  /** 进入待归位的容器数量。 */
  movedContainers: z.number().int(),
});
/** {@link CabinetDeleteResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetDeleteResponse = z.infer<typeof CabinetDeleteResponse>;

/** 恢复柜体响应：恢复柜体与格位，但不自动重放物品位置。 */
export const CabinetRestoreResponse = z.object({
  /** 恢复后的柜体。 */
  cabinet: CabinetDTO,
  /** 需要重新归位的物品数量。 */
  itemsToReposition: z.number().int(),
});
/** {@link CabinetRestoreResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetRestoreResponse = z.infer<typeof CabinetRestoreResponse>;

/** 复制柜体请求（只复制结构与柜体属性，不复制容器与物品；名称缺省加「副本」）。 */
export const CopyCabinetRequest = z.strictObject({
  /** 新柜体名称（可选）。 */
  name: z.string().trim().min(1).max(40).optional(),
});
/** {@link CopyCabinetRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CopyCabinetRequest = z.infer<typeof CopyCabinetRequest>;

/** 场景查询参数（`summary` 供列表消费，`full` 供 3D 场景消费）。 */
export const SceneQuery = z.strictObject({
  /** 场景详细度（默认 full）。 */
  detail: SceneDetail.default('full'),
});
/** {@link SceneQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SceneQuery = z.infer<typeof SceneQuery>;

/** 场景中的物品摘要（含位置、主图与模型解析状态）。 */
const SceneItem = z.object({
  /** 物品 id。 */
  id: z.string(),
  /** 物品名称。 */
  name: z.string(),
  /** 集合件数。 */
  quantity: z.number(),
  /** 计量单位。 */
  unit: z.string(),
  /** 所在格位 key；待归位为 null。 */
  cellKey: z.string().nullable(),
  /** 所在容器 id；不在容器内为 null。 */
  containerId: z.string().nullable(),
  /** 物品状态。 */
  status: ItemStatus,
  /** 主图（最多 1 张）。 */
  photos: z
    .array(z.object({ photoId: z.string(), thumbUrl: z.string(), isPrimary: z.boolean() }))
    .max(1),
  /** 模型解析结果：绑定精确 revision（无回退；不可用显式标记）。 */
  model: z.object({
    /** 模型 id；未绑定为 null。 */
    modelId: z.string().nullable(),
    /** 绑定 revision 内容摘要（`sha256:`）；未绑定/旧绑定无法解析为 null。 */
    revisionDigest: z.string().nullable(),
    /** 精确 revision manifest 地址（不可变）；未绑定/不可用为 null。 */
    manifestUrl: z.string().nullable(),
    /** 模型缩略图 URL。 */
    thumbUrl: z.string().nullable(),
    /** 解析状态；未绑定模型为 null。 */
    resolvedStatus: ModelResolveStatus.nullable(),
  }),
});

/** 场景计数（格位/物品/容器/待归位）。 */
const SceneCounts = z.object({
  /** 物品总数。 */
  items: z.number().int(),
  /** 容器总数。 */
  containers: z.number().int(),
  /** 格位总数。 */
  cells: z.number().int(),
  /** 待归位物品数。 */
  inboxItems: z.number().int(),
  /** 待归位容器数。 */
  inboxContainers: z.number().int(),
});

/** 完整场景响应（`GET /cabinets/:id/scene?detail=full`，ETag = 内容哈希）。 */
export const SceneResponse = z.object({
  /** 柜体概要（含结构、修订、版本与房间）。 */
  cabinet: z.object({
    /** 柜体 id。 */
    id: z.string(),
    /** 柜体名称。 */
    name: z.string(),
    /** 柜体模板。 */
    template: CabinetTemplate,
    /** 物理尺寸（cm）。 */
    dimsCm: z.object({ w: z.number(), h: z.number(), d: z.number() }),
    /** 结构值对象。 */
    structure: CabinetStructure,
    /** 结构修订号。 */
    structureRevision: z.number().int(),
    /** 结构生成器版本。 */
    generatorVersion: z.number().int(),
    /** 乐观锁版本。 */
    version: z.number().int(),
    /** 所属房间。 */
    room: z.object({ id: z.string(), name: z.string() }),
  }),
  /** 格位列表（服务端物化结果）。 */
  cells: z.array(CellDTO),
  /** 容器列表（顶层与子容器）。 */
  containers: z.array(ContainerDTO),
  /** 物品摘要列表。 */
  items: z.array(SceneItem),
  /** 场景计数。 */
  counts: SceneCounts,
  /** 生成时间（UTC）。 */
  generatedAt: Timestamp,
});
/** {@link SceneResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SceneResponse = z.infer<typeof SceneResponse>;

/** 场景摘要响应（列表消费；不含物品与容器明细）。 */
export const SceneSummaryResponse = z.object({
  /** 柜体概要。 */
  cabinet: z.object({
    /** 柜体 id。 */
    id: z.string(),
    /** 柜体名称。 */
    name: z.string(),
    /** 柜体模板。 */
    template: CabinetTemplate,
    /** 结构修订号。 */
    structureRevision: z.number().int(),
    /** 乐观锁版本。 */
    version: z.number().int(),
    /** 所属房间。 */
    room: z.object({ id: z.string(), name: z.string() }),
  }),
  /** 格位摘要（不含坐标/容器明细）。 */
  cells: z.array(CellDTO.pick({ key: true, kind: true, capacity: true, itemCount: true, containerCount: true })),
  /** 场景计数。 */
  counts: SceneCounts,
  /** 生成时间（UTC）。 */
  generatedAt: Timestamp,
});
/** {@link SceneSummaryResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type SceneSummaryResponse = z.infer<typeof SceneSummaryResponse>;

/** 结构软约束警告（只提示、不阻止保存）。 */
const StructureWarning = z.object({
  /** 警告码：容量变化 / 叠放稳定性 / 可读性。 */
  code: z.enum(['CAPACITY_CHANGE', 'STACK_STABILITY', 'READABILITY']),
  /** 相关格位 key（可空）。 */
  cellKey: z.string().nullable(),
  /** 中文提示。 */
  message: z.string(),
});

/** 结构校验请求（无副作用；validate 与 apply 共用同一校验与生成代码）。 */
export const StructureValidateRequest = z.strictObject({
  /** 待校验的新结构。 */
  structure: CabinetStructure,
  /** 客户端基于的柜体版本（用于提示并发变化）。 */
  version: z.number().int().min(1),
});
/** {@link StructureValidateRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StructureValidateRequest = z.infer<typeof StructureValidateRequest>;

/** 结构校验响应（影响评估 + 字段级错误 + 软约束警告）。 */
export const StructureValidateResponse = z.object({
  /** 结构是否合法。 */
  ok: z.boolean(),
  /** 字段级错误（schema/比例/规模/id）。 */
  errors: z.array(FieldError),
  /** 格位 diff 计数。 */
  cells: z.object({
    /** 保留格位数。 */
    kept: z.number().int(),
    /** 新增格位数。 */
    added: z.number().int(),
    /** 移除格位数。 */
    removed: z.number().int(),
  }),
  /** 迁移影响评估。 */
  impact: z.object({
    /** 将进入待归位的物品数。 */
    itemsMovedToInbox: z.number().int(),
    /** 将进入待归位的容器数。 */
    containersMovedToInbox: z.number().int(),
    /** 不受影响的物品数。 */
    itemsUnaffected: z.number().int(),
  }),
  /** 软约束警告。 */
  warnings: z.array(StructureWarning),
  /** 新格位预览（供 2D 立面提前显示）。 */
  previewCells: z.array(
    z.object({
      /** 新格位 key。 */
      key: z.string(),
      /** 归一化 x。 */
      x: z.number(),
      /** 归一化 y。 */
      y: z.number(),
      /** 归一化宽。 */
      w: z.number(),
      /** 归一化高。 */
      h: z.number(),
    }),
  ),
});
/** {@link StructureValidateResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StructureValidateResponse = z.infer<typeof StructureValidateResponse>;

/** 结构应用请求（`If-Match` + `Idempotency-Key` 必填；重放返回首次结果）。 */
export const StructureApplyRequest = z.strictObject({
  /** 新结构。 */
  structure: CabinetStructure,
});
/** {@link StructureApplyRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StructureApplyRequest = z.infer<typeof StructureApplyRequest>;

/** 结构应用响应（新柜体版本、格位集合与迁移报告）。 */
export const StructureApplyResponse = z.object({
  /** 更新后的柜体版本信息。 */
  cabinet: z.object({
    /** 柜体 id。 */
    id: z.string(),
    /** 新结构修订号。 */
    structureRevision: z.number().int(),
    /** 新乐观锁版本。 */
    version: z.number().int(),
  }),
  /** 应用后的格位集合。 */
  cells: z.array(CellDTO),
  /** 迁移报告。 */
  migration: z.object({
    /** 保留格位数。 */
    kept: z.number().int(),
    /** 新增格位数。 */
    added: z.number().int(),
    /** 移除格位数。 */
    removed: z.number().int(),
    /** 进入待归位的物品数。 */
    movedToInbox: z.number().int(),
    /** 进入待归位的容器数。 */
    containersMovedToInbox: z.number().int(),
    /** 迁移报告对应的修订号。 */
    reportRevision: z.number().int(),
    /** 软约束警告。 */
    warnings: z.array(StructureWarning),
  }),
});
/** {@link StructureApplyResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type StructureApplyResponse = z.infer<typeof StructureApplyResponse>;

/** 结构修订摘要（历史记录条目；字段为最小可用形状）。 */
export const RevisionSummary = z.object({
  /** 结构修订号。 */
  revision: z.number().int(),
  /** 应用时间（UTC）。 */
  createdAt: Timestamp,
  /** 操作成员；系统迁移为 null。 */
  createdBy: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  /** 迁移报告（保留/新增/移除/待归位计数）。 */
  migrationReport: z.record(z.string(), z.unknown()),
});
/** {@link RevisionSummary} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RevisionSummary = z.infer<typeof RevisionSummary>;

/** 结构修订列表响应。 */
export const RevisionListResponse = z.object({
  /** 修订条目（按 revision 倒序）。 */
  items: z.array(RevisionSummary),
});
/** {@link RevisionListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RevisionListResponse = z.infer<typeof RevisionListResponse>;

/** 柜内物品分组查询参数（按格位分组）。 */
export const CabinetItemsQuery = z.strictObject({
  /** 分组维度（固定按格位）。 */
  groupBy: z.literal('cell').default('cell'),
});
/** {@link CabinetItemsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetItemsQuery = z.infer<typeof CabinetItemsQuery>;

/** 柜内物品分组：同一格位的直接物品。 */
export const CabinetItemsGroup = z.object({
  /** 格位 key。 */
  cellKey: z.string(),
  /** 格位中文标签。 */
  cellLabel: z.string(),
  /** 格位类型。 */
  kind: z.enum(['shelf', 'drawer', 'hanging']),
  /** 容量展示值。 */
  capacity: z.object({
    /** 已用件位。 */
    usedPoints: z.number(),
    /** 配置容量（件位）。 */
    capacityPoints: z.number(),
    /** 超出件位（仅展示）。 */
    over: z.number(),
    /** 固定标记：只展示不裁决。 */
    displayOnly: z.literal(true),
  }),
  /** 格位内直接物品摘要。 */
  items: z.array(ItemSummaryDTO),
});
/** {@link CabinetItemsGroup} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetItemsGroup = z.infer<typeof CabinetItemsGroup>;

/** 柜内物品分组响应。 */
export const CabinetItemsResponse = z.object({
  /** 分组条目（按格位坐标顺序）。 */
  groups: z.array(CabinetItemsGroup),
});
/** {@link CabinetItemsResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CabinetItemsResponse = z.infer<typeof CabinetItemsResponse>;

/** 位置树查询参数。 */
export const LocationsQuery = z.strictObject({
  /** 是否包含容器（默认 true）。 */
  withContainers: BooleanQuery.default(true),
});
/** {@link LocationsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LocationsQuery = z.infer<typeof LocationsQuery>;

/** 位置树容器摘要（顶层容器与子盒共用；顶层摘要额外携带 `children`）。 */
const LocationTreeContainerSummary = z.object({
  /** 容器 id。 */
  id: z.string(),
  /** 容器名称。 */
  name: z.string(),
  /** 嵌套深度：0 = 顶层容器，1 = 子容器。 */
  depth: z.number().int(),
  /** 容器内直接物品数。 */
  itemCount: z.number().int(),
});

/** 位置树响应（房间 → 柜体 → 格位 → 容器；含待归位计数；容量只含展示值）。 */
export const LocationTreeResponse = z.object({  /** 房间列表。 */
  rooms: z.array(
    z.object({
      /** 房间 id。 */
      id: z.string(),
      /** 房间名称。 */
      name: z.string(),
      /** 排序键。 */
      sortOrder: z.number().int(),
      /** 房间下柜体。 */
      cabinets: z.array(
        z.object({
          /** 柜体 id。 */
          id: z.string(),
          /** 柜体名称。 */
          name: z.string(),
          /** 柜体模板。 */
          template: CabinetTemplate,
          /** 结构修订号。 */
          structureRevision: z.number().int(),
          /** 格位列表（含中文标签与容器摘要）。 */
          cells: z.array(
            CellDTO.extend({
              /** 格位中文标签（如「第 2 层 · 左」）。 */
              label: z.string(),
              /** 格位内顶层容器摘要；子盒只在顶层摘要的 `children` 中出现。 */
              containers: z.array(
                LocationTreeContainerSummary.extend({
                  /**
                   * 顶层容器的直接子盒摘要（最多一层）。
                   *
                   * 缺省按空集合解析以兼容未携带该字段的响应；服务端位置树对每个顶层容器输出数组。
                   */
                  children: z.array(LocationTreeContainerSummary).default([]),
                }),
              ),
            }),
          ),
        }),
      ),
    }),
  ),
  /** 待归位计数。 */
  inbox: z.object({
    /** 待归位物品数。 */
    itemCount: z.number().int(),
    /** 待归位容器数。 */
    containerCount: z.number().int(),
  }),
});
/** {@link LocationTreeResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type LocationTreeResponse = z.infer<typeof LocationTreeResponse>;
