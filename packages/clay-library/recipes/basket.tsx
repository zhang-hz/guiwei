/* @clay-meta
{"shape":"basket","cues":["handle"],"parts":{"handle":["root.children[12]"]}}
*/
/**
 * 形状：收纳篮 basket -- 底板 + 四壁 + 口沿 + 内底 + 2 条编织箍带 + 拱形提手
 * 来源：apps/web/src/three/parametricItems.tsx `case "basket"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。壁厚固定约 0.6–1cm，四壁与口沿把 X/Z 撑到目标；
 *       提手为 XY 平面半圆环，顶部落在 h 上；两条箍带缩进并沿椭圆环包住篮身。
 * 颜色：物品主色篮壁 + shade(+0.1) 底板 + shade(+0.28) 口沿 + shade(-0.22/+0.18) 箍带 + shade(-0.5) 内底
 * 说明：开口由四壁围成、内底低于口沿；提手为拱形半环，箍带缩进篮壁。
 */
import { Box, Group, Torus, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const wallH = h * 0.66;
  const rimH = h * 0.05;
  const handleTube = w * 0.015;
  const handleR = h * 0.315 - handleTube;
  const hoopScale = d / w;
  const darker = shade(color, -0.35);

  return (
    <Group>
      {/* 底板：略小于外廓，托住四壁 */}
      <Box
        size={[w * 0.9, h * 0.05, d * 0.9]}
        radius={0.5}
        color={shade(color, 0.1)}
        position={[0, h * 0.025, 0]}
      />
      {/* 左/右壁：沿 Z 跨满，外侧落在 ±0.5w */}
      <Box
        size={[w * 0.06, wallH, d * 0.94]}
        radius={0.3}
        color={color}
        position={[w * 0.47, wallH / 2, 0]}
      />
      <Box
        size={[w * 0.06, wallH, d * 0.94]}
        radius={0.3}
        color={color}
        position={[-w * 0.47, wallH / 2, 0]}
      />
      {/* 前/后壁：沿 X 跨满，外侧落在 ±0.5d */}
      <Box
        size={[w * 0.94, wallH, d * 0.06]}
        radius={0.3}
        color={shade(color, 0.05)}
        position={[0, wallH / 2, d * 0.47]}
      />
      <Box
        size={[w * 0.94, wallH, d * 0.06]}
        radius={0.3}
        color={shade(color, 0.05)}
        position={[0, wallH / 2, -d * 0.47]}
      />
      {/* 口沿：四条压顶条，形成一圈外翻的篮口 */}
      <Box
        size={[w * 0.08, rimH, d]}
        radius={0.2}
        color={shade(color, 0.28)}
        position={[w * 0.46, wallH, 0]}
      />
      <Box
        size={[w * 0.08, rimH, d]}
        radius={0.2}
        color={shade(color, 0.28)}
        position={[-w * 0.46, wallH, 0]}
      />
      <Box
        size={[w, rimH, d * 0.08]}
        radius={0.2}
        color={shade(color, 0.2)}
        position={[0, wallH, d * 0.46]}
      />
      <Box
        size={[w, rimH, d * 0.08]}
        radius={0.2}
        color={shade(color, 0.2)}
        position={[0, wallH, -d * 0.46]}
      />
      {/* 内底：比篮口低一大截的深色面，从上方能看出空腔 */}
      <Box
        size={[w * 0.78, h * 0.02, d * 0.78]}
        radius={0.3}
        color={shade(color, -0.5)}
        position={[0, h * 0.06, 0]}
      />
      {/* 编织箍带 1：下段的深色椭圆环，缩进 0.4cm 量级 */}
      <Torus
        radius={w * 0.47}
        tube={w * 0.012}
        radialSegments={8}
        tubularSegments={40}
        color={shade(color, -0.22)}
        position={[0, h * 0.3, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[1, hoopScale, 1]}
      />
      {/* 编织箍带 2：上段的亮色椭圆环 */}
      <Torus
        radius={w * 0.47}
        tube={w * 0.012}
        radialSegments={8}
        tubularSegments={40}
        color={shade(color, 0.18)}
        position={[0, h * 0.48, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[1, hoopScale, 1]}
      />
      {/* 提手：XY 平面半圆环，两端落在篮口高度 */}
      <Torus
        radius={handleR}
        tube={handleTube}
        radialSegments={10}
        tubularSegments={36}
        arc={Math.PI}
        color={darker}
        position={[0, wallH + rimH / 2, 0]}
      />
      {/* 提手根部：两个小方块包住半环端头 */}
      <Box
        size={[w * 0.05, h * 0.04, d * 0.06]}
        radius={0.12}
        color={darker}
        position={[handleR, wallH + rimH / 2, 0]}
      />
      <Box
        size={[w * 0.05, h * 0.04, d * 0.06]}
        radius={0.12}
        color={darker}
        position={[-handleR, wallH + rimH / 2, 0]}
      />
    </Group>
  );
}
