/**
 * 测试固件：手写 Clay IR 场景（用于 normalize/gates 的直接单测，不经过沙箱）。
 */
import { CLAY_KIT_VERSION, type ClayNode, type ClayPalette, type ClayScene } from '../types.js';

/** 默认 palette（与 @guiwei/clay-kit 语义色一致）。 */
export const PALETTE: ClayPalette = {
  primary: '#d8c7b2',
  secondary: '#c0b09c',
  accent: '#e0d1be',
  paper: '#f2ecdf',
  ink: '#2d3138',
  light: '#fffaf0',
  dark: '#2a2118',
  rubber: '#3b3732',
  glow: '#ffcf70',
};

/** 构造 IR 场景（默认合法底座+盖+标签）。 */
export function makeScene(root: ClayNode, palette: ClayPalette = PALETTE): ClayScene {
  return { format: 'guiwei.clay.scene', version: 2, kitVersion: CLAY_KIT_VERSION, units: 'cm', palette, root };
}

/** 几何盒（带材质）。 */
export function box(size: [number, number, number], position: [number, number, number], color: string, radius = 0.6): ClayNode {
  return {
    kind: 'box',
    size,
    radius,
    smoothness: 3,
    transform: { position },
    material: { color, roughness: 0.86, metalness: 0 },
  };
}

/** 合法场景：主体 + 盖 + 正面标签。 */
export function validScene(): ClayScene {
  return makeScene({
    kind: 'group',
    children: [
      box([18, 14, 18], [0, 7, 0], PALETTE.primary),
      box([20, 2.8, 20], [0, 15.4, 0], PALETTE.secondary),
      box([6, 1.2, 0.4], [0, 8, 9.22], PALETTE.paper),
    ],
  });
}

/** 场景构造便捷函数：以 parts 数组生成根 group。 */
export function sceneWith(parts: readonly ClayNode[]): ClayScene {
  return makeScene({ kind: 'group', children: parts });
}
