/* @clay-meta
{"shape":"box","cues":["closed","lid"],"parts":{"closed":["root.children[0]"],"lid":["root.children[1]"]}}
*/
/**
 * 形状：收纳盒 box -- 盒体 + 盒盖 + 盖沿阴影缝 + 半埋标签 + 4 条角棱 + 顶面提手
 * 来源：apps/web/src/three/parametricItems.tsx `case "box"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。盒体 0.96×外廓、盖高 0.16h；角棱外缘落在 ±0.5w/±0.5d，
 *       提手脚落在 h，三轴贴合目标。
 * 颜色：物品主色盒体 + shade(+0.2) 盒盖 + shade(-0.5) 盖缝/提手槽 + shade(+0.3) 角棱 + shade(-0.3) 标签（5 档）
 * 说明：标签是带边框的半埋面板（不凸出超过 0.2cm），角棱与盖缝补足「收纳盒」的结构细节。
 */
import { Box, Group, shade, type RecipeProps } from "@guiwei/clay-kit";

const CORNERS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const bodyH = h * 0.82;
  const lidH = h * 0.16;
  const rim = 0.2;
  const labelY = h * 0.44;

  return (
    <Group>
      {/* 盒体：四周内缩 2%，让盒盖外沿露出 */}
      <Box
        size={[w * 0.96, bodyH, d * 0.96]}
        radius={1.2}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 盒盖：整幅外廓，顶面到 0.97h，给提手留出高度 */}
      <Box
        size={[w, lidH, d]}
        radius={1}
        color={shade(color, 0.2)}
        position={[0, h - lidH / 2 - h * 0.03, 0]}
      />
      {/* 盖缝：盒体与盒盖之间的深色暗缝 */}
      <Box
        size={[w * 0.99, h * 0.012, d * 0.99]}
        radius={0.06}
        color={shade(color, -0.5)}
        position={[0, h * 0.83, 0]}
      />
      {/* 提手：盖顶中央的横条，顶部落在 h */}
      <Box
        size={[w * 0.22, h * 0.03, 0.6]}
        radius={0.15}
        color={shade(color, 0.32)}
        position={[0, h - h * 0.015, 0]}
      />
      {/* 提手槽：提手两侧的深色凹槽，读作可抠手的开口 */}
      <Box
        size={[w * 0.28, h * 0.012, 0.8]}
        radius={0.1}
        color={shade(color, -0.5)}
        position={[0, h - h * 0.038, 0]}
      />
      {/* 4 条角棱：竖向圆角条，外缘正好落在 w/2 与 d/2 */}
      {CORNERS.map((corner) => (
        <Box
          key={corner[0] * 2 + corner[1]}
          size={[0.4, bodyH * 0.9, 0.4]}
          radius={0.18}
          color={shade(color, 0.3)}
          position={[
            corner[0] * (w / 2 - rim),
            bodyH * 0.45,
            corner[1] * (d / 2 - rim),
          ]}
        />
      ))}
      {/* 标签边框：正面中央的浅色半埋框 */}
      <Box
        size={[w * 0.34, h * 0.24, 0.08]}
        radius={0.15}
        color={shade(color, 0.12)}
        position={[0, labelY, d * 0.48]}
      />
      {/* 标签面板：边框内的深色半埋薄片 */}
      <Box
        size={[w * 0.28, h * 0.18, 0.05]}
        radius={0.1}
        color={shade(color, -0.3)}
        position={[0, labelY, d * 0.49]}
      />
    </Group>
  );
}
