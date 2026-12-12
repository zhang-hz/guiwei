/* @clay-meta
{"shape":"clothes","cues":[],"parts":{}}
*/
/**
 * 形状：折叠衣物 clothes -- 3 层错位软包 + 折缝 + 包边 + 纽扣
 * 来源：apps/web/src/three/parametricItems.tsx `case "clothes"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。三层厚度按 0.3/0.34/0.36 分配，逐层缩进并绕 Y 微转；
 *       层宽/深按旋转后包络反推，保证平放尺寸（如 30×8×24）下三轴不超差。
 * 颜色：物品主色底层 + shade(+0.18) 中层 + shade(-0.14) 顶层 + shade(-0.3) 折缝 + shade(+0.45) 纽扣（5 档）
 * 说明：识别特征是「分层 + 错位 + 折缝 + 包边」；不是三块同心薄板。
 */
import { Box, Cyl, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

const LAYER_RATIOS = [0.96, 0.94, 0.92];
const LAYER_HEIGHTS = [0.3, 0.34, 0.36];
const LAYER_WH = [0, 0.18, -0.14];
const LAYER_TURNS = [0, -0.04, 0.06];
const LAYER_OFFSETS = [
  [0, 0],
  [0.6, -0.5],
  [-0.5, 0.6],
];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const baseH = h * LAYER_HEIGHTS[0];
  const midH = h * LAYER_HEIGHTS[1];
  const topH = h * LAYER_HEIGHTS[2];
  const topD = d * LAYER_RATIOS[2];
  const seamColor = shade(color, -0.3);

  return (
    <Group>
      {/* 底层：最宽的一层，落在地面 */}
      <Box
        size={[w * LAYER_RATIOS[0], baseH, d * LAYER_RATIOS[0]]}
        radius={0.8}
        color={color}
        position={[LAYER_OFFSETS[0][0], baseH / 2, LAYER_OFFSETS[0][1]]}
      />
      {/* 中层：缩进并反向微转，露出错位折边 */}
      <Box
        size={[w * LAYER_RATIOS[1], midH, d * LAYER_RATIOS[1]]}
        radius={0.8}
        color={shade(color, LAYER_WH[1])}
        position={[LAYER_OFFSETS[1][0], baseH + midH / 2, LAYER_OFFSETS[1][1]]}
        rotation={[0, LAYER_TURNS[1], 0]}
      />
      {/* 顶层：最窄的一层，向另一侧错位 */}
      <Box
        size={[w * LAYER_RATIOS[2], topH, d * LAYER_RATIOS[2]]}
        radius={0.8}
        color={shade(color, LAYER_WH[2])}
        position={[LAYER_OFFSETS[2][0], h - topH / 2, LAYER_OFFSETS[2][1]]}
        rotation={[0, LAYER_TURNS[2], 0]}
      />
      {/* 中缝：中层前侧的深色细条，表达折叠后的接缝 */}
      <Box
        size={[w * 0.72, Math.max(0.18, h * 0.035), 0.14]}
        radius={0.05}
        color={seamColor}
        position={[0.3, baseH + midH * 0.55, d * 0.47]}
      />
      {/* 侧缝：顶层右侧的深色细条，和前缝形成两个方向的折叠暗示 */}
      <Box
        size={[0.14, Math.max(0.18, h * 0.03), d * 0.56]}
        radius={0.05}
        color={seamColor}
        position={[w * 0.46, h - topH * 0.6, 0.2]}
      />
      {/* 包边：顶层前缘的亮色薄条 */}
      <Box
        size={[w * 0.7, Math.max(0.16, h * 0.04), 0.16]}
        radius={0.06}
        color={shade(color, 0.3)}
        position={[-0.2, h - h * 0.02, topD * 0.5]}
      />
      {/* 包边 2：顶层左缘的亮色薄条 */}
      <Box
        size={[0.16, Math.max(0.16, h * 0.04), d * 0.5]}
        radius={0.06}
        color={shade(color, 0.3)}
        position={[-w * 0.4, h - h * 0.02, 0.2]}
      />
      {/* 纽扣：顶层靠近折边的小圆片 */}
      <Cyl
        radius={Math.min(w, d) * 0.012}
        height={Math.max(0.12, h * 0.02)}
        segments={16}
        color={shade(color, 0.45)}
        position={[w * 0.2, h - h * 0.005, -d * 0.18]}
      />
      {/* 衣领记号：顶层后侧的小深色块，像折叠时露出的领口 */}
      <Box
        size={[w * 0.24, Math.max(0.16, h * 0.03), d * 0.2]}
        radius={0.2}
        color={shade(color, -0.22)}
        position={[-0.4, h - h * 0.01, -d * 0.26]}
      />
    </Group>
  );
}
