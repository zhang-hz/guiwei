/* @clay-meta
{"shape":"thermos","cues":["closed","lid"],"parts":{"closed":["root.children[0]"],"lid":["root.children[1]"]}}
*/
/**
 * 形状：保温杯 thermos -- 回转杯身 + 内凹杯盖 + 盖缝 + 防滑束带 + 提环
 * 来源：apps/web/src/three/parametricItems.tsx `case "thermos"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。杯身到 0.82h，杯盖 Lathe 内含 0.1h 深的凹面，盖顶落在 h；
 *       提环是 +X 侧的竖直小环，外缘收在 w/2 内。
 * 颜色：物品主色杯身 + shade(-0.14) 盖缝 + shade(+0.24) 盖 + shade(-0.22) 防滑带 + shade(-0.35) 提环（5 档）
 * 说明：识别特征是「杯盖凹面 + 防滑带 + 提环」；不是普通瓶子加顶环。
 */
import { Box, Cyl, Group, Lathe, shade, Torus, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const r = Math.min(w, d) * 0.475;
  const darker = shade(color, -0.35);
  const handleR = r * 0.2;
  const handleX = w / 2 - handleR - h * 0.012;

  return (
    <Group>
      {/* 杯身：平底、直壁、肩部略收 */}
      <Lathe
        points={[
          [0, 0],
          [r * 0.86, 0],
          [r * 0.96, h * 0.04],
          [r, h * 0.09],
          [r, h * 0.68],
          [r * 0.94, h * 0.75],
          [r * 0.9, h * 0.82],
          [0, h * 0.82],
        ]}
        segments={36}
        color={color}
      />
      {/* 杯盖：杯形 Lathe，顶面向下凹 0.1h */}
      <Lathe
        points={[
          [0, 0],
          [r * 0.9, 0],
          [r * 0.95, h * 0.02],
          [r * 0.95, h * 0.18],
          [r * 0.82, h * 0.19],
          [r * 0.78, h * 0.1],
          [r * 0.4, h * 0.08],
          [0, h * 0.08],
        ]}
        segments={36}
        color={shade(color, 0.24)}
        position={[0, h * 0.81, 0]}
      />
      {/* 盖缝：杯身与盖之间的深色细环 */}
      <Cyl
        radius={r * 0.93}
        height={h * 0.012}
        segments={36}
        color={shade(color, -0.14)}
        position={[0, h * 0.815, 0]}
      />
      {/* 防滑束带：杯身下段的深色环 */}
      <Cyl
        radius={r * 1.03}
        height={h * 0.15}
        segments={36}
        color={shade(color, -0.22)}
        position={[0, h * 0.28, 0]}
      />
      {/* 束带上沿：亮色细环 */}
      <Cyl
        radius={r * 1.045}
        height={h * 0.012}
        segments={36}
        color={shade(color, 0.1)}
        position={[0, h * 0.355, 0]}
      />
      {/* 束带下沿：深色细环 */}
      <Cyl
        radius={r * 1.045}
        height={h * 0.012}
        segments={36}
        color={darker}
        position={[0, h * 0.205, 0]}
      />
      {/* 杯底环：底部的深色接触环 */}
      <Cyl
        radius={r * 0.88}
        height={h * 0.025}
        segments={36}
        color={shade(color, -0.3)}
        position={[0, h * 0.0125, 0]}
      />
      {/* 提环：+X 侧竖直圆环，从盖侧伸出 */}
      <Torus
        radius={handleR}
        tube={h * 0.012}
        radialSegments={8}
        tubularSegments={28}
        color={darker}
        position={[handleX, h * 0.9, 0]}
      />
      {/* 提环底座：把提环与杯盖连起来的小方块 */}
      <Box
        size={[w * 0.06, h * 0.05, w * 0.05]}
        radius={0.1}
        color={darker}
        position={[r * 0.88, h * 0.9, 0]}
      />
    </Group>
  );
}
