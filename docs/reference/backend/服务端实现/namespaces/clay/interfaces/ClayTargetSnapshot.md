# Interface: ClayTargetSnapshot

目标快照（评价隔离输入；不含作者推理与自评分）。

## Properties

### category

```ts
readonly category: string;
```

分类。

***

### color

```ts
readonly color: string;
```

主色。

***

### dimsCm

```ts
readonly dimsCm: readonly [number, number, number];
```

目标尺寸 cm。

***

### explicitRequirements

```ts
readonly explicitRequirements: string;
```

用户显式文字要求（描述 + 补充要求）。

***

### name

```ts
readonly name: string;
```

物品名称。

***

### referenceFileIds

```ts
readonly referenceFileIds: readonly string[];
```

参考照片文件 id（字节必须进入多模态调用）。
