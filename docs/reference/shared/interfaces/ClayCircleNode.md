# Interface: ClayCircleNode

单面圆片节点（法线 +Z；面向镜片/贴花/正面记号）。

## Properties

### innerRadius

```ts
innerRadius: number;
```

内半径（0 为实心圆片；>0 为圆环片）。

***

### kind

```ts
kind: "circle";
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

### radius

```ts
radius: number;
```

外半径。

***

### segments

```ts
segments: number;
```

段数（3–96）。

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
