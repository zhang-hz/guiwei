# Interface: ItemsFilter

分页查询参数。

## Properties

### borrowed?

```ts
borrowed?: boolean;
```

只看当前借出中。

***

### cabinetId?

```ts
cabinetId?: string;
```

***

### category?

```ts
category?: string;
```

分类筛选：uuid 按 id，其余按分类名或「父 / 子」路径文本。

***

### categoryId?

```ts
categoryId?: string;
```

分类 id（精确）。

***

### cellKey?

```ts
cellKey?: string;
```

***

### containerId?

```ts
containerId?: string;
```

***

### expiring?

```ts
expiring?: boolean;
```

只看临期/已过期（由 `riskItemIds` 传入风险 id 集合）。

***

### favorite?

```ts
favorite?: boolean;
```

***

### inbox?

```ts
inbox?: boolean;
```

***

### low?

```ts
low?: boolean;
```

只看低库存（由 `riskItemIds` 传入风险 id 集合，口径来自 inventory 读模型）。

***

### q?

```ts
q?: string;
```

***

### riskItemIds?

```ts
riskItemIds?: readonly string[];
```

风险筛选命中的物品 id 集合（由 service 从 inventory 读模型解析后传入）。

***

### roomId?

```ts
roomId?: string;
```

***

### sort

```ts
sort: "name" | "updatedAt" | "createdAt" | "lastUsedAt";
```

***

### status?

```ts
status?: string;
```

***

### tag?

```ts
tag?: string;
```

标签名（精确，大小写不敏感）。

***

### tagId?

```ts
tagId?: string;
```

标签 id（精确）。

***

### trash?

```ts
trash?: boolean;
```
