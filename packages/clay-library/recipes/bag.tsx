/* @clay-meta
{"shape":"bag","cues":["handle","closed"],"parts":{"handle":["root.children[8]"],"closed":["root.children[0]"]}}
*/
/**
 * 形状：手提袋 bag -- 包体 + 侧围 + 上沿开口 + 翻盖 + 竖直半环提手 + 锁扣
 * 来源：apps/web/src/three/parametricItems.tsx `case "bag"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。包体高 0.7h，提手为 XY 平面半圆环、两端插进包体顶部；
 *       提手顶部按 0.98h+0.02w 收口，包体/侧围/锁扣共同撑满三轴。
 * 颜色：物品主色包体 + shade(+0.18) 翻盖 + shade(-0.14) 侧围 + shade(-0.3) 提手 + shade(+0.45) 锁扣（5 档）
 * 说明：提手是竖直半环（开口朝下），包口有深色内衬与两侧口沿；读法是「袋体 + 提手 + 前翻盖」。
 */
import { Box, Group, Torus, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const bodyH = h * 0.7;
  const bodyD = d * 0.94;
  const handleR = h * 0.3;
  const handleTube = w * 0.02;
  const handleY = bodyH - h * 0.02;
  const darker = shade(color, -0.3);

  return (
    <Group>
      {/* 包体：竖向圆角盒 */}
      <Box
        size={[w * 0.9, bodyH, bodyD]}
        radius={1.2}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 侧围：左右各一块薄板，把宽度撑到 w 并形成缝线 */}
      <Box
        size={[w * 0.04, bodyH * 0.82, bodyD * 0.9]}
        radius={0.4}
        color={shade(color, -0.14)}
        position={[w * 0.48, bodyH * 0.44, 0]}
      />
      <Box
        size={[w * 0.04, bodyH * 0.82, bodyD * 0.9]}
        radius={0.4}
        color={shade(color, -0.14)}
        position={[-w * 0.48, bodyH * 0.44, 0]}
      />
      {/* 底部包边：包体下缘的深色薄条 */}
      <Box
        size={[w * 0.88, h * 0.035, bodyD * 0.98]}
        radius={0.3}
        color={shade(color, -0.24)}
        position={[0, h * 0.018, 0]}
      />
      {/* 开口内衬：顶面向下凹陷的深色面，是「袋口」而不是实心盖 */}
      <Box
        size={[w * 0.7, h * 0.035, bodyD * 0.58]}
        radius={0.3}
        color={shade(color, -0.5)}
        position={[0, bodyH - h * 0.015, -d * 0.1]}
      />
      {/* 口沿左右：把开口夹在中间的亮色窄条 */}
      <Box
        size={[w * 0.035, h * 0.03, bodyD * 0.58]}
        radius={0.12}
        color={shade(color, 0.12)}
        position={[w * 0.36, bodyH, -d * 0.1]}
      />
      <Box
        size={[w * 0.035, h * 0.03, bodyD * 0.58]}
        radius={0.12}
        color={shade(color, 0.12)}
        position={[-w * 0.36, bodyH, -d * 0.1]}
      />
      {/* 翻盖：盖住前半袋口，并给锁扣提供安装面 */}
      <Box
        size={[w * 0.86, h * 0.15, bodyD * 0.52]}
        radius={0.8}
        color={shade(color, 0.18)}
        position={[0, bodyH - h * 0.05, d * 0.24]}
      />
      {/* 提手：XY 平面半圆环，两端落在包体顶部内侧 */}
      <Torus
        radius={handleR}
        tube={handleTube}
        radialSegments={10}
        tubularSegments={32}
        arc={Math.PI}
        color={darker}
        position={[0, handleY, 0]}
      />
      {/* 锁扣：翻盖正面的浅色半埋方片 */}
      <Box
        size={[w * 0.1, h * 0.06, 0.3]}
        radius={0.12}
        color={shade(color, 0.45)}
        position={[0, bodyH - h * 0.09, d * 0.49]}
      />
      {/* 提手根部：两个深色小方块，遮住半环端头与包体的接缝 */}
      <Box
        size={[w * 0.04, h * 0.05, 0.5]}
        radius={0.12}
        color={darker}
        position={[handleR, bodyH - h * 0.02, 0]}
      />
      <Box
        size={[w * 0.04, h * 0.05, 0.5]}
        radius={0.12}
        color={darker}
        position={[-handleR, bodyH - h * 0.02, 0]}
      />
    </Group>
  );
}
