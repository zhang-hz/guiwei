/**
 * 柜子结构迁移摘要的视图模型。
 *
 * 权威依据：`04-interaction-spec.md` §2.9——编辑已有柜子保存后展示
 * 「N 件物品已重新归位 · M 件进入待归位」+「去待归位处理」；不自动塞进第一个格位。
 *
 * 契约现状（`shared/schemas/cabinets.ts` `StructureApplyResponse.migration`）：
 * 只有格位保留/新增/移除、进入待归位的物品/收纳盒数与报告修订号，
 * **没有「重新归位物品数」字段**。因此这里做能力检测：
 * - 若契约（或未来版本）提供 `itemsRelocated` / `relocatedItems` / `rehomedItems`，
 *   显示完整「N 件物品已重新归位」；
 * - 否则使用降级文案「保留格位里的物品仍在原位」，不伪造件数。
 */
import { StructureApplyResponse } from "@guiwei/shared";
import type { StructureApplyResponse as StructureApplyResponseDto } from "@guiwei/shared";

/** 可能承载「重新归位物品数」的字段名（按优先级检测）。 */
export const RELOCATED_ITEM_FIELDS = [
  "itemsRelocated",
  "relocatedItems",
  "rehomedItems",
] as const;

/** 从迁移报告里读取重新归位物品数；缺失/非数字返回 null。 */
export function detectRelocatedItemCount(migration: unknown): number | null {
  if (!migration || typeof migration !== "object") return null;
  for (const field of RELOCATED_ITEM_FIELDS) {
    const value = (migration as Record<string, unknown>)[field];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

/** 当前共享契约是否声明了「重新归位物品数」字段（构建期能力检测）。 */
export function supportsRelocatedItemCount(): boolean {
  const shape = StructureApplyResponse.shape.migration.shape as Record<string, unknown>;
  return RELOCATED_ITEM_FIELDS.some((field) => field in shape);
}

/** 一个统计行的展示口径。 */
export interface CabinetMigrationStat {
  key: "kept" | "added" | "removed" | "containers";
  label: string;
  value: number;
}

/** 迁移摘要视图。 */
export interface CabinetMigrationView {
  /** 重新归位物品数；契约为空时为 null（降级）。 */
  relocatedItemCount: number | null;
  movedToInbox: number;
  containersMovedToInbox: number;
  /** 需要去待归位处理的条目数（物品 + 收纳盒）。 */
  inboxTotal: number;
  headline: string;
  /** 格位变化统计；只展示真实存在于契约里的字段。 */
  stats: CabinetMigrationStat[];
  /** 降级说明；有完整件数时为 null。 */
  degradedNote: string | null;
  /** 结构软约束提示（去重后的中文文案）；无提示为空数组。 */
  warnings: string[];
}

/**
 * 结构警告去重为可读文案。
 *
 * 同一格位/同一规则可能产生重复提示，按服务端文案去重并保持首次出现顺序；
 * 空白文案直接丢弃（正确性由共享 schema 保证，这里只做展示收敛）。
 */
function migrationWarnings(
  warnings: StructureApplyResponseDto["migration"]["warnings"],
): string[] {
  const unique = new Set<string>();
  for (const warning of warnings) {
    const text = warning.message.trim();
    if (text.length > 0) unique.add(text);
  }
  return [...unique];
}

/** 把 `StructureApplyResponse.migration` 映射为 Sheet 可读文案。 */
export function cabinetMigrationView(
  migration: StructureApplyResponseDto["migration"],
): CabinetMigrationView {
  const relocatedItemCount = detectRelocatedItemCount(migration);
  const movedToInbox = migration.movedToInbox;
  const containersMovedToInbox = migration.containersMovedToInbox;

  const headline =
    relocatedItemCount !== null
      ? `${relocatedItemCount} 件物品已重新归位 · ${movedToInbox} 件进入待归位`
      : movedToInbox > 0
        ? `结构已更新 · ${movedToInbox} 件进入待归位`
        : "结构已更新 · 物品保持原位";

  const stats: CabinetMigrationStat[] = [
    { key: "kept", label: "保留格位", value: migration.kept },
    { key: "added", label: "新增格位", value: migration.added },
    { key: "removed", label: "移除格位", value: migration.removed },
  ];
  if (containersMovedToInbox > 0) {
    stats.push({
      key: "containers",
      label: "收纳盒进入待归位",
      value: containersMovedToInbox,
    });
  }

  return {
    relocatedItemCount,
    movedToInbox,
    containersMovedToInbox,
    inboxTotal: movedToInbox + containersMovedToInbox,
    headline,
    stats,
    degradedNote:
      relocatedItemCount === null
        ? "保留格位里的物品仍在原位。"
        : null,
    warnings: migrationWarnings(migration.warnings),
  };
}
