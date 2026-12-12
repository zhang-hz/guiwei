# Interface: CabinetCell

由结构确定性生成的一个格位；坐标与容量均为展示/物化用途，不含物品或容器计数。

## Properties

### capacityPoints

```ts
readonly capacityPoints: number;
```

展示件位容量（行覆盖值或类型默认值）。

***

### h

```ts
readonly h: number;
```

归一化高（0–1）。

***

### key

```ts
readonly key: string;
```

全局唯一格位 key；含柜体短 id，软删不占位。

***

### kind

```ts
readonly kind: "shelf" | "drawer" | "hanging";
```

格位类型。

***

### rowIndex

```ts
readonly rowIndex: number;
```

分区内行序号（从 0 开始）。

***

### sectionIndex

```ts
readonly sectionIndex: number;
```

分区序号（结构数组下标，从 0 开始）。

***

### slotIndex

```ts
readonly slotIndex: number;
```

行内格位序号（从 0 开始）。

***

### structureRevision

```ts
readonly structureRevision: number;
```

生成该格位时的结构修订号；与 `cabinets.structure_revision` 对应。

***

### w

```ts
readonly w: number;
```

归一化宽（0–1）。

***

### x

```ts
readonly x: number;
```

归一化 x（0–1，格位左上角距柜体左边缘）。

***

### y

```ts
readonly y: number;
```

归一化 y（0–1，格位左上角距柜体顶部）。
