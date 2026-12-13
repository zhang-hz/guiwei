/**
 * 结构迁移的格位差集（纯函数部分）。
 *
 * 职责：比较两次结构生成的格位 key 集合，给出保留、新增与移除的 key，供 `POST /structure/validate`
 * 的预检、`PUT /structure` 的事务迁移与迁移报告使用；迁移执行的事务编排属于服务端 service。
 *
 * 权威文档：`docs/architecture/backend/placement-and-capacity.md` §7（validate → apply）、
 * `docs/architecture/implementation/data-and-api.md` §7.4（StructureValidateResponse / StructureApplyResponse）。
 *
 * 约束：保留 key 的物品仍在原格；被移除格位上的物品与顶层容器进入待归位（由服务端事务执行）；
 * 差集按 key 计算，不依赖数组顺序；输出数组稳定排序，保证跨端与测试可复现。
 */

/** 参与迁移比较的最小格位引用；只需要稳定 key，不关心坐标与容量。 */
export interface StructureCellRef {
  /** 全局唯一格位 key。 */
  readonly key: string;
}

/** 结构迁移差集；`kept + removed` 恰为旧集合，`kept + added` 恰为新集合。 */
export interface StructureCellDiff {
  /** 两次结构都存在的格位 key（升序）。 */
  readonly kept: readonly string[];
  /** 新结构新增的格位 key（升序）。 */
  readonly added: readonly string[];
  /** 新结构移除的格位 key（升序）。 */
  readonly removed: readonly string[];
}

/**
 * 计算旧/新结构之间的格位差集。
 *
 * @param oldCells 旧结构生成的格位（或当前物化格位）。
 * @param newCells 新结构生成的格位。
 * @returns 保留/新增/移除的格位 key 集合，均按字典序升序排列。
 * @remarks 不变量：`len(kept) + len(removed) === len(oldCells)`、
 * `len(kept) + len(added) === len(newCells)`；被移除格位上的物品进入待归位，
 * 因此迁移前后物品总数守恒由服务端事务断言。a→b→a 往返后仍存在的 key 会再次出现在 `kept`。
 */
export function diffStructureCells(
  oldCells: readonly StructureCellRef[],
  newCells: readonly StructureCellRef[],
): StructureCellDiff {
  const oldKeys = new Set(oldCells.map((cell) => cell.key));
  const newKeys = new Set(newCells.map((cell) => cell.key));

  const kept: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];

  for (const key of newKeys) {
    if (oldKeys.has(key)) {
      kept.push(key);
    } else {
      added.push(key);
    }
  }
  for (const key of oldKeys) {
    if (!newKeys.has(key)) {
      removed.push(key);
    }
  }

  kept.sort();
  added.sort();
  removed.sort();
  return { kept, added, removed };
}
