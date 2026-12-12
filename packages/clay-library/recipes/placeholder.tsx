/* @clay-meta
{"shape":"box","cues":["closed","lid"],"parts":{"closed":["root.children[0]"],"lid":["root.children[1]"]}}
*/
/**
 * 形状：系统占位模型 placeholder —— 中性陶土小方块（盒身 + 盖 + 正面标签 + 顶钮）
 *
 * 定位：回退链最底层的「未知物品」占位模型；友好、可辨认、明确是占位，不冒充具体物品。
 * 尺寸：10×6×10cm（04 章 §9 占位语义）；主色取暖奶油陶土。
 * 颜色：主色盒身 + shade(+0.22) 盖 + shade(-0.36) 正面标签/顶钮（2 级明度，ΔL≥0.14）。
 * 约束：盒身/盖为实心，closed 谓词成立；盖覆盖 ≥70% 平面，lid 谓词成立；无悬空/薄片部件。
 */
import { Box, Cyl, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const lighter = shade(color, 0.22);
  const darker = shade(color, -0.36);
  const bodyH = h * 0.8;

  return (
    <Group>
      {/* 盒身：略内缩的圆角方块，坐在 y=0 */}
      <Box
        size={[w * 0.96, bodyH, d * 0.96]}
        radius={Math.min(w, d) * 0.1}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 盒盖：整幅略亮盖板，压住盒口并外露盖沿 */}
      <Box
        size={[w, h * 0.16, d]}
        radius={Math.min(w, d) * 0.08}
        color={lighter}
        position={[0, bodyH + h * 0.02, 0]}
      />
      {/* 正面标签：占位标识色块，贴在 +Z 面外侧 */}
      <Box
        size={[w * 0.34, h * 0.2, 0.5]}
        radius={0.1}
        color={darker}
        position={[0, bodyH * 0.52, d * 0.49]}
      />
      {/* 顶钮：友好小圆钮，明确「待识别」的可点击/可替换感 */}
      <Cyl
        radius={w * 0.07}
        height={h * 0.08}
        color={darker}
        position={[0, h * 0.99, 0]}
      />
    </Group>
  );
}
