# Interface: FamilyProductFields

家庭商品写入字段（来自共享 FamilyProductRequest，已通过 Zod 校验）。

## Properties

### barcode?

```ts
readonly barcode?: string | null;
```

***

### brand?

```ts
readonly brand?: string | null;
```

***

### category?

```ts
readonly category?: string | null;
```

***

### color?

```ts
readonly color?: string | null;
```

***

### description?

```ts
readonly description?: string | null;
```

***

### manufacturer?

```ts
readonly manufacturer?: string | null;
```

***

### name

```ts
readonly name: string;
```

***

### packaging?

```ts
readonly packaging?: unknown;
```

***

### sizeCm?

```ts
readonly sizeCm?: readonly [number, number, number] | null;
```

***

### specs?

```ts
readonly specs?: readonly CatalogSpec[];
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
