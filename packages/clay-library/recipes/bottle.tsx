/* @clay-meta
{"shape":"bottle","cues":["closed"],"parts":{"closed":["root.children[0]"]}}
*/
/**
 * 形状：圆肩水瓶 bottle -- 回转瓶身 + 瓶颈环 + 带齿纹的瓶盖 + 标签环带 + 圈足
 * 来源：apps/web/src/three/parametricItems.tsx `case "bottle"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。瓶身半径 0.475×min(w,d)，肩部收口到 0.46r；瓶盖到 h。
 * 颜色：物品主色瓶身 + shade(+0.18) 瓶盖 + shade(+0.32) 标签环带 + shade(-0.3) 圈足 + shade(-0.2) 标签边（5 档）
 * 说明：标签是包住瓶身的环带；瓶盖用两圈齿纹环表达防滑。
 */
import { Cyl, Group, Lathe, shade, Torus, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const r = Math.min(w, d) * 0.475;
  const bandR = r * 1.02;
  const capR = r * 0.5;

  return (
    <Group>
      {/* 瓶身：平底、直壁、圆肩收口到瓶颈 */}
      <Lathe
        points={[
          [0, 0],
          [r * 0.84, 0],
          [r * 0.95, h * 0.04],
          [r, h * 0.1],
          [r, h * 0.55],
          [r * 0.93, h * 0.68],
          [r * 0.52, h * 0.8],
          [r * 0.46, h * 0.9],
          [0, h * 0.9],
        ]}
        segments={36}
        color={color}
      />
      {/* 瓶颈环：瓶口下方的深色短环 */}
      <Cyl
        radius={r * 0.5}
        height={h * 0.02}
        segments={28}
        color={shade(color, -0.2)}
        position={[0, h * 0.9, 0]}
      />
      {/* 瓶盖：低分段圆柱产生竖向齿纹，盖顶落在 h */}
      <Cyl
        radius={capR}
        height={h * 0.1}
        segments={14}
        color={shade(color, 0.18)}
        position={[0, h * 0.95, 0]}
      />
      {/* 瓶盖齿纹 1：盖身下段的亮色细环 */}
      <Torus
        radius={capR * 1.01}
        tube={h * 0.008}
        radialSegments={6}
        tubularSegments={20}
        color={shade(color, 0.35)}
        position={[0, h * 0.925, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 瓶盖齿纹 2：盖身上段 */}
      <Torus
        radius={capR * 1.01}
        tube={h * 0.008}
        radialSegments={6}
        tubularSegments={20}
        color={shade(color, 0.35)}
        position={[0, h * 0.975, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 标签环带：瓶身中下段，比瓶身外扩 2% */}
      <Cyl
        radius={bandR}
        height={h * 0.26}
        segments={36}
        color={shade(color, 0.32)}
        position={[0, h * 0.38, 0]}
      />
      {/* 标签上沿：深色细环 */}
      <Cyl
        radius={bandR * 1.01}
        height={h * 0.01}
        segments={36}
        color={shade(color, -0.2)}
        position={[0, h * 0.51, 0]}
      />
      {/* 标签下沿：深色细环 */}
      <Cyl
        radius={bandR * 1.01}
        height={h * 0.01}
        segments={36}
        color={shade(color, -0.2)}
        position={[0, h * 0.25, 0]}
      />
      {/* 圈足：瓶底内缩的深色短环 */}
      <Cyl
        radius={r * 0.86}
        height={h * 0.025}
        segments={36}
        color={shade(color, -0.3)}
        position={[0, h * 0.0125, 0]}
      />
    </Group>
  );
}
