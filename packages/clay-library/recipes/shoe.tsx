/* @clay-meta
{"shape":"shoe","cues":["closed","label"],"parts":{"closed":["root.children[1]"],"label":["root.children[5]"]}}
*/
/**
 * 形状：运动鞋 shoe -- 鞋底（Plate 足形轮廓）+ 鞋身 + 压扁鞋头 + 鞋口环 + 3 条鞋带
 * 来源：apps/web/src/three/parametricItems.tsx `case "shoe"`（前端单位 x10 = cm）
 * 尺寸：props.size 派生。鞋底轮廓在 XZ 平面（Plate 绕 X 转 -90°），前掌在 +X、后跟在 -X；
 *       鞋身高度补齐到 h，鞋头球半径压到 0.3d 以内。
 * 颜色：物品主色鞋身 + shade(-0.34) 鞋底 + shade(+0.24) 鞋头/护片 + shade(+0.5) 鞋带 + shade(-0.3) 鞋口
 * 说明：鞋带是三条横向细条并埋进鞋面；鞋头球与鞋身互插。
 */
import {
  Box,
  Group,
  Plate,
  shade,
  Sphere,
  Torus,
  type RecipeProps,
} from "@guiwei/clay-kit";

export default function recipe(props: RecipeProps) {
  const [w, h, d] = props.size;
  const color = props.color;
  const soleH = h * 0.22;
  const bodyH = h - soleH;
  const bodyY = soleH + bodyH / 2;
  const collarR = w * 0.13;
  const collarTube = w * 0.028;
  const laceY = h - h * 0.04;

  return (
    <Group>
      {/* 鞋底：足形轮廓板（前掌宽、后跟窄），厚度 = 0.22h */}
      <Plate
        points={[
          [-0.5 * w, -0.2 * d],
          [-0.47 * w, -0.4 * d],
          [-0.36 * w, -0.46 * d],
          [-0.08 * w, -0.47 * d],
          [0.2 * w, -0.5 * d],
          [0.4 * w, -0.45 * d],
          [0.5 * w, -0.28 * d],
          [0.5 * w, 0.28 * d],
          [0.4 * w, 0.45 * d],
          [0.2 * w, 0.5 * d],
          [-0.08 * w, 0.47 * d],
          [-0.36 * w, 0.46 * d],
          [-0.47 * w, 0.4 * d],
          [-0.5 * w, 0.2 * d],
        ]}
        thickness={soleH}
        color={shade(color, -0.34)}
        position={[0, soleH / 2, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      />
      {/* 鞋身：圆角盒，略向后坐，顶部到 h */}
      <Box
        size={[w * 0.78, bodyH, d * 0.7]}
        radius={1.6}
        color={color}
        position={[-w * 0.02, bodyY, 0]}
      />
      {/* 鞋头：压扁椭球，从鞋身前段鼓出 */}
      <Sphere
        radius={1}
        widthSegments={20}
        heightSegments={14}
        scale={[d * 0.3, h * 0.18, d * 0.3]}
        color={shade(color, 0.24)}
        position={[w * 0.34, soleH + bodyH * 0.28, 0]}
      />
      {/* 鞋口环：水平圆环，位于后跟上方 */}
      <Torus
        radius={collarR}
        tube={collarTube}
        radialSegments={8}
        tubularSegments={32}
        color={shade(color, -0.3)}
        position={[-w * 0.18, h - collarTube, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      />
      {/* 鞋口内衬：环内的深色薄面，表示脚踝开口 */}
      <Box
        size={[w * 0.16, h * 0.03, d * 0.2]}
        radius={0.3}
        color={shade(color, -0.45)}
        position={[-w * 0.18, h - collarTube * 2, 0]}
      />
      {/* 鞋带 1：横跨鞋面的细条，半埋进鞋身 */}
      <Box
        size={[w * 0.035, h * 0.05, d * 0.26]}
        radius={0.08}
        color={shade(color, 0.5)}
        position={[w * 0.02, laceY, 0]}
      />
      {/* 鞋带 2 */}
      <Box
        size={[w * 0.035, h * 0.05, d * 0.24]}
        radius={0.08}
        color={shade(color, 0.5)}
        position={[w * 0.08, laceY, 0]}
      />
      {/* 鞋带 3 */}
      <Box
        size={[w * 0.035, h * 0.05, d * 0.22]}
        radius={0.08}
        color={shade(color, 0.5)}
        position={[w * 0.14, laceY, 0]}
      />
      {/* 后跟护片：包住后跟的浅色方块 */}
      <Box
        size={[w * 0.08, bodyH * 0.38, d * 0.22]}
        radius={0.5}
        color={shade(color, 0.18)}
        position={[-w * 0.38, soleH + bodyH * 0.3, 0]}
      />
      {/* 侧面鞋底条：鞋底上沿的亮色细条，四视图都能看到鞋底分层 */}
      <Box
        size={[w * 0.58, h * 0.035, 0.15]}
        radius={0.05}
        color={shade(color, 0.3)}
        position={[w * 0.02, soleH * 0.92, d * 0.34]}
      />
    </Group>
  );
}
