# Interface: ClayCoilNode

螺旋圆管节点（盘绕线缆/弹簧；`coil` 仅限 kit 3+）。

## Properties

### cap

```ts
cap: "none" | "flat" | "round";
```

端帽模式（默认 flat）。

***

### capSegments

```ts
capSegments: number;
```

圆帽半球分段（2–8，默认 4；仅 round 使用）。

***

### handedness

```ts
handedness: "left" | "right";
```

旋向（默认 right；left 镜像螺旋方向，不改变点列数量）。

***

### kind

```ts
kind: "coil";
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

### pitch

```ts
pitch: number;
```

每圈高度（cm，> 0；总高 = turns × pitch，沿 Y 居中）。

***

### radialSegments

```ts
radialSegments: number;
```

圆周段数（3–24，默认 12）。

***

### radius

```ts
radius: number;
```

螺旋中心半径（cm，> 0）。

***

### segmentsPerTurn

```ts
segmentsPerTurn: number;
```

每圈分段（4–64，默认 16）。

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

### turns

```ts
turns: number;
```

圈数（> 0 且 ≤ 20；可为小数）。

***

### wireRadius

```ts
wireRadius: number;
```

线径/管半径（cm，> 0）。
