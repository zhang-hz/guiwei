/**
 * `paletteRemap` 颜色重映射（features/clay）。
 *
 * 背景（04 §6.2 / CC-04）：IR 材质颜色在**编译期**由 `props.color` 经 `shade()` 派生；
 * 运行期物品可覆盖 `primaryColor`（items.overrides），但 IR 内容不可变，因此服务端随 revision
 * 下发派生元数据 `paletteRemap: [{compiledColor, kind:'primary', amount} | {kind:'semantic', key}]`：
 * - `kind='primary'` → `shade(newPrimary, amount)`（精确回代）；
 * - `kind='semantic'` → 固定语义色，不随主色改变（保留编译色）。
 *
 * 本模块只产出**渲染用 IR 副本**（深拷贝后替换 material.color），不修改入参 IR。
 * 颜色派生直接复用 `@guiwei/clay-kit#shade()`（8bit sRGB 通道插值），不再维护第二套算法。
 *
 * 边界：渲染层只接受 `#RRGGBB`；颜色名归一属于调用方（`@guiwei/shared` 的 item-color），
 * 本模块不内置颜色名表。任何非法颜色（覆盖、IR palette 或材质色）都只忽略/保持原样，
 * 不得抛错到页面。
 */

import { CLAY_DEEP, CLAY_WHITE, invertShade, shade as kitShade } from "@guiwei/clay-kit";

import type { ClayColorRemapEntry, ClayIR } from "./types";

/** 暖白混合目标（与 clay-kit 同值）。 */
export const CLAY_SHADE_WHITE = CLAY_WHITE;
/** 暖深混合目标（与 clay-kit 同值）。 */
export const CLAY_SHADE_DEEP = CLAY_DEEP;
/** 反解步进（仅供诊断显示；实际反解由 clay-kit `invertShade` 完成）。 */
export const SHADE_AMOUNT_STEP = 0.001;

/** 渲染层唯一接受的实例颜色字面量：`#RRGGBB`（大小写不敏感）。 */
const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/iu;

/**
 * 校验并归一渲染层允许的颜色字面量。
 *
 * @param value 调用方传入的颜色（可能是颜色名、CSS 函数或空值）。
 * @returns 合法时返回小写 `#rrggbb`；否则 null。
 */
function legalHex(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return HEX_COLOR_PATTERN.test(text) ? text.toLowerCase() : null;
}

/** 遍历用最小结构（IR 节点树是纯 JSON）。 */
interface TraverseNode {
  kind: string;
  transform: { position: readonly [number, number, number]; rotation: readonly [number, number, number]; scale: readonly [number, number, number] };
  material?: { color: string; [key: string]: unknown };
  children?: TraverseNode[];
}

/**
 * 向暖白（amount>0）/暖深（amount<0）混合颜色。
 *
 * @param color 基准色 `#RRGGBB`。
 * @param amount 比例 `[-1,1]`；越界由 clay-kit 抛错（不静默钳制）。
 * @returns 小写 `#rrggbb`。
 */
export const shade = kitShade;

/** remap 索引：编译色（小写）→ 条目。 */
export type ColorRemapIndex = ReadonlyMap<string, ClayColorRemapEntry>;

/** 构建 remap 索引；重复 compiledColor 时保留首条。 */
export function buildColorRemapIndex(remap: readonly ClayColorRemapEntry[] | null | undefined): ColorRemapIndex {
  const index = new Map<string, ClayColorRemapEntry>();
  for (const entry of remap ?? []) {
    const key = entry.compiledColor.toLowerCase();
    if (!index.has(key)) index.set(key, entry);
  }
  return index;
}

/**
 * 反解「主色 → 编译色」的 shade amount。
 *
 * @param compiledColor 编译后颜色。
 * @param primaryColor 编译主色。
 * @returns 精确命中时返回 4 位小数 amount；否则 null。
 */
export function inferShadeAmount(compiledColor: string, primaryColor: string): number | null {
  if (legalHex(compiledColor) === null || legalHex(primaryColor) === null) return null;
  return invertShade(compiledColor, primaryColor);
}

/**
 * 计算单个材质颜色在新主色下的颜色（纯函数）。
 *
 * @param color 源材质颜色；非 `#RRGGBB` 时原样返回，不参与派生。
 * @param options remap 索引、新主色（必须为合法 hex）与编译主色。
 * @returns 小写 `#rrggbb`；无法安全派生时返回原色（小写）或原值。
 */
export function mapColor(
  color: string,
  options: {
    readonly remapIndex: ColorRemapIndex;
    readonly newPrimary: string;
    readonly compilePrimary: string;
  },
): string {
  // 渲染层对任何非法颜色只忽略、不抛错：IR 内颜色异常时保持原样，由校验层显式报告。
  if (legalHex(color) === null) return color;
  const newPrimary = legalHex(options.newPrimary);
  const compilePrimary = legalHex(options.compilePrimary);
  if (newPrimary === null || compilePrimary === null) return color.toLowerCase();
  const entry = options.remapIndex.get(color.toLowerCase());
  if (entry !== undefined) {
    if (entry.kind === "primary") {
      const amount = typeof entry.amount === "number" && Number.isFinite(entry.amount) ? entry.amount : 0;
      return shade(newPrimary, amount);
    }
    return color.toLowerCase();
  }
  const amount = inferShadeAmount(color, compilePrimary);
  return amount === null ? color.toLowerCase() : shade(newPrimary, amount);
}

/** 渲染用 IR 构建结果。 */
export interface RemappedIr {
  /** 渲染用 IR 副本（入参 IR 未被修改）。 */
  readonly ir: ClayIR;
  /** 是否发生颜色替换。 */
  readonly changed: boolean;
  /** 实际使用的新主色。 */
  readonly primaryColor: string;
}

function remapNode(node: TraverseNode, mapColorFor: (color: string) => string, counter: { changed: boolean }): void {
  if (node.kind === "group") {
    for (const child of node.children ?? []) remapNode(child, mapColorFor, counter);
    return;
  }
  if (node.material !== undefined) {
    const before = node.material.color;
    const next = mapColorFor(before);
    if (next !== before.toLowerCase()) {
      node.material.color = next;
      counter.changed = true;
    }
  }
}

/**
 * 应用 `paletteRemap` 与主色覆盖，返回**渲染用 IR 副本**（不改原 IR）。
 *
 * 渲染层只接受 `#RRGGBB`：颜色名/CSS 函数等非法覆盖被当作“无覆盖”忽略，返回原 IR
 * 且 `changed=false`，绝不调用 `shade()` 抛错；色名解析属于调用方职责。
 *
 * @param ir 原始 IR（不可变）。
 * @param options paletteRemap / primaryColor / compileColor（缺省取 `ir.palette.primary`）。
 */
export function applyPaletteRemap(
  ir: ClayIR,
  options: {
    readonly paletteRemap?: readonly ClayColorRemapEntry[] | null;
    readonly primaryColor?: string | null;
    readonly compileColor?: string | null;
  } = {},
): RemappedIr {
  const palettePrimary = legalHex(ir.palette.primary);
  const hasPrimaryOverride =
    typeof options.primaryColor === "string" && options.primaryColor.trim().length > 0;
  const overridePrimary = legalHex(options.primaryColor);
  if (hasPrimaryOverride && overridePrimary === null) {
    // 调用方传入了颜色名等非法值：忽略覆盖，保留模型自带配色。
    return {
      ir,
      changed: false,
      primaryColor: palettePrimary ?? ir.palette.primary.toLowerCase(),
    };
  }
  const primaryColor = overridePrimary ?? palettePrimary;
  if (primaryColor === null) {
    // IR 自身 palette 非法：不抛错，也不改写 IR；由 IR 校验层显式报告。
    return { ir, changed: false, primaryColor: ir.palette.primary.toLowerCase() };
  }
  const compileColor = legalHex(options.compileColor) ?? palettePrimary ?? primaryColor;
  const remapIndex = buildColorRemapIndex(options.paletteRemap);
  if (primaryColor === compileColor && remapIndex.size === 0) {
    return { ir, changed: false, primaryColor };
  }
  const clone = JSON.parse(JSON.stringify(ir)) as ClayIR;
  const counter = { changed: false };
  remapNode(
    clone.root as unknown as TraverseNode,
    (color) => mapColor(color, { remapIndex, newPrimary: primaryColor, compilePrimary: compileColor }),
    counter,
  );
  const next: ClayIR = { ...clone, palette: { ...clone.palette, primary: primaryColor } };
  return { ir: next, changed: counter.changed, primaryColor };
}

/** 深拷贝 IR（测试/离线缓存用）。 */
export function cloneClayIr(ir: ClayIR): ClayIR {
  return JSON.parse(JSON.stringify(ir)) as ClayIR;
}
