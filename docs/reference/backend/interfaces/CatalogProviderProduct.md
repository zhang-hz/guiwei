# Interface: CatalogProviderProduct

provider 归一后的商品公共字段。

## Properties

### brand

```ts
readonly brand: string | null;
```

品牌（可空，≤80 字）。

***

### category

```ts
readonly category: string | null;
```

分类（可空，≤80 字）。

***

### description

```ts
readonly description: string | null;
```

商品描述（可空，≤2000 字；只取结构化 `description`，不解析 `note`）。

***

### imageUrl

```ts
readonly imageUrl: string | null;
```

服务端内部源图地址（仅 http/https）；不进入客户端 DTO。

***

### manufacturer

```ts
readonly manufacturer: string | null;
```

生产厂家（可空，≤80 字）。

***

### name

```ts
readonly name: string;
```

商品名称（非空，已按 80 字截断）。

***

### specs

```ts
readonly specs: readonly CatalogSpec[];
```

规格建议（可为空数组）。
