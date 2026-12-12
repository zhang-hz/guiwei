# Interface: SystemCatalogProductSeed

系统商品目录种子条目（通用描述名，不伪造真实品牌；稳定 ID 由名称确定性生成）。

## Properties

### barcodes?

```ts
readonly barcodes?: readonly string[];
```

***

### brand?

```ts
readonly brand?: string | null;
```

***

### category

```ts
readonly category: string;
```

***

### color?

```ts
readonly color?: string | null;
```

***

### name

```ts
readonly name: string;
```

***

### sizeCm?

```ts
readonly sizeCm?: readonly [number, number, number] | null;
```

***

### suggestedPlace?

```ts
readonly suggestedPlace?: string | null;
```

***

### suggestedStock?

```ts
readonly suggestedStock?: number | null;
```

***

### tags?

```ts
readonly tags?: readonly string[];
```
