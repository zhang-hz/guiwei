# Interface: CatalogProductRow

`catalog_products` 查询行（含聚合条码与服务端内部源图字段）。

## Properties

### barcodes

```ts
readonly barcodes: string[] | null;
```

***

### brand

```ts
readonly brand: string | null;
```

***

### category

```ts
readonly category: string | null;
```

***

### color

```ts
readonly color: string | null;
```

***

### description

```ts
readonly description: string | null;
```

***

### family\_id

```ts
readonly family_id: string | null;
```

***

### id

```ts
readonly id: string;
```

***

### manufacturer

```ts
readonly manufacturer: string | null;
```

***

### merged\_into\_id

```ts
readonly merged_into_id: string | null;
```

***

### name

```ts
readonly name: string;
```

***

### packaging

```ts
readonly packaging: unknown;
```

***

### scope

```ts
readonly scope: "family" | "system" | "third_party_cache";
```

***

### size\_cm

```ts
readonly size_cm: unknown;
```

***

### source\_image\_fetched\_at

```ts
readonly source_image_fetched_at: Date | null;
```

***

### source\_image\_url

```ts
readonly source_image_url: string | null;
```

***

### source\_ref

```ts
readonly source_ref: string | null;
```

***

### specs

```ts
readonly specs: unknown;
```

***

### status

```ts
readonly status: "active" | "deprecated" | "merged";
```

***

### suggested\_place

```ts
readonly suggested_place: string | null;
```

***

### suggested\_stock

```ts
readonly suggested_stock: string | number | null;
```

***

### tags

```ts
readonly tags: string[] | null;
```

***

### version

```ts
readonly version: number;
```
