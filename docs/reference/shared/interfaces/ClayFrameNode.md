# Interface: ClayFrameNode

圆角矩形开口框节点（眼镜框/包口/提手环；`frame` 仅限 kit 3+）。

## Properties

### cornerRadius

```ts
cornerRadius: number;
```

外轮廓圆角半径（cm，0 ≤ cornerRadius ≤ min(width,height)/2）。

***

### cornerSegments

```ts
cornerSegments: number;
```

每角圆弧段数（2–16，默认 6；轮廓点数 `N = 4 × cornerSegments × 2`）。

***

### depth

```ts
depth: number;
```

沿 Z 的厚度（cm，> 0；几何沿 Z 居中）。

***

### height

```ts
height: number;
```

外高（cm，> 0）。

***

### kind

```ts
kind: "frame";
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

### rimWidth

```ts
rimWidth: number;
```

框边宽（cm，> 0 且 < min(width,height)/2；保证内轮廓为正）。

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

### width

```ts
width: number;
```

外宽（cm，> 0）。
