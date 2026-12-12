/**
 * 物品包装计量链草稿：外/内/基础单位 + 换算系数 + 计量基准。
 *
 * 边界：
 * - 草稿保存字符串，保留用户输入半成品；提交前统一解析校验。
 * - 全空表示「未设置包装」；清空提交 `packaging: null`（显式清空服务端字段）。
 * - 单位 ≤10 字符；1 外 = N 内、1 内 = N 基础，N 为 1–10000 整数；level ∈ outer/inner/base。
 */
import type { UnitChain } from "@guiwei/shared";

/** 计量基准层。 */
export type PackagingLevel = UnitChain["level"];

/** 包装草稿（全部为字符串，便于保留输入过程）。 */
export interface PackagingDraft {
  outer: string;
  inner: string;
  base: string;
  perOuter: string;
  perInner: string;
  level: PackagingLevel | "";
}

/** 单位长度上限（与契约一致）。 */
export const PACKAGING_UNIT_MAX = 10;
/** 换算系数范围（1–10000 整数）。 */
export const PACKAGING_FACTOR_MIN = 1;
export const PACKAGING_FACTOR_MAX = 10_000;

/** 空草稿（未设置包装）。 */
export const EMPTY_PACKAGING_DRAFT: PackagingDraft = {
  outer: "",
  inner: "",
  base: "",
  perOuter: "",
  perInner: "",
  level: "",
};

/** 从服务端 UnitChain 回填草稿；null → 空草稿。 */
export function packagingDraftFromItem(packaging: UnitChain | null | undefined): PackagingDraft {
  if (!packaging) return { ...EMPTY_PACKAGING_DRAFT };
  return {
    outer: packaging.outer,
    inner: packaging.inner,
    base: packaging.base,
    perOuter: String(packaging.perOuter),
    perInner: String(packaging.perInner),
    level: packaging.level,
  };
}

/** 草稿是否完全为空（视为「未设置包装」）。 */
export function isPackagingDraftEmpty(draft: PackagingDraft): boolean {
  return (
    draft.outer.trim() === "" &&
    draft.inner.trim() === "" &&
    draft.base.trim() === "" &&
    draft.perOuter.trim() === "" &&
    draft.perInner.trim() === "" &&
    draft.level === ""
  );
}

export type ParsePackagingResult =
  | { ok: true; value: UnitChain | null }
  | { ok: false; error: string };

/** 解析草稿：全空 → null；部分填写/非法值 → 可读错误。 */
export function parsePackagingDraft(draft: PackagingDraft): ParsePackagingResult {
  if (isPackagingDraftEmpty(draft)) return { ok: true, value: null };
  const outer = draft.outer.trim();
  const inner = draft.inner.trim();
  const base = draft.base.trim();
  if (!outer || !inner || !base) {
    return { ok: false, error: "包装单位需同时填写外包装、内包装与基础单位" };
  }
  for (const [label, value] of [
    ["外包装单位", outer],
    ["内包装单位", inner],
    ["基础单位", base],
  ] as const) {
    if ([...value].length > PACKAGING_UNIT_MAX) {
      return { ok: false, error: `${label}最多 ${PACKAGING_UNIT_MAX} 个字符` };
    }
  }
  const factor = (raw: string, label: string): number | { error: string } => {
    const trimmed = raw.trim();
    if (!/^\d+$/u.test(trimmed)) return { error: `${label}需为 1–10000 的整数` };
    const value = Number(trimmed);
    if (value < PACKAGING_FACTOR_MIN || value > PACKAGING_FACTOR_MAX) {
      return { error: `${label}需在 ${PACKAGING_FACTOR_MIN}–${PACKAGING_FACTOR_MAX} 之间` };
    }
    return value;
  };
  const perOuter = factor(draft.perOuter, "1 外包装包含的内包装数量");
  if (typeof perOuter !== "number") return { ok: false, error: perOuter.error };
  const perInner = factor(draft.perInner, "1 内包装包含的基础单位数量");
  if (typeof perInner !== "number") return { ok: false, error: perInner.error };
  if (draft.level !== "outer" && draft.level !== "inner" && draft.level !== "base") {
    return { ok: false, error: "计量基准需选择外包装 / 内包装 / 基础单位" };
  }
  return { ok: true, value: { outer, inner, base, perOuter, perInner, level: draft.level } };
}

/** 稳定比较两条计量链是否相同（null 与 undefined 归一）。 */
export function packagingEquals(a: UnitChain | null | undefined, b: UnitChain | null | undefined): boolean {
  const left = a ?? null;
  const right = b ?? null;
  if (left === null || right === null) return left === right;
  return (
    left.outer === right.outer &&
    left.inner === right.inner &&
    left.base === right.base &&
    left.perOuter === right.perOuter &&
    left.perInner === right.perInner &&
    left.level === right.level
  );
}
