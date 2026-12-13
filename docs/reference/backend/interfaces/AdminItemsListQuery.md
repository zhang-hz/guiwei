# Interface: AdminItemsListQuery

管理台物品列表查询（服务层入参）。

## Properties

### borrowed?

```ts
readonly borrowed?: boolean;
```

***

### cabinetId?

```ts
readonly cabinetId?: string;
```

***

### category?

```ts
readonly category?: string;
```

***

### categoryId?

```ts
readonly categoryId?: string;
```

***

### cellKey?

```ts
readonly cellKey?: string;
```

***

### containerId?

```ts
readonly containerId?: string;
```

***

### cursor?

```ts
readonly cursor?: string;
```

***

### favorite?

```ts
readonly favorite?: boolean;
```

***

### filter?

```ts
readonly filter?: "low" | "expiring" | "inbox";
```

快捷筛选（low/expiring 经库存风险读模型；inbox 走物品 inbox 筛选）。

***

### inbox?

```ts
readonly inbox?: boolean;
```

***

### limit

```ts
readonly limit: number;
```

***

### lowOnly?

```ts
readonly lowOnly?: boolean;
```

只看低库存（等义于 filter=low；库存读模型未注入时为空占位）。

***

### q?

```ts
readonly q?: string;
```

***

### roomId?

```ts
readonly roomId?: string;
```

***

### sort?

```ts
readonly sort?: "name" | "updatedAt" | "createdAt" | "lastUsedAt";
```

***

### status?

```ts
readonly status?: string;
```

***

### tag?

```ts
readonly tag?: string;
```

***

### tagId?

```ts
readonly tagId?: string;
```

***

### trash?

```ts
readonly trash?: boolean;
```
