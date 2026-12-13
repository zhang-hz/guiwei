# Function: generateCells()

```ts
function generateCells(
   cabinetId: string, 
   structure: {
  dimsCm: {
     d: number;
     h: number;
     w: number;
  };
  doors: {
     count: number;
     handle: "none" | "edge" | "bar" | "knob";
     openAngleDeg?: number;
     type: "none" | "hinged" | "sliding";
  };
  generatorVersion: number;
  material: {
     carcass: "cream" | "oak" | "walnut" | "ash";
     front: "cream" | "oak" | "walnut" | "ash";
     handle: "none" | "metal" | "wood";
  };
  options: {
     showBackPanel: boolean;
     skirtingCm: number;
  };
  schema: "guiwei.cabinet/2";
  sections: {
     id: string;
     rows: {
        capacity?: number;
        heightRatio: number;
        id: string;
        kind: "shelf" | "drawer" | "hanging";
        slots: number;
     }[];
     widthRatio: number;
  }[];
  template:   | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack"
     | "custom";
}, 
   structureRevision: number
): CabinetCell[];
```

由结构确定性生成格位集合。

## Parameters

### cabinetId

`string`

柜体 UUID（决定 cellKey 的短 id 前缀）。

### structure

已通过 `validateStructure` 校验的柜体结构。

#### dimsCm

\{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\} = `...`

物理尺寸（cm）：宽 w、高 h、深 d。

#### dimsCm.d

`number` = `...`

深（cm，15–100，1 位小数）。

#### dimsCm.h

`number` = `...`

高（cm，30–300，1 位小数）。

#### dimsCm.w

`number` = `...`

宽（cm，30–300，1 位小数）。

#### doors

\{
  `count`: `number`;
  `handle`: `"none"` \| `"edge"` \| `"bar"` \| `"knob"`;
  `openAngleDeg?`: `number`;
  `type`: `"none"` \| `"hinged"` \| `"sliding"`;
\} = `CabinetDoors`

门型。

#### doors.count

`number` = `...`

门扇数（1–4）。

#### doors.handle

`"none"` \| `"edge"` \| `"bar"` \| `"knob"` = `...`

把手样式；缺省 `edge`（隐藏边拉手）。

#### doors.openAngleDeg?

`number` = `...`

平开门开启角度（60–120 度，仅渲染使用）。

#### doors.type

`"none"` \| `"hinged"` \| `"sliding"` = `...`

门型：无门 / 平开 / 推拉。

#### generatorVersion

`number` = `...`

结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。

#### material

\{
  `carcass`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `front`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `handle`: `"none"` \| `"metal"` \| `"wood"`;
\} = `CabinetMaterial`

材质。

#### material.carcass

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

柜体饰面。

#### material.front

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

门板饰面。

#### material.handle

`"none"` \| `"metal"` \| `"wood"` = `...`

把手材质。

#### options

\{
  `showBackPanel`: `boolean`;
  `skirtingCm`: `number`;
\} = `...`

渲染选项；缺省值由 schema 补齐。

#### options.showBackPanel

`boolean` = `...`

是否显示背板。

#### options.skirtingCm

`number` = `...`

踢脚线高度（cm，0–20）。

#### schema

`"guiwei.cabinet/2"` = `...`

结构契约标识；固定为 [CABINET\_STRUCTURE\_SCHEMA](../variables/CABINET_STRUCTURE_SCHEMA.md)。

#### sections

\{
  `id`: `string`;
  `rows`: \{
     `capacity?`: `number`;
     `heightRatio`: `number`;
     `id`: `string`;
     `kind`: `"shelf"` \| `"drawer"` \| `"hanging"`;
     `slots`: `number`;
  \}[];
  `widthRatio`: `number`;
\}[] = `...`

横向分区（1–4 个）。

#### template

  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"`
  \| `"custom"` = `CabinetTemplate`

柜体模板；只影响新建默认结构，不构成校验豁免。

### structureRevision

`number`

该结构对应的修订号（写入每个格位，供物化对照）。

## Returns

[`CabinetCell`](../interfaces/CabinetCell.md)[]

按 `(sectionIndex, rowIndex, slotIndex)` 升序排列的格位数组，保证跨端顺序一致。

## Remarks

坐标算法：`x = 前分区宽度和 + (分区宽 / 格数) × 格序号`；
`y = 同分区上方行高度和`；`w = 分区宽 / 格数`；`h = 行高度比例`。
列数变化会改变格序号（缩列时被移除 key 上的物品进入待归位）。
