/**
 * 标签实体只读端口（labels 模块定义接口，items/spaces/authFamily 实现并注入）。
 *
 * 职责：为标签中心列表、resolve 结果页与码视图提供「实体 + 位置 + 所属家庭」的只读投影，
 * 以及发码前对实体行的锁定（`FOR KEY SHARE`，防并发硬删产生悬空绑定）。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.9（标签域）、§7.19（标签与码）。
 *
 * 边界：**labels 模块自身不写其它域 SQL**；实现方分别位于 items（物品+柜体/房间/格位读取）、
 * spaces（收纳盒+格位读取）与 authFamily（家庭名称/时区）。端口只读（`lock` 仅行锁，不修改实体）。
 *
 * 关键不变量：
 * - 所有方法必须按 `familyId` 过滤，跨家庭返回 null / 空数组（不泄露存在性）；
 * - 软删实体仍返回（`deletedAt` 非空），由调用方决定 `target_deleted` 语义；
 * - 位置短路径统一「房间 · 柜体 · 可读位置」：物品在盒内取盒名，物品/容器在格位取共享
 *   `formatCellLabel` 生成的格位文案；无有效放置（待归位）返回 null，不输出 raw cellKey。
 * - 同时提供收纳盒祖先链（外层→内层）：物品为直接容器 + 父盒（一层嵌套），容器为父盒，
 *   供标签完整/相对位置派生；实体自身名称不进入链。
 */
import type { SqlExecutor } from '../../db/query.js';
import type { LabelEntityType } from '@guiwei/shared';

/** 实体只读投影（列表与详情共用；resolve 额外字段按类型填充）。 */
export interface LabelEntityRow {
  /** 实体类型。 */
  readonly entityType: LabelEntityType;
  /** 实体 id。 */
  readonly entityId: string;
  /** 实体当前名称。 */
  readonly name: string;
  /** 实体创建时间（列表分页 tiebreak）。 */
  readonly createdAt: Date;
  /** created_at 的数据库高精度 UTC 文本（keyset 游标用；缺省回退 ISO 毫秒）。 */
  readonly createdAtText?: string;
  /** 软删时间（未删为 null；列表包含软删行）。 */
  readonly deletedAt: Date | null;
  /** 房间 id（无位置为 null）。 */
  readonly roomId: string | null;
  /** 房间名。 */
  readonly roomName: string | null;
  /** 柜体 id。 */
  readonly cabinetId: string | null;
  /** 柜体名。 */
  readonly cabinetName: string | null;
  /** 格位键（物品在盒内时为 null）。 */
  readonly cellKey: string | null;
  /**
   * 可读格位标签（由 label-reader 按真实 cabinet.structure 的分区数、行格数与行类型生成）。
   * 物品在盒内时为该盒锚定的格位标签（仅用于判断放置是否有效），直接位于格位时为所在格位标签；
   * 无有效放置（待归位）为 null。展示路径不输出 raw cellKey。
   */
  readonly cellLabel: string | null;
  /** 物品所在收纳盒 id（仅物品；不在盒内为 null）。 */
  readonly containerId: string | null;
  /** 物品所在收纳盒名称。 */
  readonly containerName: string | null;
  /**
   * 收纳盒祖先名称链（由外到内，不含实体自身名称）：物品为直接容器 + 父盒（存在时），
   * 收纳盒为父盒（存在时）；不在盒内为空数组。供标签完整/相对位置派生，不改变 `locationShort`。
   */
  readonly containerChain: readonly string[];
  /** 收纳盒内物品件数（仅收纳盒；其他为 null）。 */
  readonly itemCount: number | null;
  /** 物品分类路径（仅物品 resolve 用；可空）。 */
  readonly categoryPath?: string | null;
  /** 物品主图文件 id（仅物品 resolve 用；可空）。 */
  readonly photoFileId?: string | null;
  /** 物品状态（仅物品 resolve 用）。 */
  readonly status?: string | null;
  /** 物品件数（仅物品 resolve 用）。 */
  readonly quantity?: number | null;
  /** 物品计量单位（仅物品 resolve 用）。 */
  readonly unit?: string | null;
  /** 收纳盒颜色 hex（标签颜色行与 resolve 用；未知/空时标签隐藏颜色）。 */
  readonly color?: string | null;
}

/** 列表筛选（名称/位置过滤 + keyset 分页；码串匹配由 labels 侧补充）。 */
export interface LabelEntityListFilter {
  /** 实体类型过滤。 */
  readonly entityType?: LabelEntityType | undefined;
  /** 房间 id 过滤。 */
  readonly roomId?: string | undefined;
  /** 柜体 id 过滤。 */
  readonly cabinetId?: string | undefined;
  /** 名称关键词（实现方按名称匹配，大小写不敏感）。 */
  readonly q?: string | undefined;
  /**
   * 最多返回条数（1..1001）：调用方传「页大小 + 1」以探测 hasMore；
   * 未传表示返回全部（过滤/聚合场景）。
   */
  readonly limit?: number | undefined;
  /**
   * keyset 游标：只返回严格位于该 `(created_at,id)` 之后的行（DESC 口径）。
   * `createdAtText` 保留数据库微秒精度，避免同毫秒丢行。
   */
  readonly after?: { readonly createdAtText: string; readonly id: string } | undefined;
}

/** 物品只读端口（items 模块实现）。 */
export interface LabelItemReadPort {
  /** 列出家庭内物品（含软删；按 created_at DESC,id DESC 排序）。 */
  list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
  /** 读取单个物品（含软删）。 */
  get(familyId: string, itemId: string): Promise<LabelEntityRow | null>;
  /** 在调用方事务内锁定物品行（`FOR KEY SHARE`；不存在/跨家庭返回 null）。 */
  lock(tx: SqlExecutor, familyId: string, itemId: string): Promise<LabelEntityRow | null>;
}

/** 收纳盒只读端口（spaces 模块实现）。 */
export interface LabelContainerReadPort {
  /** 列出家庭内收纳盒（含软删；按 created_at DESC,id DESC 排序）。 */
  list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
  /** 读取单个收纳盒（含软删）。 */
  get(familyId: string, containerId: string): Promise<LabelEntityRow | null>;
  /** 在调用方事务内锁定收纳盒行（`FOR KEY SHARE`；不存在/跨家庭返回 null）。 */
  lock(tx: SqlExecutor, familyId: string, containerId: string): Promise<LabelEntityRow | null>;
}

/** 家庭只读端口（authFamily 模块实现）。 */
export interface LabelFamilyReadPort {
  /** 家庭名称（meta 槽位 item=家庭名；家庭不存在返回空串）。 */
  name(familyId: string): Promise<string>;
  /** 家庭时区（IANA 名称；打印记录 today/7d 的家庭时区自然日）。 */
  timezone(familyId: string): Promise<string>;
}

/** 合并后的实体只读端口（labels 服务消费）。 */
export interface LabelEntityReadPort {
  /**
   * 列出实体（物品 ∪ 收纳盒，按 created_at DESC,id DESC 合并排序）。
   *
   * @param familyId 家庭 id。
   * @param filter 类型/房间/柜体/名称过滤。
   * @returns 实体投影列表。
   */
  list(familyId: string, filter: LabelEntityListFilter): Promise<LabelEntityRow[]>;
  /**
   * 读取实体。
   *
   * @param familyId 家庭 id。
   * @param entityType 实体类型。
   * @param entityId 实体 id。
   * @returns 投影；不存在/跨家庭 null。
   */
  get(familyId: string, entityType: LabelEntityType, entityId: string): Promise<LabelEntityRow | null>;
  /**
   * 在调用方事务内锁定实体行。
   *
   * @param tx 事务执行器（与发码/转移同一事务）。
   * @param familyId 家庭 id。
   * @param entityType 实体类型。
   * @param entityId 实体 id。
   * @returns 投影；不存在/跨家庭 null。
   */
  lock(
    tx: SqlExecutor,
    familyId: string,
    entityType: LabelEntityType,
    entityId: string,
  ): Promise<LabelEntityRow | null>;
}

/**
 * 组合物品/收纳盒端口为统一实体端口。
 *
 * @param ports 物品与收纳盒只读端口。
 * @returns 合并端口（按 created_at DESC,id DESC 归并两类型）。
 */
export function createLabelEntityReadPort(ports: {
  readonly items: LabelItemReadPort;
  readonly containers: LabelContainerReadPort;
}): LabelEntityReadPort {
  return {
    async list(familyId, filter) {
      const [items, containers] =
        filter.entityType === undefined
          ? await Promise.all([ports.items.list(familyId, filter), ports.containers.list(familyId, filter)])
          : filter.entityType === 'item'
            ? [await ports.items.list(familyId, filter), []]
            : [[], await ports.containers.list(familyId, filter)];
      const merged = [...items, ...containers].sort(compareEntityRows);
      return filter.limit === undefined ? merged : merged.slice(0, filter.limit);
    },
    async get(familyId, entityType, entityId) {
      return entityType === 'item'
        ? ports.items.get(familyId, entityId)
        : ports.containers.get(familyId, entityId);
    },
    async lock(tx, familyId, entityType, entityId) {
      return entityType === 'item'
        ? ports.items.lock(tx, familyId, entityId)
        : ports.containers.lock(tx, familyId, entityId);
    },
  };
}

/**
 * 实体排序：`created_at DESC, id DESC`（列表与游标 tiebreak 固定口径）。
 *
 * @remarks 两边都有数据库高精度文本时按 UTC 文本比较（避免 Date 毫秒截断把同毫秒不同微秒的行
 * 排错，导致 keyset 游标跳行）；否则回退 Date 毫秒比较。
 */
function compareEntityRows(left: LabelEntityRow, right: LabelEntityRow): number {
  const leftText = left.createdAtText;
  const rightText = right.createdAtText;
  if (leftText !== undefined && rightText !== undefined && leftText !== rightText) {
    return rightText < leftText ? -1 : 1;
  }
  const time = right.createdAt.getTime() - left.createdAt.getTime();
  if (time !== 0) return time;
  return right.entityId < left.entityId ? -1 : right.entityId > left.entityId ? 1 : 0;
}

/**
 * 生成位置短路径文本。
 *
 * @param row 实体投影。
 * @returns 「房间 · 柜体 · 可读位置」；没有有效放置（待归位）返回 null。
 * @remarks 物品在盒内时以盒名作为位置片段，物品/容器直接位于格位时使用 `cellLabel`；
 * 盒内物品仍要求其收纳盒锚定在格位上，否则按待归位处理。任何分支都不拼接 raw cellKey。
 */
export function locationShortOf(row: LabelEntityRow): string | null {
  if (row.cellLabel === null || row.cellLabel.length === 0) return null;
  const containerName =
    row.entityType === 'item' && row.containerName !== null && row.containerName.length > 0
      ? row.containerName
      : null;
  const place = containerName ?? row.cellLabel;
  const parts: string[] = [];
  if (row.roomName !== null && row.roomName.length > 0) parts.push(row.roomName);
  if (row.cabinetName !== null && row.cabinetName.length > 0) parts.push(row.cabinetName);
  parts.push(place);
  return parts.join(' · ');
}
