/**
 * 测试固件：合法/非法 Clay Source（不进入 dist 构建，见 tsconfig exclude）。
 *
 * 约束：配方不再包含 `@clay-meta`/cue/类别头信息；身份只由节点参数表达。
 */

/** 合法配方：主体 + 盖 + 正面标签（预算内、三轴贴合 props.size、颜色层级充足）。 */
export const VALID_BOX_SOURCE = `import { Box, Group, shade, palette } from '@guiwei/clay-kit';

export default function recipe({ color, size }) {
  const [w, h, d] = size;
  return (
    <Group>
      <Box size={[w * 0.9, h * 0.7, d * 0.9]} position={[0, h * 0.35, 0]} color={color} />
      <Box size={[w, h * 0.14, d]} position={[0, h * 0.77, 0]} color={shade(color, 0.2)} />
      <Box size={[w * 0.3, h * 0.06, 0.4]} position={[0, h * 0.4, d * 0.45 + 0.02]} color={palette().paper} />
    </Group>
  );
}
`;

/** 在合法配方之前追加一行源码（用于非法 import / 语法用例）。 */
export function sourceWithImport(importLine: string): string {
  return `${importLine}\nimport { Box, Group } from '@guiwei/clay-kit';\nexport default function recipe(props) { return (<Group><Box size={[10, 10, 10]} color={props.color} /><Box size={[10, 10, 10]} position={[0, 10, 0]} color={props.color} /><Box size={[2, 2, 2]} position={[0, 5, 5]} color={props.color} /></Group>); }\n`;
}

/** 把自定义 recipe 体包装成完整 source（自动加 import）。 */
export function wrapRecipe(body: string): string {
  return `import { Box, Group, Cyl, Sphere, Lathe, Torus, Circle, Plate, Wedge, Capsule, Tube, shade, palette } from '@guiwei/clay-kit';\n${body}\n`;
}
