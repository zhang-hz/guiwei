/**
 * 格位与收纳盒 DTO（data-and-api §7.5）。
 *
 * 职责：格位详情、格位内顶层容器列表与排序、容器创建/修改/删除/整体移动/恢复；
 * 容器嵌套深度 ≤1，删除策略只决定内容物去向，永不级联删除物品。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.5（格位与容器端点）、
 * §6.4（If-Match）、§7.17（幂等必填表）；`docs/architecture/backend/placement-and-capacity.md` §5、§8。
 *
 * 约束：容器删除总是软删（30 天回收站），`strategy` 只决定内容物上移父级或进入待归位；
 * 整组重排的 ids 必须与当前顶层集合完全一致，否则 409 `STACK_CONFLICT`；容量只展示、不裁决。
 */
import { z } from 'zod';

import '../zod-config.js';

import { ContainerKind } from '../enums.js';
import { CellDTO, ContainerDTO } from './spaces.js';

/** 容器 id 路径参数。 */
export const ContainerIdParams = z.strictObject({
  /** 容器 id。 */
  id: z.string(),
});
/** {@link ContainerIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerIdParams = z.infer<typeof ContainerIdParams>;

/** 创建收纳盒请求（幂等键必填；可指定父容器形成一层嵌套）。 */
export const CreateContainerRequest = z.strictObject({
  /** 容器类型。 */
  kind: ContainerKind,
  /** 容器名称（1–40 字符）。 */
  name: z.string().trim().min(1).max(40),
  /** 颜色标识（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 父容器 id（可空；非空即嵌套一层）。 */
  parentContainerId: z.string().nullable().optional(),
  /** 叠放坐标（顶层容器可指定）。 */
  placement: z
    .object({
      /** 层号（≥0）。 */
      layer: z.number().int().min(0),
      /** 同层列序（≥0）。 */
      column: z.number().int().min(0),
      /** 横向占位单位（1–4）。 */
      units: z.number().int().min(1).max(4),
    })
    .optional(),
  /** 容量覆盖（件位，0–999；0 表示不配置）。 */
  capacityPoints: z.number().min(0).max(999).optional(),
  /** 内部隔板视觉结构。 */
  compartments: z.record(z.string(), z.unknown()).optional(),
});
/** {@link CreateContainerRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateContainerRequest = z.infer<typeof CreateContainerRequest>;

/** 创建收纳盒响应（返回容器与所在格位最新容量展示值）。 */
export const CreateContainerResponse = z.object({
  /** 新容器。 */
  container: ContainerDTO,
  /** 所在格位（容量为展示值）。 */
  cell: CellDTO,
});
/** {@link CreateContainerResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CreateContainerResponse = z.infer<typeof CreateContainerResponse>;

/** PATCH 收纳盒请求（`If-Match` 必填）。 */
export const PatchContainerRequest = z.strictObject({
  /** 容器类型（可选；顶层盒与子盒均可修改）。 */
  kind: ContainerKind.optional(),
  /** 名称（可选）。 */
  name: z.string().trim().min(1).max(40).optional(),
  /** 颜色（可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 容量覆盖（可空；null 表示恢复默认）。 */
  capacityPoints: z.number().min(0).max(999).nullable().optional(),
  /** 内部隔板视觉结构（整体替换）。 */
  compartments: z.record(z.string(), z.unknown()).optional(),
  /** 排序键（可选）。 */
  sortOrder: z.number().int().optional(),
});
/** {@link PatchContainerRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PatchContainerRequest = z.infer<typeof PatchContainerRequest>;

/** 单个容器响应。 */
export const ContainerResponse = z.object({
  /** 容器。 */
  container: ContainerDTO,
});
/** {@link ContainerResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerResponse = z.infer<typeof ContainerResponse>;

/** 容器列表响应（格位内顶层容器或按条件筛选的容器集合）。 */
export const ContainerListResponse = z.object({
  /** 容器条目。 */
  items: z.array(ContainerDTO),
});
/** {@link ContainerListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerListResponse = z.infer<typeof ContainerListResponse>;

/** 整组重排顶层容器请求（ids 必须恰为该格位全部顶层容器，且顺序即目标顺序）。 */
export const ReorderContainersRequest = z.strictObject({
  /** 顶层容器 id 顺序（1–64 个）。 */
  ids: z.array(z.string()).min(1).max(64),
});
/** {@link ReorderContainersRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReorderContainersRequest = z.infer<typeof ReorderContainersRequest>;

/** 调整单个容器叠放坐标请求（不校验容量）。 */
export const PlacementRequest = z.strictObject({
  /** 层号（≥0，层号连续由服务端归一化校验）。 */
  layer: z.number().int().min(0),
  /** 同层列序（≥0）。 */
  column: z.number().int().min(0),
  /** 横向占位单位（1–4）。 */
  units: z.number().int().min(1).max(4),
});
/** {@link PlacementRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type PlacementRequest = z.infer<typeof PlacementRequest>;

/** 整体移动容器请求（`If-Match` + `Idempotency-Key` 必填；子容器与内部物品随之迁移）。 */
export const MoveContainerRequest = z.strictObject({
  /** 目标：格位或待归位。 */
  to: z.union([z.object({ cellKey: z.string() }), z.object({ inbox: z.literal(true) })]),
});
/** {@link MoveContainerRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type MoveContainerRequest = z.infer<typeof MoveContainerRequest>;

/** 删除容器查询参数：`move_to_parent`（默认）或 `inbox`，只决定内容物去向。 */
export const ContainerDeleteQuery = z.strictObject({
  /** 删除策略（默认上移父级）。 */
  strategy: z.enum(['move_to_parent', 'inbox']).default('move_to_parent'),
});
/** {@link ContainerDeleteQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerDeleteQuery = z.infer<typeof ContainerDeleteQuery>;

/** 删除容器响应（软删进入回收站，物品总数不变）。 */
export const ContainerDeleteResponse = z.object({
  /** 被删除的容器 id。 */
  deletedContainerId: z.string(),
  /** 从被删盒移出的直接物品数量（回到格位/父盒或进入待归位）；子盒内物品随子盒保留、不计入。 */
  movedItems: z.number().int(),
  /** 从被删盒移出或提升的直接子盒数量。 */
  movedContainers: z.number().int(),
});
/** {@link ContainerDeleteResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerDeleteResponse = z.infer<typeof ContainerDeleteResponse>;

/** 移动容器响应（容器 + 内容物数量 + 目标格位容量展示值）。 */
export const ContainerMoveResponse = z.object({
  /** 移动后的容器。 */
  container: ContainerDTO,
  /** 随行迁移的活动物品数量（含子盒内物品）。 */
  movedItems: z.number().int(),
  /** 随行迁移的直接子盒数量。 */
  movedContainers: z.number().int(),
  /** 目标格位（容量为展示值）；移动到待归位时为 null。 */
  cell: CellDTO.nullable(),
});
/** {@link ContainerMoveResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerMoveResponse = z.infer<typeof ContainerMoveResponse>;

/** 容器详情响应（含直接子容器与容器内物品摘要）。 */
export const ContainerDetailResponse = z.object({
  /** 容器。 */
  container: ContainerDTO,
  /** 直接子容器（深度 ≤1）。 */
  children: z.array(ContainerDTO),
  /** 容器内直接物品（最多 50 条）。 */
  items: z
    .array(
      z.object({
        /** 物品 id。 */
        id: z.string(),
        /** 物品名称。 */
        name: z.string(),
        /** 集合件数。 */
        quantity: z.number(),
        /** 计量单位。 */
        unit: z.string(),
        /** 缩略图 URL（可空）。 */
        thumbUrl: z.string().nullable(),
      }),
    )
    .max(50),
});
/** {@link ContainerDetailResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerDetailResponse = z.infer<typeof ContainerDetailResponse>;

/** 格位详情响应（格位 + 该格位顶层容器）。 */
export const CellDetailResponse = z.object({
  /** 格位。 */
  cell: CellDTO,
  /** 顶层容器列表。 */
  containers: z.array(ContainerDTO),
});
/** {@link CellDetailResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CellDetailResponse = z.infer<typeof CellDetailResponse>;
