/**
 * Clay Kit 颜色语义：`shade()` 与 `palette()` 的精确实现。
 *
 * 职责：提供配方唯一合法的调色手段（禁止 hex 字面量），保证服务端目录资产与客户端/物品覆盖色同源；
 * 同时为编译器提供 `setActiveRecipeColor`（`palette()` 无参调用取当前配方色）与
 * `invertShade`（重着色 provenance `paletteRemap` 的解析辅助）。
 *
 * 权威文档：`docs/progress/ai-clay-codegen/full-design/04-data-contracts.md` §4.4、
 * `full-design/07-generation-ai.md` §（kit 契约）；原型语义：`.dsh-stratch/clay-codegen/proto/clay-kit.mjs`。
 *
 * 语义定稿：
 * - 颜色解析为 sRGB 8bit 通道；`shade` 在 sRGB 通道上向暖白 `#fffaf0`（amount>0）或暖深 `#2a2118`
 *   （amount<0）做**线性插值**，不换色相；`amount ∈ [-1, 1]`，越界/非法色抛错。
 * - `palette(color?)` 返回 9 色：primary=物品色；secondary=shade(primary,-0.14)；accent=shade(primary,+0.2)；
 *   paper/ink/light/dark/rubber/glow 为固定语义色（light=#fffaf0 而非 shade(+0.2) 的旧原型行为）。
 * - 输出一律小写 `#rrggbb`；无副作用（除编译器注入的当前配方色上下文）。
 */
import type { ClayPalette, ClaySemanticPalette, HexColor } from './types.js';

/** 暖白混合目标。 */
export const CLAY_WHITE: HexColor = '#fffaf0';

/** 暖深混合目标。 */
export const CLAY_DEEP: HexColor = '#2a2118';

/** 固定语义色（不随物品色变化）。 */
export const CLAY_SEMANTIC_COLORS: Readonly<ClaySemanticPalette> = Object.freeze({
  paper: '#f2ecdf',
  ink: '#2d3138',
  light: CLAY_WHITE,
  dark: CLAY_DEEP,
  rubber: '#3b3732',
  glow: '#ffcf70',
});

/** shade 允许的 amount 范围。 */
const MAX_AMOUNT = 1;

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/u;

/** 颜色错误（`path` 供编译器映射 issue）。 */
export class ClayColorError extends Error {
  /** 出错的调用路径（如 `shade.amount`）。 */
  public readonly path: string;

  public constructor(path: string, message: string) {
    super(message);
    this.name = 'ClayColorError';
    this.path = path;
  }
}

/** 解析后的 RGB 通道。 */
type Rgb = readonly [number, number, number];

/** 解析 `#rrggbb`；非法时抛 {@link ClayColorError}。 */
function parseHex(color: string, path: string): Rgb {
  if (typeof color !== 'string' || !HEX_PATTERN.test(color)) {
    throw new ClayColorError(path, `颜色必须是 #RRGGBB：${String(color)}`);
  }
  return [
    Number.parseInt(color.slice(1, 3), 16),
    Number.parseInt(color.slice(3, 5), 16),
    Number.parseInt(color.slice(5, 7), 16),
  ];
}

/** RGB 通道格式化为小写 `#rrggbb`（四舍五入并钳制 0–255）。 */
function formatHex(rgb: Rgb): HexColor {
  const hex = rgb
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, '0'))
    .join('');
  return `#${hex}`;
}

/** 校验并归一化颜色字面量（大小写不敏感；输出小写）。 */
export function normalizeColor(color: string, path = 'color'): HexColor {
  return formatHex(parseHex(color, path));
}

/** 两色的 sRGB 通道线性插值。 */
function mix(base: Rgb, target: Rgb, ratio: number): Rgb {
  return [
    base[0] + (target[0] - base[0]) * ratio,
    base[1] + (target[1] - base[1]) * ratio,
    base[2] + (target[2] - base[2]) * ratio,
  ];
}

/**
 * 向暖白/暖深混合（不换色相）。
 *
 * @param color 基色 `#rrggbb`（大小写不敏感）。
 * @param amount 混合比例 `[-1, 1]`；>0 向 {@link CLAY_WHITE}，<0 向 {@link CLAY_DEEP}。
 * @returns 小写 `#rrggbb`。
 * @throws {@link ClayColorError} 颜色非法或 amount 越界/非有限数。
 */
export function shade(color: string, amount: number): HexColor {
  const base = parseHex(color, 'shade.color');
  if (typeof amount !== 'number' || !Number.isFinite(amount) || Math.abs(amount) > MAX_AMOUNT) {
    throw new ClayColorError('shade.amount', `amount 必须是 [-1, 1] 内的有限数字：${String(amount)}`);
  }
  const target = parseHex(amount >= 0 ? CLAY_WHITE : CLAY_DEEP, 'shade.target');
  return formatHex(mix(base, target, Math.abs(amount)));
}

/**
 * 反解 `shade(base, amount) === color` 的 amount；用于编译器生成 `paletteRemap`。
 *
 * @param color 目标色（通常来自 IR material.color）。
 * @param base 基色（通常为模型 `default_color`）。
 * @returns 命中的 amount（保留 4 位小数）；无法精确命中时返回 null。
 */
export function invertShade(color: string, base: string): number | null {
  const normalized = color.toLowerCase();
  // amount=0 是恒等映射；直接返回 0，避免 8bit 量化下「无通道变化」被误判为不可反解。
  if (normalized === base.toLowerCase()) {
    return 0;
  }
  const solve = (targetRgb: Rgb, sign: 1 | -1): number | null => {
    const baseRgb = parseHex(base, 'invertShade.base');
    const colorRgb = parseHex(color, 'invertShade.color');
    for (let index = 0; index < 3; index += 1) {
      const delta = (targetRgb[index] as number) - (baseRgb[index] as number);
      if (Math.abs(delta) < 1) {
        continue;
      }
      const ratio = ((colorRgb[index] as number) - (baseRgb[index] as number)) / delta;
      if (ratio < 0 || ratio > 1) {
        return null;
      }
      const center = Math.round(ratio * 10_000) / 10_000;
      // 8bit 量化下反解不唯一：在通道估计值附近做 4 位小数局部搜索，取精确复现者。
      for (let offset = -40; offset <= 40; offset += 1) {
        const amount = sign * (center + offset / 10_000);
        if (amount < -1 || amount > 1) {
          continue;
        }
        if (shade(base, amount) === normalized) {
          return Math.round(amount * 10_000) / 10_000;
        }
      }
    }
    return null;
  };
  try {
    const white = parseHex(CLAY_WHITE, 'invertShade.target');
    const light = solve(white, 1);
    if (light !== null) {
      return light;
    }
    const deep = parseHex(CLAY_DEEP, 'invertShade.target');
    return solve(deep, -1);
  } catch {
    return null;
  }
}

/** 编译器在求值配方前注入当前物品色，供 `palette()` 无参调用。 */
let activeRecipeColor: HexColor | null = null;

/**
 * 设置当前配方色（编译器内部使用；不要在配方代码里调用）。
 *
 * @param color 物品主色 `#rrggbb`。
 */
export function setActiveRecipeColor(color: string): void {
  activeRecipeColor = normalizeColor(color, 'setActiveRecipeColor.color');
}

/** 清除当前配方色（编译结束/异常时由编译器调用）。 */
export function clearActiveRecipeColor(): void {
  activeRecipeColor = null;
}

/**
 * 由物品颜色派生语义 palette（九色）。
 *
 * @param color 物品主色；缺省取编译器注入的当前配方色。
 * @returns 冻结的 {@link ClayPalette}。
 * @throws {@link ClayColorError} 无可用颜色或颜色非法。
 */
export function palette(color?: string): Readonly<ClayPalette> {
  const source = color ?? activeRecipeColor;
  if (source === null) {
    throw new ClayColorError(
      'palette.color',
      'palette() 需要编译器注入当前物品色：配方内请使用 props.color 或显式传参',
    );
  }
  const primary = normalizeColor(source, 'palette.color');
  return Object.freeze({
    primary,
    secondary: shade(primary, -0.14),
    accent: shade(primary, 0.2),
    ...CLAY_SEMANTIC_COLORS,
  });
}
