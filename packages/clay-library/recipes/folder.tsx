/* @clay-meta
{"shape":"folder","cues":["closed","label"],"parts":{"closed":["root.children[0]"],"label":["root.children[4]"]}}
*/
/**
 * 形状：文件夹 folder -- 前后封套 + 书脊 + 内页块 + 顶部标签 + 扣带
 * 来源：apps/web/src/three/parametricItems.tsx `case "folder"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。h 为最小轴时按「平放」构造：封套在 +Y/-Y，标签从 +Z 边伸出，
 *       内页在 +X 书口露出白边；否则按「直立」构造：封套在 ±Z，标签从顶边伸出。
 * 颜色：物品主色封套 + paper 内页 + shade(+0.28) 标签 + shade(-0.28) 书脊 + shade(-0.2) 扣带（5 档）
 * 说明：封套是前后两片而非一整块，内页夹在中间并从书口露出，避免了「薄板/托盘」退化。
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
  const tabLen = Math.min(3.5, (flat ? d : h) * 0.16);
  const coverRun = (flat ? d : h) - tabLen;
  const coverW = w - 0.4;
  const coverX = -0.2;
  const pageX = (spineW - 0.1) / 2;
  const pageW = w - spineW - 0.1;
  const darker = shade(color, -0.28);

  return (
    <Group>
      {/* 后封套：平放时在底部，直立时在背面 */}
      <Box
        size={[coverW, flat ? coverT : coverRun, flat ? coverRun : coverT]}
        radius={0.2}
        color={color}
        position={[
          coverX,
          flat ? coverT / 2 : coverRun / 2,
          flat ? -tabLen / 2 : coverT / 2,
        ]}
      />
      {/* 内页块：夹在两片封套之间，+X 侧比封套多出约 0.3cm */}
      <Box
        size={[pageW, flat ? Math.max(0.2, h - coverT * 2) : coverRun * 0.94, flat ? coverRun * 0.94 : Math.max(0.2, d - coverT * 2)]}
        radius={0.1}
        color={paper}
        position={[
          pageX,
          flat ? h / 2 : coverRun / 2,
          flat ? -tabLen / 2 : d / 2,
        ]}
      />
      {/* 前封套：平放时在顶部，直立时在正面 */}
      <Box
        size={[coverW, flat ? coverT : coverRun, flat ? coverRun : coverT]}
        radius={0.2}
        color={shade(color, 0.04)}
        position={[
          coverX,
          flat ? h - coverT / 2 : coverRun / 2,
          flat ? -tabLen / 2 : d - coverT / 2,
        ]}
      />
      {/* 书脊：-X 边贯通全厚 */}
      <Box
        size={[spineW, flat ? h : coverRun, flat ? coverRun : d]}
        radius={0.15}
        color={darker}
        position={[
          -w / 2 + spineW / 2,
          flat ? h / 2 : coverRun / 2,
          flat ? -tabLen / 2 : d / 2,
        ]}
      />
      {/* 标签：平放时从 +Z 边伸出，直立时从顶边伸出；比封套亮一档 */}
      <Box
        size={[w * 0.3, flat ? coverT : tabLen, flat ? tabLen : coverT * 1.2]}
        radius={0.18}
        color={shade(color, 0.28)}
        position={[
          -w * 0.2,
          flat ? h - coverT / 2 : h - tabLen / 2,
          flat ? d / 2 - tabLen / 2 : d - coverT / 2,
        ]}
      />
      {/* 扣带：横跨书口/正面的一条深色束带 */}
      <Box
        size={flat ? [0.5, h, d * 0.3] : [0.5, coverRun * 0.1, d]}
        radius={0.1}
        color={shade(color, -0.2)}
        position={[
          w / 2 - 0.25,
          flat ? h / 2 : coverRun * 0.4,
          flat ? -d * 0.15 : d / 2,
        ]}
      />
      {/* 页口分层线：书口白边中央的一条深色细线 */}
      <Box
        size={flat ? [0.1, h * 0.34, coverRun * 0.7] : [0.1, coverRun * 0.34, d * 0.6]}
        radius={0.04}
        color={shade(paper, -0.18)}
        position={[
          w / 2 - 0.05,
          flat ? h / 2 : coverRun * 0.6,
          flat ? -tabLen / 2 : d / 2,
        ]}
      />
      {/* 封面标签条：封套上的深色窄条，给正面一个记号 */}
      <Box
        size={flat ? [w * 0.22, 0.05, coverRun * 0.18] : [w * 0.22, coverRun * 0.05, 0.1]}
        radius={0.05}
        color={shade(color, -0.35)}
        position={[
          coverX,
          flat ? h - 0.02 : coverRun * 0.72,
          flat ? -d * 0.3 : d - 0.04,
        ]}
      />
    </Group>
  );
}
