/* @clay-meta
{"shape":"box","cues":["closed","lid"],"parts":{"closed":["root.children[0]"],"lid":["root.children[1]"]}}
*/
/**
 * 形状：系统收纳盒 storage-box —— 盒身 + 盖 + 双侧面提手 + 正面标签
 *
 * 定位：对应旧「家庭收纳盒」系统模型（24×12×16cm）；保留「可收纳、带盖、正面可识别」语义。
 * 颜色：主色盒身 + shade(+0.22) 盖 + shade(-0.18) 提手 + shade(-0.36) 正面标签。
 * 约束：实心盒体 + 盖，closed/lid 谓词成立；提手与盒身外壁互插、无悬空；部件 5 个。
 */
import { Box, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

const SIDES = [-1, 1];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const lighter = shade(color, 0.22);
  const handleColor = shade(color, -0.18);
  const darker = shade(color, -0.36);
  const bodyH = h * 0.78;

  return (
    <Group>
      {/* 盒身：略内缩的圆角盒体 */}
      <Box
        size={[w * 0.94, bodyH, d * 0.94]}
        radius={Math.min(w, h, d) * 0.09}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 盒盖：整幅略亮盖板，外露盖沿压住盒口 */}
      <Box
        size={[w, h * 0.17, d]}
        radius={Math.min(w, d) * 0.07}
        color={lighter}
        position={[0, bodyH + h * 0.015, 0]}
      />
      {/* 左右侧面提手：竖向外贴块，半嵌进盒身侧壁 */}
      {SIDES.map((side) => (
        <Box
          size={[0.9, h * 0.26, d * 0.22]}
          radius={0.25}
          color={handleColor}
          position={[side * w * 0.48, bodyH * 0.62, 0]}
        />
      ))}
      {/* 正面标签：横向色块，贴在 +Z 面外侧 */}
      <Box
        size={[w * 0.36, h * 0.2, 0.5]}
        radius={0.1}
        color={darker}
        position={[0, bodyH * 0.5, d * 0.48]}
      />
    </Group>
  );
}
