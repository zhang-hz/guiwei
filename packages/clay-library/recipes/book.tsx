/* @clay-meta
{"shape":"book","cues":["closed","label"],"parts":{"closed":["root.children[0]"],"label":["root.children[6]"]}}
*/
/**
 * 形状：精装书 book -- 前后封面 + 书脊 + 页块 + 书脊凹槽 + 书签带 + 页口分层线
 * 来源：apps/web/src/three/parametricItems.tsx `case "book"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。h 为最小轴时按「平放」构造（封面在 ±Y、页口在 +X）；
 *       否则按「直立」构造（封面在 ±Z、页口在 +X）。页块比封面多出 0.3cm 的书口白边。
 * 颜色：物品主色封面 + shade(+0.04) 前封面 + paper 页块 + shade(-0.3) 书脊 + shade(+0.45) 书签（5 档）
 * 说明：识别特征是「硬封面 + 书脊凹槽 + 页口白边 + 书签」；页块在 +X 书口露出约 0.3cm。
 */
import { Box, Group, palette, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { paper } = palette();
  const flat = h < w * 0.5 && h < d * 0.5;
  const thickness = flat ? h : d;
  const coverT = Math.max(0.2, thickness * 0.1);
  const spineW = Math.min(0.6, w * 0.06);
  const coverW = w - 0.3;
  const coverX = -0.15;
  const pageW = w - spineW;
  const pageX = spineW / 2;
  const run = flat ? d : h;
  const darker = shade(color, -0.3);

  return (
    <Group>
      {/* 后封面：平放时在底部，直立时在背面 */}
      <Box
        size={[coverW, flat ? coverT : run, flat ? run : coverT]}
        radius={0.25}
        color={color}
        position={[coverX, flat ? coverT / 2 : run / 2, flat ? 0 : coverT / 2]}
      />
      {/* 页块：纸白厚块，夹在封面之间；+X 侧多出 0.3cm 白边 */}
      <Box
        size={[
          pageW,
          flat ? Math.max(0.2, h - coverT * 2) : h * 0.94,
          flat ? d * 0.92 : Math.max(0.2, d - coverT * 2),
        ]}
        radius={0.12}
        color={paper}
        position={[
          pageX,
          flat ? h / 2 : h / 2,
          flat ? 0 : d / 2,
        ]}
      />
      {/* 前封面：平放时在顶部，直立时在正面 */}
      <Box
        size={[coverW, flat ? coverT : run, flat ? run : coverT]}
        radius={0.25}
        color={shade(color, 0.04)}
        position={[
          coverX,
          flat ? h - coverT / 2 : run / 2,
          flat ? 0 : d - coverT / 2,
        ]}
      />
      {/* 书脊：-X 边贯通全厚 */}
      <Box
        size={[spineW, flat ? h : h, flat ? d : d]}
        radius={0.15}
        color={darker}
        position={[-w / 2 + spineW / 2, h / 2, flat ? 0 : d / 2]}
      />
      {/* 书脊凹槽 1：前封面靠近书脊的深色细条 */}
      <Box
        size={flat ? [0.2, 0.06, d * 0.82] : [0.2, h * 0.82, 0.06]}
        radius={0.04}
        color={darker}
        position={[
          -w * 0.38,
          flat ? h - 0.02 : h * 0.5,
          flat ? 0 : d - 0.03,
        ]}
      />
      {/* 书脊凹槽 2：与槽 1 平行的亮色细条，形成双线压槽 */}
      <Box
        size={flat ? [0.2, 0.06, d * 0.82] : [0.2, h * 0.82, 0.06]}
        radius={0.04}
        color={shade(color, 0.35)}
        position={[
          -w * 0.32,
          flat ? h - 0.02 : h * 0.5,
          flat ? 0 : d - 0.03,
        ]}
      />
      {/* 书签带：从封面顶部露出的一条亮色薄片 */}
      <Box
        size={flat ? [0.5, 0.05, d * 0.26] : [0.5, h * 0.06, 0.25]}
        radius={0.04}
        color={shade(color, 0.45)}
        position={[
          w * 0.1,
          flat ? h - 0.02 : h - h * 0.03,
          flat ? d * 0.3 : d * 0.45,
        ]}
      />
      {/* 页口分层线：书口白边中央的深色细线，半埋进页块 */}
      <Box
        size={[0.1, h * 0.34, d * 0.6]}
        radius={0.04}
        color={shade(paper, -0.2)}
        position={[
          w / 2,
          flat ? h / 2 : h * 0.55,
          flat ? 0 : d / 2,
        ]}
      />
    </Group>
  );
}
