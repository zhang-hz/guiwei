/* @clay-meta
{"shape":"jar","cues":["closed","lid"],"parts":{"closed":["root.children[0]"],"lid":["root.children[1]"]}}
*/
/**
 * 形状：储物罐 jar -- 微收口罐身 + 盖 + 盖缝 + 卡扣 + 标签环带 + 圈足
 * 来源：apps/web/src/three/parametricItems.tsx `case "jar"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。罐身 Lathe 肩部微收，盖子外径略大于罐身，盖缝与卡扣在 h×0.86 附近。
 * 颜色：物品主色罐身 + shade(+0.22) 盖 + shade(-0.45) 盖缝 + shade(-0.3) 卡扣 + shade(+0.3) 标签环带（5 档）
 * 说明：识别特征是「盖缝 + 卡扣 + 环带」；罐口由盖压住，缝线与卡扣外露。
 */
import { Box, Cyl, Group, Lathe, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const r = Math.min(w, d) * 0.48;
  const lidR = r * 1.01;
  const darker = shade(color, -0.3);

  return (
    <Group>
      {/* 罐身：直壁微收肩，顶部被盖遮住 */}
      <Lathe
        points={[
          [0, 0],
          [r * 0.86, 0],
          [r * 0.96, h * 0.05],
          [r, h * 0.1],
          [r, h * 0.79],
          [r * 0.92, h * 0.85],
          [r * 0.92, h * 0.87],
          [0, h * 0.87],
        ]}
        segments={36}
        color={color}
      />
      {/* 盖：比罐身略宽的短圆柱 */}
      <Cyl
        radius={lidR}
        height={h * 0.12}
        segments={36}
        color={shade(color, 0.22)}
        position={[0, h * 0.925, 0]}
      />
      {/* 盖沿：盖子下缘的深色细环 */}
      <Cyl
        radius={lidR * 1.01}
        height={h * 0.03}
        segments={36}
        color={shade(color, -0.08)}
        position={[0, h * 0.87, 0]}
      />
      {/* 盖缝：罐身与盖之间的深色暗缝 */}
      <Cyl
        radius={lidR * 1.015}
        height={h * 0.012}
        segments={36}
        color={shade(color, -0.45)}
        position={[0, h * 0.862, 0]}
      />
      {/* 盖顶环：盖子顶面的亮色同心环 */}
      <Cyl
        radius={lidR * 0.72}
        height={h * 0.02}
        segments={36}
        color={shade(color, 0.35)}
        position={[0, h * 0.99, 0]}
      />
      {/* 卡扣 1：跨过盖缝的深色小方块（+X） */}
      <Box
        size={[w * 0.07, h * 0.055, w * 0.035]}
        radius={0.1}
        color={darker}
        position={[r * 0.92, h * 0.877, 0]}
      />
      {/* 卡扣 2：镜像（-X） */}
      <Box
        size={[w * 0.07, h * 0.055, w * 0.035]}
        radius={0.1}
        color={darker}
        position={[-r * 0.92, h * 0.877, 0]}
      />
      {/* 标签环带：罐身中段的浅色环 */}
      <Cyl
        radius={r * 1.015}
        height={h * 0.3}
        segments={36}
        color={shade(color, 0.3)}
        position={[0, h * 0.42, 0]}
      />
      {/* 标签凹槽：环带中央的深色细环 */}
      <Cyl
        radius={r * 1.025}
        height={h * 0.012}
        segments={36}
        color={shade(color, -0.2)}
        position={[0, h * 0.42, 0]}
      />
      {/* 圈足：罐底内缩的深色短环 */}
      <Cyl
        radius={r * 0.88}
        height={h * 0.03}
        segments={36}
        color={shade(color, -0.28)}
        position={[0, h * 0.015, 0]}
      />
    </Group>
  );
}
