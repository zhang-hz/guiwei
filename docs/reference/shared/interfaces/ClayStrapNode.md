# Interface: ClayStrapNode

折线矩形截面带节点（包带/表带/腰带；`strap` 仅限 kit 3+）。

## Properties

### cap

```ts
cap: "none" | "flat";
```

端帽模式（默认 flat）。

***

### kind

```ts
kind: "strap";
```

节点类型。

***

### material

```ts
material: {
  color: string;
  emissive?: string;
  emissiveIntensity?: number;
  flat?: boolean;
  metalness: number;
  opacity?: number;
  roughness: number;
};
```

材质。

#### color

```ts
color: string = HexColor;
```

颜色（`#rrggbb`，来自 props.color/shade()/palette()）。

#### emissive?

```ts
emissive?: string;
```

自发光颜色（仅功能发光件）。

#### emissiveIntensity?

```ts
emissiveIntensity?: number;
```

自发光强度（0–4）。

#### flat?

```ts
flat?: boolean;
```

分面法线（默认 false）。

#### metalness

```ts
metalness: number;
```

金属度（默认 0；clay 风格应保持 0）。

#### opacity?

```ts
opacity?: number;
```

不透明度（默认 1；内置无透明件）。

#### roughness

```ts
roughness: number;
```

粗糙度（默认 0.86）。

***

### points

```ts
points: [number, number, number][];
```

中心线点列 `[x, y, z]`（2–32 个；连续、无重复点、无零长度段）。

***

### thickness

```ts
thickness: number;
```

带厚（cm，> 0）。

***

### transform?

```ts
transform?: {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
};
```

变换。

#### position

```ts
position: [number, number, number];
```

平移（cm，默认 `[0,0,0]`）。

#### rotation

```ts
rotation: [number, number, number];
```

旋转（弧度，默认 `[0,0,0]`）。

#### scale

```ts
scale: [number, number, number];
```

缩放（默认 `[1,1,1]`；非均匀 scale 仅用于椭球等明确场景）。

***

### up

```ts
up: [number, number, number];
```

宽度方向参考向量（默认 `[0,1,0]`；不得为 0 或与路径切线平行）。

***

### width

```ts
width: number;
```

带宽（cm，> 0）。
