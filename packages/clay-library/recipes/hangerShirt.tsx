/* @clay-meta
{"shape":"hangerShirt","cues":["handle"],"parts":{"handle":["root.children[0]"]}}
*/
/**
 * 形状：挂衣衬衫 hangerShirt -- 挂钩 + 挂杆 + 衬衫主体 + 两只袖子 + 领口 + 门襟 + 纽扣
 * 来源：apps/web/src/three/parametricItems.tsx `case "hangerShirt"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。挂钩顶端落在 h，衬衫下摆落在地面；肩部挂杆与挂钩用短柱连接，
 *       袖口/肩夹把宽度撑到 w，前后厚度收在 d 内。
 * 颜色：物品主色衬衫 + shade(-0.06) 袖子 + shade(+0.18) 袖口 + shade(-0.28) 领口/门襟 + shade(+0.45) 纽扣（5 档）
 * 说明：识别结构是「钩—杆—衬衫—袖—领—纽扣」；挂钩与挂杆连续、领口是 V 形两片而不是悬空小环。
 */
import { Box, Cyl, Group, shade, Torus, type RecipeProps } from "@guiwei/clay-kit";

const SIDES = [-1, 1];
const BUTTON_HEIGHTS = [0.58, 0.44, 0.3];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const hookR = w * 0.05;
  const hookTube = w * 0.012;
  const hookY = h - hookR - hookTube;
  const barY = h * 0.9;
  const shirtTop = h * 0.86;
  const bodyH = shirtTop;
  const darker = shade(color, -0.28);

  return (
    <Group>
      {/* 挂钩：竖直平面内的 1.25π 圆弧，顶端落在 h */}
      <Torus
        radius={hookR}
        tube={hookTube}
        radialSegments={8}
        tubularSegments={28}
        arc={Math.PI * 1.25}
        color={shade(color, -0.4)}
        position={[0, hookY, 0]}
      />
      {/* 钩杆：从挂杆中心伸到钩底 */}
      <Cyl
        radius={Math.min(w, d) * 0.012}
        height={hookY - barY}
        segments={12}
        color={shade(color, -0.4)}
        position={[0, (hookY + barY) / 2, 0]}
      />
      {/* 挂杆：沿 X 的横杆，两端收在肩线内 */}
      <Cyl
        radius={Math.min(w, d) * 0.014}
        height={w * 0.46}
        segments={12}
        color={shade(color, -0.34)}
        position={[0, barY, 0]}
        rotation={[0, 0, Math.PI / 2]}
      />
      {/* 衬衫主体：从地面到肩线的竖向圆角盒 */}
      <Box
        size={[w * 0.5, bodyH, d * 0.94]}
        radius={0.8}
        color={color}
        position={[0, bodyH / 2, 0]}
      />
      {/* 两袖：从肩线垂下的长条，向两侧微张 */}
      {SIDES.map((side) => (
        <Box
          key={side}
          size={[w * 0.2, h * 0.5, d * 0.92]}
          radius={0.6}
          color={shade(color, -0.06)}
          position={[side * w * 0.35, h * 0.61, 0]}
          rotation={[0, 0, -side * 0.07]}
        />
      ))}
      {/* 袖口：袖底的包边 */}
      {SIDES.map((side) => (
        <Box
          key={side}
          size={[w * 0.19, h * 0.035, d * 0.88]}
          radius={0.2}
          color={shade(color, 0.18)}
          position={[side * w * 0.38, h * 0.39, 0]}
        />
      ))}
      {/* 领口：两片 V 形领片，压在衬衫肩线前方 */}
      {SIDES.map((side) => (
        <Box
          key={side}
          size={[w * 0.16, h * 0.02, 0.25]}
          radius={0.08}
          color={darker}
          position={[side * w * 0.1, h * 0.84, d * 0.46]}
          rotation={[0, 0, side * 0.32]}
        />
      ))}
      {/* 门襟：正面中央的深色竖条 */}
      <Box
        size={[w * 0.03, h * 0.5, 0.18]}
        radius={0.06}
        color={darker}
        position={[0, h * 0.42, d * 0.47]}
      />
      {/* 3 粒纽扣：沿门襟等距排列，轴朝 +Z */}
      {BUTTON_HEIGHTS.map((ratio) => (
        <Cyl
          key={ratio}
          radius={Math.min(w * 0.012, 0.5)}
          height={0.14}
          segments={16}
          color={shade(color, 0.45)}
          position={[0, h * ratio, d * 0.475]}
          rotation={[Math.PI / 2, 0, 0]}
        />
      ))}
      {/* 下摆包边：衬衫底部的深色薄条 */}
      <Box
        size={[w * 0.5, h * 0.025, d * 0.96]}
        radius={0.2}
        color={shade(color, -0.22)}
        position={[0, h * 0.0125, 0]}
      />
      {/* 肩夹：挂在挂杆两端的两个小方块，把整体宽度撑到 w */}
      {SIDES.map((side) => (
        <Box
          key={side}
          size={[w * 0.05, h * 0.03, d * 0.2]}
          radius={0.1}
          color={shade(color, -0.34)}
          position={[side * w * 0.475, h * 0.855, 0]}
        />
      ))}
    </Group>
  );
}
