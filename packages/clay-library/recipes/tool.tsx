/* @clay-meta
{"shape":"tool","cues":["handle"],"parts":{"handle":["root.children[0]"]}}
*/
/**
 * 形状：螺丝刀 tool -- 十字防滑握柄 + 护手环 + 细杆 + 扁刃 + 批头
 * 来源：apps/web/src/three/parametricItems.tsx `case "tool"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。长轴沿 Y；握柄 0.36h，杆身 0.45h，工作端 0.19h。
 *       十字棱条按 w/d 分别取外缘，保证三轴包围盒贴合目标而不靠缩放掩盖。
 * 颜色：物品主色握柄 + shade(-0.15) 棱条 + shade(-0.3) 护手/底盖 + shade(+0.35) 杆与刃（4 档）
 * 说明：识别结构是「柄 / 杆 / 刃」三段；柄部十字棱条与护手环提供握持感。
 */
import { Box, Cyl, Group, shade, Torus, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const handleH = h * 0.36;
  const handleR = Math.min(w, d) * 0.36;
  const collarY = handleH + h * 0.0125;
  const shaftTop = h * 0.81;
  const darker = shade(color, -0.3);
  const lighter = shade(color, 0.35);

  return (
    <Group>
      {/* 握柄：低分段圆柱，表面保留轻微棱面 */}
      <Cyl
        radius={handleR}
        height={handleH}
        segments={10}
        color={color}
        position={[0, handleH / 2, 0]}
      />
      {/* 十字棱条：+X/-X 与 +Z/-Z 四条，给出防滑轮廓并撑满 w/d */}
      <Box
        size={[w * 0.12, handleH * 0.9, w * 0.1]}
        radius={0.12}
        color={shade(color, -0.15)}
        position={[w * 0.44, handleH * 0.5, 0]}
      />
      <Box
        size={[w * 0.12, handleH * 0.9, w * 0.1]}
        radius={0.12}
        color={shade(color, -0.15)}
        position={[-w * 0.44, handleH * 0.5, 0]}
      />
      <Box
        size={[d * 0.1, handleH * 0.9, d * 0.12]}
        radius={0.12}
        color={shade(color, -0.15)}
        position={[0, handleH * 0.5, d * 0.44]}
      />
      <Box
        size={[d * 0.1, handleH * 0.9, d * 0.12]}
        radius={0.12}
        color={shade(color, -0.15)}
        position={[0, handleH * 0.5, -d * 0.44]}
      />
      {/* 防滑环 1/2：套在握柄上段的深色细环 */}
      <Torus
        radius={handleR * 1.03}
        tube={Math.min(w, d) * 0.022}
        radialSegments={8}
        tubularSegments={28}
        color={darker}
        position={[0, handleH * 0.22, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      <Torus
        radius={handleR * 1.03}
        tube={Math.min(w, d) * 0.022}
        radialSegments={8}
        tubularSegments={28}
        color={darker}
        position={[0, handleH * 0.34, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 护手环：握柄与杆之间的深色短圆柱，明确「柄到杆」的过渡 */}
      <Cyl
        radius={Math.min(w, d) * 0.22}
        height={h * 0.025}
        segments={20}
        color={darker}
        position={[0, collarY, 0]}
      />
      {/* 杆身：细圆柱，从护手环伸到刃部 */}
      <Cyl
        radius={Math.min(w, d) * 0.065}
        height={shaftTop - handleH}
        segments={16}
        color={lighter}
        position={[0, (shaftTop + handleH) / 2, 0]}
      />
      {/* 扁刃：沿 X 展宽、沿 Z 压薄的方块 */}
      <Box
        size={[h * 0.055, h * 0.13, h * 0.014]}
        radius={0.06}
        color={shade(color, 0.2)}
        position={[0, h * 0.875, 0]}
      />
      {/* 批头：刃口前端的薄片，补齐到 h */}
      <Box
        size={[h * 0.05, h * 0.06, h * 0.01]}
        radius={0.04}
        color={shade(color, 0.15)}
        position={[0, h * 0.97, 0]}
      />
      {/* 底盖：握柄底端的深色圆片 */}
      <Cyl
        radius={handleR * 0.9}
        height={h * 0.02}
        segments={10}
        color={darker}
        position={[0, h * 0.01, 0]}
      />
    </Group>
  );
}
