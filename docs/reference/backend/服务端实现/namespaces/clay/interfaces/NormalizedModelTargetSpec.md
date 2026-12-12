# Interface: NormalizedModelTargetSpec

归一化后的生产规格（供内容链适配器直接使用）。

## Properties

### color

```ts
readonly color: string;
```

主色（小写）。

***

### description

```ts
readonly description: string | null;
```

额外显式要求。

***

### dimsCm

```ts
readonly dimsCm: readonly [number, number, number];
```

目标尺寸 cm。

***

### instruction

```ts
readonly instruction: string | null;
```

自然语言要求；create 模式可空。

***

### mode

```ts
readonly mode: "create" | "instruction";
```

生产模式。

***

### referenceFileIds

```ts
readonly referenceFileIds: readonly string[];
```

参考照片 id。

***

### seed

```ts
readonly seed: number;
```

确定性 seed。

***

### shapeHints

```ts
readonly shapeHints: readonly string[];
```

形状提示。
