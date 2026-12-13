/* @clay-meta
{"shape":"battery","cues":["closed","label"],"parts":{"closed":["root.children[0]"],"label":["root.children[5]"]}}
*/
/**
 * 形状：电池 battery -- 回转体电芯 + 正极凸钮 + 负极环 + 中段标签环带
 * 来源：apps/web/src/three/parametricItems.tsx `case "battery"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。以最长轴为电芯长度轴：h 最长时直立（1.5V 圆柱电池的常见姿态），
 *       w 最长时绕 Z 转 90° 横放；截面按另两轴做椭圆缩放，避免「方盒电池」的形状词错误。
 * 颜色：物品主色电芯 + shade(-0.25/-0.4) 负极端 + shade(+0.28) 标签环带 + shade(+0.45) 凸钮
 * 说明：识别特征是「圆柱 + 一端凸钮 + 中段环带」；标签使用环带而不是外凸平板。
 */
import { Cyl, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const horizontal = w > h && w >= d;
  const depthAxis = !horizontal && d > h && d > w;
  const length = horizontal ? w : depthAxis ? d : h;
  const crossA = horizontal ? h : w;
  const crossB = horizontal ? d : depthAxis ? h : d;
  const radius = crossA * 0.49;
  const crossScale = crossB / crossA;
  const rotation = horizontal
    ? ([0, 0, Math.PI / 2] as const)
    : depthAxis
      ? ([-Math.PI / 2, 0, 0] as const)
      : ([0, 0, 0] as const);
  const bodyColor = color;

  return (
    <Group rotation={rotation} scale={[1, 1, crossScale]}>
      {/* 电芯主体：占据 0.86 长度，截面比极端盖略窄 */}
      <Cyl
        radius={radius * 0.96}
        height={length * 0.86}
        segments={28}
        color={bodyColor}
        position={[0, length * 0.45, 0]}
      />
      {/* 负极端面：底部深色短圆柱 */}
      <Cyl
        radius={radius * 0.92}
        height={length * 0.04}
        segments={28}
        color={shade(color, -0.25)}
        position={[0, length * 0.02, 0]}
      />
      {/* 负极环：紧贴端面的深色细环，区分正负方向 */}
      <Cyl
        radius={radius * 0.98}
        height={length * 0.03}
        segments={28}
        color={shade(color, -0.4)}
        position={[0, length * 0.055, 0]}
      />
      {/* 正极端盖：顶部提亮的短圆柱 */}
      <Cyl
        radius={radius * 0.92}
        height={length * 0.08}
        segments={28}
        color={shade(color, 0.28)}
        position={[0, length * 0.9, 0]}
      />
      {/* 正极凸钮：最顶端的小圆柱，是「电池」的关键识别件 */}
      <Cyl
        radius={radius * 0.32}
        height={length * 0.06}
        segments={20}
        color={shade(color, 0.45)}
        position={[0, length * 0.97, 0]}
      />
      {/* 标签环带：包住中段 0.42 长度，比电芯外扩 2% */}
      <Cyl
        radius={radius * 0.98}
        height={length * 0.42}
        segments={28}
        color={shade(color, 0.28)}
        position={[0, length * 0.42, 0]}
      />
      {/* 标签上/下沿：两条深色细环，避免环带看起来像另一段圆柱 */}
      <Cyl
        radius={radius * 0.99}
        height={length * 0.015}
        segments={28}
        color={shade(color, -0.3)}
        position={[0, length * 0.21, 0]}
      />
      <Cyl
        radius={radius * 0.99}
        height={length * 0.015}
        segments={28}
        color={shade(color, -0.3)}
        position={[0, length * 0.63, 0]}
      />
      {/* 标签中线：一条更深的窄环，补足环带细节 */}
      <Cyl
        radius={radius * 0.99}
        height={length * 0.012}
        segments={28}
        color={shade(color, 0.05)}
        position={[0, length * 0.42, 0]}
      />
    </Group>
  );
}
