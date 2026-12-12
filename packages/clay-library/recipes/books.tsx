/* @clay-meta
{"shape":"books","cues":[],"parts":{}}
*/
/**
 * 形状：一摞书 books -- 4 本错位叠放的书 + 书脊 + 页口白边 + 顶面记号
 * 来源：apps/web/src/three/parametricItems.tsx `case "books"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。每本厚 h/4，书脊沿 -X、页口在 +X；4 本各转 1–2°、错位 ±0.9cm，
 *       书块尺寸按旋转包络反推，平放/竖直堆叠尺寸都贴合目标。
 * 颜色：物品主色 + shade(+0.14/+0.28/-0.12) 逐本交替 + shade(-0.35) 书脊 + paper 页口（5 档）
 * 说明：识别特征是「多层书脊 + 多层页口白边 + 错位」，不是四块圆角板简单叠放。
 */
import { Box, Group, palette, shade, type RecipeProps } from "@guiwei/clay-kit";

const BOOK_INDEXES = [0, 1, 2, 3];
const BOOK_TURNS = [0, 0.03, -0.025, 0.02];
const BOOK_OFFSETS = [
  [0, 0],
  [0.7, -0.8],
  [-0.6, 0.9],
  [0.4, -0.5],
];
const BOOK_WH = [0, 0.14, -0.12, 0.28];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { paper } = palette();
  const bookH = h / BOOK_INDEXES.length;
  const bookW = w * 0.9;
  const bookD = d * 0.9;
  const spineW = 0.5;

  return (
    <Group>
      {BOOK_INDEXES.map((index) => {
        const turn = BOOK_TURNS[index];
        const offset = BOOK_OFFSETS[index];
        return (
          <Group
            key={index}
            position={[offset[0], bookH * (index + 0.5), offset[1]]}
            rotation={[0, turn, 0]}
          >
            {/* 书块：本层的主体 */}
            <Box
              size={[bookW, bookH, bookD]}
              radius={0.25}
              color={shade(color, BOOK_WH[index])}
            />
            {/* 书脊：-X 侧的深色竖条，每层都可见 */}
            <Box
              size={[spineW, bookH * 0.9, bookD * 0.97]}
              radius={0.1}
              color={shade(color, -0.35)}
              position={[-bookW / 2 + spineW / 2, 0, 0]}
            />
            {/* 页口：+X 侧露出的纸白细条，比书块多出约 0.3cm */}
            <Box
              size={[bookW * 0.035, bookH * 0.55, bookD * 0.86]}
              radius={0.06}
              color={paper}
              position={[bookW / 2 - bookW * 0.01, 0, 0]}
            />
          </Group>
        );
      })}
      {/* 顶面记号：最上一本书封面上的深色标题块 */}
      <Box
        size={[w * 0.28, 0.07, d * 0.14]}
        radius={0.08}
        color={shade(color, -0.3)}
        position={[0.4, h - 0.035, -d * 0.22]}
      />
      {/* 书签带：从顶层书页间露出的一条纸白细条 */}
      <Box
        size={[0.4, 0.07, d * 0.22]}
        radius={0.05}
        color={shade(paper, -0.12)}
        position={[w * 0.24, h - 0.035, d * 0.2]}
      />
    </Group>
  );
}
