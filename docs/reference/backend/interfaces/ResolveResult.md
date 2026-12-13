# Interface: ResolveResult

条码解析结果（共享 ResolveResponse）。

## Properties

### barcode

```ts
readonly barcode: string;
```

***

### fallback

```ts
readonly fallback: "manual" | null;
```

***

### format

```ts
readonly format: "ean13" | "ean8" | "upca" | "upce";
```

***

### message

```ts
readonly message: string | null;
```

***

### product

```ts
readonly product: 
  | {
  barcodes: string[];
  brand: string | null;
  category: string | null;
  color: string | null;
  description: string | null;
  id: string;
  manufacturer: string | null;
  mergedIntoId: string | null;
  name: string;
  packaging:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
  scope: "family" | "system" | "third_party_cache";
  sizeCm: number[] | null;
  specs: {
     label: string;
     value: string;
  }[];
  status: "active" | "deprecated" | "merged";
  suggestedPlace: string | null;
  suggestedStock: number | null;
  tags: string[];
  version: number;
}
  | null;
```

#### Union Members

##### Type Literal

```ts
{
  barcodes: string[];
  brand: string | null;
  category: string | null;
  color: string | null;
  description: string | null;
  id: string;
  manufacturer: string | null;
  mergedIntoId: string | null;
  name: string;
  packaging:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
  scope: "family" | "system" | "third_party_cache";
  sizeCm: number[] | null;
  specs: {
     label: string;
     value: string;
  }[];
  status: "active" | "deprecated" | "merged";
  suggestedPlace: string | null;
  suggestedStock: number | null;
  tags: string[];
  version: number;
}
```

##### barcodes

```ts
barcodes: string[];
```

条码列表（一个商品可多条码）。

##### brand

```ts
brand: string | null;
```

品牌（可空）。

##### category

```ts
category: string | null;
```

分类（可空）。

##### color

```ts
color: string | null;
```

颜色（可空）。

##### description

```ts
description: string | null;
```

商品描述（可空；来自第三方目录的公共字段）。

##### id

```ts
id: string;
```

商品 id。

##### manufacturer

```ts
manufacturer: string | null;
```

生产厂家（可空；第三方目录命中时随商品返回）。

##### mergedIntoId

```ts
mergedIntoId: string | null;
```

合并目标商品 id（`status=merged` 时非空）。

##### name

```ts
name: string;
```

商品名称。

##### packaging

```ts
packaging: 
  | {
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}
  | null;
```

建议计量链（可空）。

###### Union Members

###### Type Literal

```ts
{
  base: string;
  inner: string;
  level: "outer" | "inner" | "base";
  outer: string;
  perInner: number;
  perOuter: number;
}
```

###### base

```ts
base: string;
```

最小单位名称（如「抽」）。

###### inner

```ts
inner: string;
```

内包装名称（如「包」）。

###### level

```ts
level: "outer" | "inner" | "base";
```

记账层；`inventory.unit` 必须是该层的名称。

###### outer

```ts
outer: string;
```

外包装名称（如「箱」）。

###### perInner

```ts
perInner: number;
```

1 内包装 = N 最小单位，正整数。

###### perOuter

```ts
perOuter: number;
```

1 外包装 = N 内包装，正整数。

***

`null`

##### scope

```ts
scope: "family" | "system" | "third_party_cache" = CatalogProductScope;
```

商品作用域。

##### sizeCm

```ts
sizeCm: number[] | null;
```

尺寸（cm，三边；可空）。

##### specs

```ts
specs: {
  label: string;
  value: string;
}[];
```

规格列表。

##### status

```ts
status: "active" | "deprecated" | "merged" = CatalogProductStatus;
```

条目状态。

##### suggestedPlace

```ts
suggestedPlace: string | null;
```

建议放置位置（仅提示，不直接落位）。

##### suggestedStock

```ts
suggestedStock: number | null;
```

建议初始库存（仅建议，不写入库存）。

##### tags

```ts
tags: string[];
```

标签。

##### version

```ts
version: number;
```

乐观锁版本（PATCH 家庭商品的 If-Match 依据）。

***

`null`

***

### status

```ts
readonly status: "unavailable" | "hit" | "miss";
```
