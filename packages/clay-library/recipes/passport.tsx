/* @clay-meta
{"shape":"passport","cues":["closed","label"],"parts":{"closed":["root.children[0]"],"label":["root.children[5]"]}}
*/
/**
 * 形状：护照 passport -- 前后封皮 + 书脊 + 纸页块 + 封面徽记 + 压印线
 * 来源：apps/web/src/three/parametricItems.tsx `case "passport"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。h 为最小轴时按「平放」构造（封面在 +Y 顶面）；
 *       否则按「直立」构造（封面在 +Z 正面）。两种朝向下页块都在书口露出白边。
 * 颜色：物品主色封皮 + paper 页块 + shade(-0.3) 书脊/压印线 + shade(+0.55) 徽记（3 档以上）
 * 说明：封皮由前后两块薄板组成，页块夹在中间；书脊沿 -X 贯通全厚，是「册子」的识别件。
 */
import {
  Box,
  Cyl,
  Group,
  palette,
  shade,
  type RecipeProps,
} from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { paper } = palette();
  const flat = h < w * 0.5 && h < d * 0.5;
  const thickness = flat ? h : d;
  const coverT = Math.max(0.2, thickness * 0.12);
  const pageT = Math.max(0.2, thickness - coverT * 2);
  const spineW = Math.min(0.6, w * 0.06);
  const coverW = w - 0.3;
  const coverX = -0.15;
  const pageW = w - spineW;
  const pageX = spineW / 2;
  const emblemR = (flat ? Math.min(w, d) : Math.min(w, h)) * 0.09;
  const emblemY = flat ? h * 0.66 : h * 0.64;
  const emblemZ = flat ? -d * 0.05 : 0;
  const darker = shade(color, -0.3);
  const lighter = shade(color, 0.55);

  return (
    <Group>
      {/* 后封皮：整幅薄板，压在底部/背面 */}
      <Box
        size={[coverW, flat ? coverT : h, flat ? d : coverT]}
        radius={0.2}
        color={color}
        position={[coverX, flat ? coverT / 2 : h / 2, flat ? 0 : coverT / 2]}
      />
      {/* 页块：纸白薄块，夹在两块封皮之间；+X 侧比封皮多出 0.3cm 形成书口白边 */}
      <Box
        size={[pageW, flat ? pageT : h * 0.94, flat ? d * 0.94 : pageT]}
        radius={0.12}
        color={paper}
        position={[pageX, h / 2, flat ? 0 : d / 2]}
      />
      {/* 前封皮：与后封皮同尺寸，压在顶部/正面 */}
      <Box
        size={[coverW, flat ? coverT : h, flat ? d : coverT]}
        radius={0.2}
        color={shade(color, 0.04)}
        position={[
          coverX,
          flat ? h - coverT / 2 : h / 2,
          flat ? 0 : d - coverT / 2,
        ]}
      />
      {/* 书脊：沿 -X 边贯通全厚的深色条 */}
      <Box
        size={[spineW, h, d]}
        radius={0.18}
        color={darker}
        position={[-w / 2 + spineW / 2, h / 2, flat ? 0 : d / 2]}
      />
      {/* 徽记底盘：略大半埋的深色圆片，给徽记留一圈压印边 */}
      <Cyl
        radius={emblemR * 1.28}
        height={0.1}
        segments={28}
        color={shade(color, -0.18)}
        position={[
          0,
          flat ? h - 0.04 : emblemY,
          flat ? emblemZ : d - 0.05,
        ]}
        rotation={flat ? [0, 0, 0] : [Math.PI / 2, 0, 0]}
      />
      {/* 徽记：浅色薄圆片；平放时法线 +Y，直立时法线 +Z */}
      <Cyl
        radius={emblemR}
        height={0.12}
        segments={28}
        color={lighter}
        roughness={0.5}
        position={[
          0,
          flat ? h - 0.02 : emblemY,
          flat ? emblemZ : d - 0.02,
        ]}
        rotation={flat ? [0, 0, 0] : [Math.PI / 2, 0, 0]}
      />
      {/* 压印线 1：徽记下方的深色细条 */}
      <Box
        size={[w * 0.34, 0.07, 0.12]}
        radius={0.05}
        color={darker}
        position={[
          0,
          flat ? h - 0.01 : h * 0.38,
          flat ? -d * 0.2 : d - 0.02,
        ]}
      />
      {/* 压印线 2：与线 1 平行，形成「证件封面」的版面 */}
      <Box
        size={[w * 0.34, 0.07, 0.12]}
        radius={0.05}
        color={darker}
        position={[
          0,
          flat ? h - 0.01 : h * 0.33,
          flat ? -d * 0.26 : d - 0.02,
        ]}
      />
    </Group>
  );
}
