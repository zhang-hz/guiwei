# Interface: ContainerSlot

归一化后的容器布局槽位；3D 世界坐标与 2D 预览由渲染层按本结构换算。

## Properties

### column

```ts
readonly column: number;
```

归一化列序（0..同层数量-1，连续）。

***

### containerId

```ts
readonly containerId: string;
```

容器 id。

***

### layer

```ts
readonly layer: number;
```

归一化层号（0..layerCount-1，连续）。

***

### layerHeightRatio

```ts
readonly layerHeightRatio: number;
```

层高比例（0–1）；等层层高 `0.86 / 层数`。

***

### units

```ts
readonly units: number;
```

横向占位单位（1–4）。

***

### widthRatio

```ts
readonly widthRatio: number;
```

容器宽度比例（0–1）；`units / 层内 units 总和`。

***

### xRatio

```ts
readonly xRatio: number;
```

容器中心点横向比例（0–1）；`(层内前缀 units + units/2) / 层内 units 总和`。
