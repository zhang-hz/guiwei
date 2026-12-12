/* @clay-meta
{"shape":"bottle","cues":["closed"],"parts":{"closed":["root.children[0]"]}}
*/
/**
 * 形状：系统矿泉水瓶 water-bottle —— 圆柱瓶身 + 收口瓶肩 + 瓶颈 + 瓶盖 + 正面标签
 *
 * 定位：对应旧「矿泉水瓶」系统模型（7.2×22×7.2cm）；瓶身圆柱、瓶颈收口、旋盖、标签环。
 * 颜色：主色瓶身 + shade(+0.24) 瓶盖 + shade(-0.14) 瓶肩/束环 + shade(-0.36) 正面标签。
 * 约束：实心封口（无顶部空腔），bottle 的 closed 谓词成立；部件 5 个、全部互插无悬空。
 */
import { Box, Cyl, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h] = props.size;
  const color = props.color;
  const capColor = shade(color, 0.24);
  const shoulderColor = shade(color, -0.14);
  const labelColor = shade(color, -0.36);
  const bodyH = h * 0.62;

  return (
    <Group>
      {/* 瓶身：等径圆柱，占 62% 高度 */}
      <Cyl
        radius={w * 0.46}
        height={bodyH}
        segments={20}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 瓶肩：上小下大的圆台，收口到瓶颈 */}
      <Cyl
        radius={w * 0.46}
        radiusTop={w * 0.2}
        height={h * 0.16}
        segments={20}
        color={shoulderColor}
        position={[0, bodyH + h * 0.08, 0]}
      />
      {/* 瓶颈：细圆柱，接通肩部与瓶盖 */}
      <Cyl
        radius={w * 0.18}
        height={h * 0.1}
        segments={16}
        color={shoulderColor}
        position={[0, bodyH + h * 0.21, 0]}
      />
      {/* 瓶盖：略宽的亮色短圆柱，压住瓶颈 */}
      <Cyl
        radius={w * 0.21}
        height={h * 0.08}
        segments={16}
        color={capColor}
        position={[0, bodyH + h * 0.3, 0]}
      />
      {/* 正面标签：贴在瓶身 +Z 外侧的横向薄贴片 */}
      <Box
        size={[w * 0.62, h * 0.2, 0.4]}
        radius={0.1}
        color={labelColor}
        position={[0, bodyH * 0.52, w * 0.46]}
      />
    </Group>
  );
}
