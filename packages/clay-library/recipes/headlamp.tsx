/* @clay-meta
{"shape":"headlamp","cues":["closed","label"],"parts":{"closed":["root.children[2]"],"label":["root.children[5]"]}}
*/
/**
 * 形状：头灯 headlamp -- 椭圆头带环 + 灯体 + 镜筒 + 镜圈 + 发光镜片 + 顶部按键
 * 来源：apps/web/src/three/parametricItems.tsx `case "headlamp"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。头带由水平椭圆 Torus 表达，X 向铺满 w、Z 向收缩到 0.9d；
 *       灯体挂在头带前段，镜筒朝 +Z 伸出，整体包围盒对齐 w×h×d。
 * 颜色：物品主色灯体 + shade(-0.25) 头带 + shade(+0.1) 镜筒 + shade(+0.45) 按键 + glow 镜片
 * 说明：头带、灯体、镜片是三段识别结构；四视图头带不断裂、镜片不被镜筒吞掉。
 */
import {
  Box,
  Circle,
  Cyl,
  Group,
  palette,
  shade,
  Torus,
  type RecipeProps,
} from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { glow } = palette();
  const bandTube = Math.min(w, h, d) * 0.045;
  const bandR = w / 2 - bandTube;
  const bandScale = d * 0.45 / (bandR + bandTube);
  const bandY = h * 0.4;
  const bodyH = h * 0.82;
  const bodyY = h * 0.48;
  const barrelR = Math.min(h * 0.19, w * 0.19);
  const darker = shade(color, -0.25);
  const lighter = shade(color, 0.1);

  return (
    <Group>
      {/* 头带：水平椭圆环，绕 X 转到 XZ 平面；Y 向只留管径，Z 向压到 0.9d */}
      <Torus
        radius={bandR}
        tube={bandTube}
        radialSegments={10}
        tubularSegments={40}
        color={darker}
        position={[0, bandY, -d * 0.05]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[1, bandScale, 1]}
      />
      {/* 电池盒：扣在头带后段，给头灯提供「后重前灯」的轮廓 */}
      <Box
        size={[w * 0.22, h * 0.3, d * 0.18]}
        radius={0.4}
        color={shade(color, 0.15)}
        position={[0, bandY, -d * 0.38]}
      />
      {/* 灯体：竖向圆角盒，高度接近整体，前脸留给镜筒 */}
      <Box
        size={[w * 0.46, bodyH, d * 0.24]}
        radius={0.8}
        color={color}
        position={[0, bodyY, d * 0.3]}
      />
      {/* 镜筒：朝 +Z 的短圆柱，从灯体前脸伸出 */}
      <Cyl
        radius={barrelR}
        height={d * 0.1}
        segments={28}
        color={lighter}
        position={[0, bodyY, d * 0.44]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 镜圈：镜筒口外圈，压住镜片边缘 */}
      <Torus
        radius={barrelR * 0.82}
        tube={h * 0.025}
        radialSegments={8}
        tubularSegments={32}
        color={shade(color, -0.35)}
        position={[0, bodyY, d * 0.48]}
      />
      {/* 镜片：自发光圆片，放在镜圈内侧、略前于筒口 */}
      <Circle
        radius={barrelR * 0.62}
        segments={28}
        color={shade(glow, 0.5)}
        emissive={glow}
        emissiveIntensity={0.35}
        roughness={0.4}
        position={[0, bodyY, d * 0.495]}
      />
      {/* 顶部按键：灯体顶面的深色小凸块 */}
      <Box
        size={[w * 0.12, h * 0.06, d * 0.08]}
        radius={0.15}
        color={shade(color, 0.45)}
        position={[0, bodyY + bodyH / 2 + h * 0.02, d * 0.28]}
      />
      {/* 顶部支架：把头带与灯体在顶面连成一体 */}
      <Box
        size={[w * 0.08, h * 0.12, d * 0.12]}
        radius={0.15}
        color={darker}
        position={[0, h * 0.94, d * 0.2]}
      />
      {/* 底部托架：灯体下缘与头带之间的连接块 */}
      <Box
        size={[w * 0.06, h * 0.06, d * 0.1]}
        radius={0.12}
        color={darker}
        position={[0, h * 0.04, d * 0.22]}
      />
      {/* 两侧连接块：头带前段与灯体侧面的过渡 */}
      <Box
        size={[w * 0.3, h * 0.12, d * 0.14]}
        radius={0.15}
        color={darker}
        position={[w * 0.3, bandY, d * 0.2]}
      />
      <Box
        size={[w * 0.3, h * 0.12, d * 0.14]}
        radius={0.15}
        color={darker}
        position={[-w * 0.3, bandY, d * 0.2]}
      />
      {/* 后部卡扣：头带背面的调节扣 */}
      <Box
        size={[w * 0.1, h * 0.1, 0.24]}
        radius={0.15}
        color={shade(color, -0.4)}
        position={[0, bandY, -d * 0.46]}
      />
    </Group>
  );
}
