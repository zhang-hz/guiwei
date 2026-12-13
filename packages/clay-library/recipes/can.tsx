/* @clay-meta
{"shape":"can","cues":["closed"],"parts":{"closed":["root.children[0]"]}}
*/
/**
 * 形状：易拉罐 can -- 直筒罐身 + 顶部收口 + 罐盖 + 拉环 + 标签环带
 * 来源：apps/web/src/three/parametricItems.tsx `case "can"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。罐身半径 0.48×min(w,d)，顶部收口到 0.84r；拉环与盖面补齐到 h。
 * 颜色：物品主色罐身 + shade(+0.12) 收口 + shade(+0.3) 标签环带 + shade(-0.28) 底沿 + shade(-0.35) 拉环
 * 说明：识别特征是「直筒 + 顶部收口 + 拉环」；标签是环带而不是外凸平板。
 */
import { Circle, Cyl, Group, Torus, shade, type RecipeProps } from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const r = Math.min(w, d) * 0.48;
  const bandR = r * 0.98;
  const darker = shade(color, -0.28);

  return (
    <Group>
      {/* 罐身：直筒圆柱，底部略收 */}
      <Cyl
        radius={r}
        radiusTop={r}
        height={h * 0.78}
        segments={36}
        color={color}
        position={[0, h * 0.44, 0]}
      />
      {/* 底沿：比罐身略窄的深色环，让罐底有收口 */}
      <Cyl
        radius={r * 0.9}
        height={h * 0.04}
        segments={36}
        color={darker}
        position={[0, h * 0.02, 0]}
      />
      {/* 顶部收口：圆台，从罐身半径收到 0.84r */}
      <Cyl
        radius={r}
        radiusTop={r * 0.84}
        height={h * 0.12}
        segments={36}
        color={shade(color, 0.12)}
        position={[0, h * 0.89, 0]}
      />
      {/* 罐盖：收口顶面的亮色薄圆片 */}
      <Cyl
        radius={r * 0.84}
        height={h * 0.035}
        segments={36}
        color={shade(color, 0.2)}
        position={[0, h * 0.965, 0]}
      />
      {/* 拉环：盖面上的水平小环 */}
      <Torus
        radius={r * 0.22}
        tube={h * 0.008}
        radialSegments={8}
        tubularSegments={28}
        color={darker}
        position={[r * 0.12, h * 0.99, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 拉环孔：盖面上的深色小圆片 */}
      <Circle
        radius={r * 0.09}
        segments={20}
        color={shade(color, -0.4)}
        position={[-r * 0.16, h * 0.995, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      />
      {/* 标签环带：罐身中段的亮色环，覆盖 0.34h */}
      <Cyl
        radius={bandR}
        height={h * 0.34}
        segments={36}
        color={shade(color, 0.3)}
        position={[0, h * 0.45, 0]}
      />
      {/* 标签上沿：深色细环 */}
      <Cyl
        radius={bandR * 1.005}
        height={h * 0.018}
        segments={36}
        color={shade(color, -0.24)}
        position={[0, h * 0.62, 0]}
      />
      {/* 标签下沿：深色细环 */}
      <Cyl
        radius={bandR * 1.005}
        height={h * 0.018}
        segments={36}
        color={shade(color, -0.24)}
        position={[0, h * 0.28, 0]}
      />
    </Group>
  );
}
