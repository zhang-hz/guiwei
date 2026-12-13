/* @clay-meta
{"shape":"camera","cues":["label"],"parts":{"label":["root.children[9]"]}}
*/
/**
 * 形状：相机 camera -- 机身 + 取景凸台 + 镜头筒 + 镜圈 + 镜片 + 快门 + 闪光窗 + 背带耳
 * 来源：apps/web/src/three/parametricItems.tsx `case "camera"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。机身厚度 0.7d 位于后端，镜头筒向 +Z 伸出到 d/2；
 *       镜片前移到筒口之外，保证不被镜筒包住。
 * 颜色：物品主色机身 + shade(+0.1/+0.18) 凸台与手柄 + shade(-0.4) 内圈 + ink 镜片 + light 闪光窗（5 档）
 * 说明：识别特征是「机身 + 前伸镜头筒 + 深色镜片 + 快门/闪光窗」；镜片与镜圈都在筒口前侧。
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

const SIDES = [-1, 1];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { ink, light } = palette();
  const bodyD = d * 0.7;
  const bodyZ = -d * 0.15;
  const barrelR = Math.min(h * 0.2, w * 0.15);
  const barrelZ = d * 0.35;
  const lensZ = d * 0.5;

  return (
    <Group>
      {/* 机身：扁圆角盒，后移给镜头留出前伸空间 */}
      <Box
        size={[w, h * 0.72, bodyD]}
        radius={0.8}
        color={shade(color, 0.04)}
        position={[0, h * 0.36, bodyZ]}
      />
      {/* 取景凸台：机身顶部左侧的凸起 */}
      <Box
        size={[w * 0.3, h * 0.24, d * 0.5]}
        radius={0.4}
        color={shade(color, 0.1)}
        position={[-w * 0.18, h * 0.84, bodyZ]}
      />
      {/* 模式转盘：凸台顶面的小圆柱，顶部到 h */}
      <Cyl
        radius={h * 0.07}
        height={h * 0.06}
        segments={20}
        color={shade(color, 0.35)}
        position={[-w * 0.18, h * 0.97, bodyZ]}
      />
      {/* 快门钮：机身顶部右侧的小凸块 */}
      <Box
        size={[w * 0.08, h * 0.05, d * 0.06]}
        radius={0.1}
        color={shade(color, 0.4)}
        position={[w * 0.3, h * 0.745, bodyZ]}
      />
      {/* 手柄：机身右侧的竖向凸起 */}
      <Box
        size={[w * 0.1, h * 0.45, d * 0.3]}
        radius={0.4}
        color={shade(color, 0.16)}
        position={[w * 0.44, h * 0.3, -d * 0.1]}
      />
      {/* 镜头筒：轴沿 Z，从机身前面伸到 z≈0.5d */}
      <Cyl
        radius={barrelR}
        height={d * 0.3}
        segments={32}
        color={shade(color, 0.06)}
        position={[w * 0.06, h * 0.4, barrelZ]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 镜圈：筒口的亮色圆环 */}
      <Torus
        radius={barrelR * 0.86}
        tube={h * 0.025}
        radialSegments={8}
        tubularSegments={36}
        color={shade(color, 0.3)}
        position={[w * 0.06, h * 0.4, d * 0.49]}
      />
      {/* 内圈：镜片外圈的深色环，压出镜头深度 */}
      <Torus
        radius={barrelR * 0.56}
        tube={h * 0.02}
        radialSegments={8}
        tubularSegments={32}
        color={shade(color, -0.4)}
        position={[w * 0.06, h * 0.4, lensZ]}
      />
      {/* 镜片：近黑圆片，放在筒口前侧，不被筒体包住 */}
      <Circle
        radius={barrelR * 0.62}
        segments={32}
        color={ink}
        roughness={0.35}
        position={[w * 0.06, h * 0.4, lensZ + 0.01]}
      />
      {/* 闪光窗：凸台前脸的暖白圆片 */}
      <Circle
        radius={h * 0.045}
        segments={20}
        color={light}
        emissive={light}
        emissiveIntensity={0.12}
        position={[-w * 0.18, h * 0.84, bodyZ + d * 0.251]}
      />
      {/* 背带耳：机身两侧的小圆柱 */}
      {SIDES.map((side) => (
        <Cyl
          key={side}
          radius={0.28}
          height={0.5}
          segments={12}
          color={shade(color, -0.3)}
          position={[side * w * 0.47, h * 0.55, bodyZ]}
          rotation={[0, 0, Math.PI / 2]}
        />
      ))}
    </Group>
  );
}
