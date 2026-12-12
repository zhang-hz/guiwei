/**
 * 空间共享 DTO：格位与收纳盒（scene/位置树/容器端点共用）。
 *
 * 职责：定义格位与容器的传输形状，供柜体场景（§7.4）与格位/容器端点（§7.5）复用；
 * 容量字段只表达展示值，位置派生字段（cellKey/cellLabel）由服务端给出。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.4（CellDTO/ContainerDTO/ContainersQuery）、
 * §7.5（容器端点）；`docs/architecture/backend/placement-and-capacity.md` §6（容量只展示）。
 *
 * 约束：`container.depth` 只允许 0/1（嵌套一层）；`placement` 只对顶层容器有意义；
 * 容量超限不产生错误，只在 `capacity.over` 中表达。
 */
import { z } from 'zod';

import '../zod-config.js';

import { CellKind, ContainerKind } from '../enums.js';
import { BooleanQuery, Capacity, Timestamp } from './common.js';

/** 格位 DTO（服务端物化结果与共享 `generateCells` 输出必须逐项一致）。 */
export const CellDTO = z.object({
  /** 全局唯一 cellKey（含柜体短 id）。 */
  key: z.string(),
  /** 格位类型。 */
  kind: CellKind,
  /** 归一化 x（0–1，左上角距柜体左缘）。 */
  x: z.number(),
  /** 归一化 y（0–1，左上角距柜体顶部）。 */
  y: z.number(),
  /** 归一化宽（0–1）。 */
  w: z.number(),
  /** 归一化高（0–1）。 */
  h: z.number(),
  /** 容量展示值（件位，只展示不裁决）。 */
  capacity: Capacity,
  /** 格位内直接物品数。 */
  itemCount: z.number().int(),
  /** 格位内顶层容器数。 */
  containerCount: z.number().int(),
  /** 物化该格位时的结构修订号。 */
  structureRevision: z.number().int(),
});
/** {@link CellDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CellDTO = z.infer<typeof CellDTO>;

/** 收纳盒 DTO（顶层容器或子容器；子容器不参与格位叠放）。 */
export const ContainerDTO = z.object({
  /** 容器 id。 */
  id: z.string(),
  /** 所属柜体 id。 */
  cabinetId: z.string(),
  /** 柜体名称（列表/回收站等聚合场景可带）。 */
  cabinetName: z.string().optional(),
  /** 所在格位 key；待归位容器为 null。 */
  cellKey: z.string().nullable(),
  /** 格位中文标签（聚合场景可带）。 */
  cellLabel: z.string().nullable().optional(),
  /** 父容器 id；顶层容器为 null。 */
  parentContainerId: z.string().nullable(),
  /** 容器类型。 */
  kind: ContainerKind,
  /** 容器名称。 */
  name: z.string(),
  /** 颜色标识（可空）。 */
  color: z.string().nullable(),
  /** 容量展示值；未配置时为 null。 */
  capacity: Capacity.nullable(),
  /** 内部隔板视觉结构（只影响渲染，不改变件位容量）。 */
  compartments: z.record(z.string(), z.unknown()),
  /** 叠放坐标（仅顶层容器有意义）。 */
  placement: z.object({
    /** 层号（0 = 落在格位底面）。 */
    layer: z.number().int(),
    /** 同层列序。 */
    column: z.number().int(),
    /** 横向占位单位（1–4）。 */
    units: z.number().int(),
  }),
  /** 嵌套深度：0 = 顶层容器，1 = 子容器。 */
  depth: z.union([z.literal(0), z.literal(1)]),
  /** 乐观锁版本。 */
  version: z.number().int(),
  /** 容器内直接物品数。 */
  itemCount: z.number().int(),
  /** 直接子容器数（最多受一层嵌套约束）。 */
  childCount: z.number().int(),
  /** 软删时间；未删除为 null。 */
  deletedAt: Timestamp.nullable(),
});
/** {@link ContainerDTO} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainerDTO = z.infer<typeof ContainerDTO>;

/** 容器列表查询参数（`inbox` 与 `trash` 互斥；`trash=1` 需管理角色）。 */
export const ContainersQuery = z
  .strictObject({
    /** 按柜体筛选。 */
    cabinetId: z.string().optional(),
    /** 待归位容器（无格位、无父容器）。 */
    inbox: BooleanQuery.optional(),
    /** 回收站（软删容器）。 */
    trash: BooleanQuery.optional(),
  })
  .refine((value) => !(value.inbox && value.trash), {
    message: 'inbox 与 trash 互斥',
  });
/** {@link ContainersQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ContainersQuery = z.infer<typeof ContainersQuery>;

/** 格位 key 路径参数（URL 只携带单个 cellKey，服务端按前缀解析柜体并校验家庭作用域）。 */
export const CellKeyParams = z.strictObject({
  /** 全局唯一 cellKey，例如 `cab-0193a1f2-s0:r0:c0`。 */
  cellKey: z.string(),
});
/** {@link CellKeyParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type CellKeyParams = z.infer<typeof CellKeyParams>;
