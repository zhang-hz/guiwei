# Function: defaultStructure()

```ts
function defaultStructure(template: 
  | "custom"
  | "wardrobe"
  | "drawer_unit"
  | "wall_cabinet"
  | "bookshelf"
  | "shoe_rack"): {
  dimsCm: {
     d: number;
     h: number;
     w: number;
  };
  doors: {
     count: number;
     handle: "edge" | "none" | "bar" | "knob";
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
  template:   | "custom"
     | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack";
};
```

模板默认结构（创建柜体时未显式提供 structure 使用）。

## Parameters

### template

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"`

## Returns

### dimsCm

```ts
dimsCm: {
  d: number;
  h: number;
  w: number;
};
```

物理尺寸（cm）：宽 w、高 h、深 d。

#### dimsCm.d

```ts
d: number;
```

深（cm，15–100，1 位小数）。

#### dimsCm.h

```ts
h: number;
```

高（cm，30–300，1 位小数）。

#### dimsCm.w

```ts
w: number;
```

宽（cm，30–300，1 位小数）。

### doors

```ts
doors: {
  count: number;
  handle: "edge" | "none" | "bar" | "knob";
  openAngleDeg?: number;
  type: "none" | "hinged" | "sliding";
} = CabinetDoors;
```

门型。

#### doors.count

```ts
count: number;
```

门扇数（1–4）。

#### doors.handle

```ts
handle: "edge" | "none" | "bar" | "knob";
```

把手样式；缺省 `edge`（隐藏边拉手）。

#### doors.openAngleDeg?

```ts
openAngleDeg?: number;
```

平开门开启角度（60–120 度，仅渲染使用）。

#### doors.type

```ts
type: "none" | "hinged" | "sliding";
```

门型：无门 / 平开 / 推拉。

### generatorVersion

```ts
generatorVersion: number;
```

结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。

### material

```ts
material: {
  carcass: "cream" | "oak" | "walnut" | "ash";
  front: "cream" | "oak" | "walnut" | "ash";
  handle: "none" | "metal" | "wood";
} = CabinetMaterial;
```

材质。

#### material.carcass

```ts
carcass: "cream" | "oak" | "walnut" | "ash";
```

柜体饰面。

#### material.front

```ts
front: "cream" | "oak" | "walnut" | "ash";
```

门板饰面。

#### material.handle

```ts
handle: "none" | "metal" | "wood";
```

把手材质。

### options

```ts
options: {
  showBackPanel: boolean;
  skirtingCm: number;
};
```

渲染选项；缺省值由 schema 补齐。

#### options.showBackPanel

```ts
showBackPanel: boolean;
```

是否显示背板。

#### options.skirtingCm

```ts
skirtingCm: number;
```

踢脚线高度（cm，0–20）。

### schema

```ts
schema: "guiwei.cabinet/2";
```

结构契约标识；固定为 CABINET\_STRUCTURE\_SCHEMA。

### sections

```ts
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
```

横向分区（1–4 个）。

### template

```ts
template: 
  | "custom"
  | "wardrobe"
  | "drawer_unit"
  | "wall_cabinet"
  | "bookshelf"
  | "shoe_rack" = CabinetTemplate;
```

柜体模板；只影响新建默认结构，不构成校验豁免。
