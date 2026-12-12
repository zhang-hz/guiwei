/* @clay-meta
{"shape":"toy","cues":[],"parts":{}}
*/
/**
 * 形状：玩具车 toy -- 车身 + 车舱 + 侧窗/前窗 + 4 轮 + 轮毂 + 车灯 + 尾翼 + 保险杠
 * 来源：apps/web/src/three/parametricItems.tsx `case "toy"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。车轮半径 0.18×min(h,d)，车身/尾翼/保险杠共同撑满 w、h、d。
 * 颜色：物品主色车身 + shade(+0.18) 车舱 + shade(+0.4) 轮毂 + shade(-0.3) 保险杠 + ink 车窗 + light 车灯
 * 说明：识别特征是「四轮 + 车窗 + 车灯 + 尾翼」；车灯是半埋圆片、车窗是深色薄板，
 *       车灯是半埋圆片，车窗是深色薄板，尾翼与车舱顶面相连。
 */
import {
  Box,
  Cyl,
  Group,
  palette,
  shade,
  Wedge,
  type RecipeProps,
} from "@guiwei/clay-kit";

const SIDES = [-1, 1];
const FRONTS = [-1, 1];

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const { ink, light } = palette();
  const wheelR = Math.min(h * 0.18, d * 0.18);
  const wheelW = h * 0.12;
  const wheelY = wheelR;
  const wheelZ = d * 0.31;

  return (
    <Group>
      {/* 车身：宽扁圆角盒 */}
      <Box
        size={[w * 0.98, h * 0.32, d * 0.96]}
        radius={1}
        color={color}
        position={[0, h * 0.36, 0]}
      />
      {/* 车舱：偏后的圆角盒，顶部形成车顶 */}
      <Box
        size={[w * 0.5, h * 0.36, d * 0.7]}
        radius={0.8}
        color={shade(color, 0.18)}
        position={[-w * 0.06, h * 0.68, 0]}
      />
      {/* 侧窗：车舱两侧的深色薄板 */}
      {FRONTS.map((side) => (
        <Box
          key={side}
          size={[w * 0.36, h * 0.16, 0.06]}
          radius={0.15}
          color={ink}
          position={[-w * 0.06, h * 0.7, side * d * 0.34]}
        />
      ))}
      {/* 前窗：车舱前脸的深色薄板 */}
      <Box
        size={[0.06, h * 0.15, d * 0.5]}
        radius={0.15}
        color={ink}
        position={[w * 0.19, h * 0.71, 0]}
      />
      {/* 4 个车轮：轴沿 X，插进车身侧面 */}
      {SIDES.map((side) =>
        FRONTS.map((front) => (
          <Cyl
            key={front}
            radius={wheelR}
            height={wheelW}
            segments={16}
            color={shade(color, -0.45)}
            position={[side * w * 0.32, wheelY, front * wheelZ]}
            rotation={[0, 0, Math.PI / 2]}
          />
        )),
      )}
      {/* 4 个轮毂：车轮外侧的亮色小圆片 */}
      {SIDES.map((side) =>
        FRONTS.map((front) => (
          <Cyl
            key={front}
            radius={wheelR * 0.45}
            height={0.12}
            segments={14}
            color={shade(color, 0.4)}
            position={[
              side * (w * 0.32 + wheelW / 2 + 0.06),
              wheelY,
              front * wheelZ,
            ]}
            rotation={[0, 0, Math.PI / 2]}
          />
        )),
      )}
      {/* 车灯：车头 +X 面的两枚半埋圆片 */}
      {FRONTS.map((side) => (
        <Cyl
          key={side}
          radius={h * 0.055}
          height={0.18}
          segments={16}
          color={light}
          position={[w * 0.49, h * 0.38, side * d * 0.28]}
          rotation={[0, 0, Math.PI / 2]}
        />
      ))}
      {/* 尾翼：车尾顶部的高侧朝后楔形块 */}
      <Wedge
        size={[d * 0.5, w * 0.08]}
        height={h * 0.2}
        frontHeight={h * 0.08}
        color={shade(color, 0.1)}
        position={[-w * 0.32, h * 0.9, 0]}
        rotation={[0, Math.PI / 2, 0]}
      />
      {/* 前格栅：车头中央的深色小凸块 */}
      <Box
        size={[0.15, h * 0.1, d * 0.3]}
        radius={0.1}
        color={shade(color, -0.4)}
        position={[w * 0.49, h * 0.32, 0]}
      />
    </Group>
  );
}
