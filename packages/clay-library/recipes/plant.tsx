/* @clay-meta
{"shape":"plant","cues":[],"parts":{}}
*/
/**
 * 形状：盆栽 plant -- 花盆 + 盆口沿 + 盆托 + 土面 + 主茎 + 2 条分枝 + 6 片椭球叶 + 顶芽
 * 来源：apps/web/src/three/parametricItems.tsx `case "plant"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。花盆占 0.42h，枝叶向四周展开到约 0.97w；顶芽补齐到 h。
 * 颜色：物品主色叶片（主色主导）+ shade(-0.35) 盆 + shade(-0.2) 盆口 + shade(-0.25) 茎 + shade(-0.55) 土（5 档）
 * 说明：叶片由 6 个绕 Y 均布的压扁椭球组成，长轴朝外并向上倾斜，减少互穿；
 *       盆托、主茎、分枝与顶芽构成「盆—茎—叶」分层。
 */
import { Cyl, Group, Sphere, shade, type RecipeProps } from "@guiwei/clay-kit";

const LEAF_SLOTS = [0, 1, 2, 3, 4, 5];
const LEAF_HEIGHTS = [0.56, 0.66, 0.72, 0.6, 0.7, 0.76];
const LEAF_TILTS = [0.42, 0.55, 0.68, -0.35, -0.5, -0.62];

export default function recipe(props: RecipeProps) {
  const [w, h] = props.size;
  const color = props.color;
  const potH = h * 0.42;
  const potTopR = w * 0.32;
  const potBottomR = w * 0.24;
  const soilY = potH + h * 0.015;
  const leafColor = color;
  const leafLight = shade(color, 0.22);
  const leafDark = shade(color, -0.16);

  return (
    <Group>
      {/* 盆托：最底下的浅盘，略宽于盆底 */}
      <Cyl
        radius={w * 0.3}
        height={h * 0.04}
        segments={28}
        color={shade(color, -0.32)}
        position={[0, h * 0.02, 0]}
      />
      {/* 花盆：上宽下窄的圆台，底坐在盆托上 */}
      <Cyl
        radius={potBottomR}
        radiusTop={potTopR}
        height={potH - h * 0.04}
        segments={28}
        color={shade(color, -0.35)}
        position={[0, h * 0.04 + (potH - h * 0.04) / 2, 0]}
      />
      {/* 盆口沿：外翻的短圆台 */}
      <Cyl
        radius={w * 0.34}
        radiusTop={w * 0.34}
        height={h * 0.05}
        segments={28}
        color={shade(color, -0.2)}
        position={[0, potH, 0]}
      />
      {/* 土面：盆口内的深色圆片 */}
      <Cyl
        radius={w * 0.29}
        height={h * 0.025}
        segments={24}
        color={shade(color, -0.55)}
        position={[0, soilY, 0]}
      />
      {/* 主茎：从土面伸到 0.84h */}
      <Cyl
        radius={w * 0.018}
        height={h * 0.49}
        segments={12}
        color={shade(color, -0.25)}
        position={[0, potH + h * 0.245, 0]}
      />
      {/* 分枝 1：向左上方斜伸 */}
      <Cyl
        radius={w * 0.012}
        height={h * 0.18}
        segments={10}
        color={shade(color, -0.22)}
        position={[-w * 0.07, potH + h * 0.34, 0]}
        rotation={[0, 0, 0.72]}
      />
      {/* 分枝 2：向右上方斜伸 */}
      <Cyl
        radius={w * 0.012}
        height={h * 0.18}
        segments={10}
        color={shade(color, -0.22)}
        position={[w * 0.07, potH + h * 0.4, 0]}
        rotation={[0, 0, -0.68]}
      />
      {/* 6 片叶：绕 Y 均布；每片是压扁椭球，长轴朝外、向上倾斜 */}
      {LEAF_SLOTS.map((slot) => (
        <Group key={slot} rotation={[0, (slot / LEAF_SLOTS.length) * Math.PI * 2, 0]}>
          <Sphere
            radius={1}
            widthSegments={14}
            heightSegments={10}
            scale={[w * 0.235, w * 0.035, w * 0.1]}
            color={slot % 2 === 0 ? leafColor : slot % 3 === 0 ? leafLight : leafDark}
            position={[w * 0.27, h * LEAF_HEIGHTS[slot], 0]}
            rotation={[0, 0, LEAF_TILTS[slot]]}
          />
        </Group>
      ))}
      {/* 顶芽：主茎顶端的小椭球，把整体高度补到 h */}
      <Sphere
        radius={h * 0.035}
        widthSegments={14}
        heightSegments={10}
        scale={[0.8, 1.3, 0.8]}
        color={shade(color, 0.4)}
        position={[0, h * 0.95, 0]}
      />
    </Group>
  );
}
