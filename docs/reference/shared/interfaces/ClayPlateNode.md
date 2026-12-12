# Interface: ClayPlateNode

轮廓板节点（局部 XY 平面轮廓 + 孔洞，沿 +Z 居中成体）。

## Properties

### holes

```ts
holes: [number, number][][];
```

孔洞轮廓（0–8 个；各自简单闭合、互不相交且位于外轮廓内）。

***

### kind

```ts
kind: "plate";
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
points: [number, number][];
```

外轮廓点列（3–64 个 `[x, y]`；简单闭合）。

***

### thickness

```ts
thickness: number;
```

厚度（cm，>0）。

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
