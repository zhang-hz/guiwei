/* @clay-meta
{"shape":"dish","cues":[],"parts":{}}
*/
/**
 * 形状：浅盘 dish -- 回转碗体（含内凹面）+ 圈足 + 外圈色带 + 双耳
 * 来源：apps/web/src/three/parametricItems.tsx `case "dish"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。口半径 0.44×min(w,d)，双耳把 X/Z 撑到 0.98×目标；
 *       盘深随 h 变化（h=4 时约 3.9cm），剖面形成真实内腔。
 * 颜色：物品主色碗体 + shade(+0.2) 外圈色带 + shade(-0.28) 圈足 + shade(+0.38) 口沿（4 档）
 * 说明：Lathe 剖面「外壁上升—口沿—内壁下降—内底」形成内腔；双耳向外伸出，不被盘壁遮挡。
 */
import { Cyl, Group, Lathe, shade, Torus, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const rOuter = Math.min(w, d) * 0.47;
  const earR = Math.min(w, d) * 0.045;
  const earTube = Math.min(w, d) * 0.012;
  const earX = w / 2 - earR - earTube;
  const bandR = rOuter * 1.02;
  const darker = shade(color, -0.28);

  return (
    <Group>
      {/* 碗体：外壁→口沿→内壁→内底，首尾半径 0 封口 */}
      <Lathe
        points={[
          [0, h * 0.02],
          [rOuter * 0.55, 0],
          [rOuter * 0.88, h * 0.06],
          [rOuter, h * 0.52],
          [rOuter * 0.99, h * 0.9],
          [rOuter * 0.9, h * 1.0],
          [rOuter * 0.8, h * 0.86],
          [rOuter * 0.5, h * 0.26],
          [0, h * 0.19],
        ]}
        segments={36}
        color={color}
      />
      {/* 圈足圆环：盘底的一圈深色接触面 */}
      <Torus
        radius={rOuter * 0.52}
        tube={h * 0.02}
        radialSegments={8}
        tubularSegments={32}
        color={darker}
        position={[0, h * 0.025, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 圈足底盘：圆环中间的薄片，避免从底部直接看穿 */}
      <Cyl
        radius={rOuter * 0.48}
        height={h * 0.03}
        segments={28}
        color={shade(color, -0.16)}
        position={[0, h * 0.02, 0]}
      />
      {/* 外圈色带：贴在碗壁外侧的浅色环带，给素色盘面加第二层明度 */}
      <Cyl
        radius={bandR}
        height={h * 0.16}
        segments={36}
        color={shade(color, 0.2)}
        position={[0, h * 0.36, 0]}
      />
      {/* 口沿环：盘口内侧的亮色细环，强化「这里是开口」 */}
      <Torus
        radius={rOuter * 0.9}
        tube={h * 0.015}
        radialSegments={8}
        tubularSegments={36}
        color={shade(color, 0.38)}
        position={[0, h * 0.93, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 内底：碗内可见的小圆面，颜色更深以表现凹陷深度 */}
      <Cyl
        radius={rOuter * 0.26}
        height={h * 0.02}
        segments={28}
        color={shade(color, -0.22)}
        position={[0, h * 0.2, 0]}
      />
      {/* 右耳：向外鼓出的半环，弧顶朝 +X */}
      <Torus
        radius={earR}
        tube={earTube}
        radialSegments={8}
        tubularSegments={24}
        arc={Math.PI}
        color={shade(color, -0.18)}
        position={[earX, h * 0.55, 0]}
        rotation={[0, 0, -Math.PI / 2]}
      />
      {/* 左耳：镜像 */}
      <Torus
        radius={earR}
        tube={earTube}
        radialSegments={8}
        tubularSegments={24}
        arc={Math.PI}
        color={shade(color, -0.18)}
        position={[-earX, h * 0.55, 0]}
        rotation={[0, 0, Math.PI / 2]}
      />
    </Group>
  );
}
