# Class: ProductCatalogService

商品目录服务。

## Constructors

### Constructor

```ts
new ProductCatalogService(options: ProductCatalogServiceOptions): ProductCatalogService;
```

#### Parameters

##### options

[`ProductCatalogServiceOptions`](../interfaces/ProductCatalogServiceOptions.md)

#### Returns

`ProductCatalogService`

## Methods

### createFamilyProduct()

```ts
createFamilyProduct(
   scope: FamilyScope, 
   input: FamilyProductFields, 
   meta: CatalogMeta
): Promise<{
  barcodes: string[];
  brand: string | null;
  category: string | null;
  color: string | null;
  id: string;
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
}>;
```

创建家庭商品（编辑 + 幂等）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### input

[`FamilyProductFields`](../interfaces/FamilyProductFields.md)

##### meta

[`CatalogMeta`](../interfaces/CatalogMeta.md)

#### Returns

`Promise`\<\{
  `barcodes`: `string`[];
  `brand`: `string` \| `null`;
  `category`: `string` \| `null`;
  `color`: `string` \| `null`;
  `id`: `string`;
  `mergedIntoId`: `string` \| `null`;
  `name`: `string`;
  `packaging`:   \| \{
     `base`: `string`;
     `inner`: `string`;
     `level`: `"outer"` \| `"inner"` \| `"base"`;
     `outer`: `string`;
     `perInner`: `number`;
     `perOuter`: `number`;
   \}
     \| `null`;
  `scope`: `"family"` \| `"system"` \| `"third_party_cache"`;
  `sizeCm`: `number`[] \| `null`;
  `specs`: \{
     `label`: `string`;
     `value`: `string`;
  \}[];
  `status`: `"active"` \| `"deprecated"` \| `"merged"`;
  `suggestedPlace`: `string` \| `null`;
  `suggestedStock`: `number` \| `null`;
  `tags`: `string`[];
  `version`: `number`;
\}\>

#### Throws

[CatalogDomainError](CatalogDomainError.md) 条码被本家庭其他商品占用 409。

***

### deleteFamilyProduct()

```ts
deleteFamilyProduct(
   scope: FamilyScope, 
   productId: string, 
   meta: CatalogMeta
): Promise<void>;
```

停用家庭商品（管理；204 端点）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### productId

`string`

##### meta

[`CatalogMeta`](../interfaces/CatalogMeta.md)

#### Returns

`Promise`\<`void`\>

***

### listProducts()

```ts
listProducts(scope: FamilyScope, query: CatalogListQuery): Promise<{
  hasMore: boolean;
  items: {
     barcodes: string[];
     brand: string | null;
     category: string | null;
     color: string | null;
     id: string;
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
  }[];
  nextCursor: string | null;
  total?: number;
}>;
```

商品列表/搜索（成员；系统商品 + 本家庭商品）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### query

[`CatalogListQuery`](../interfaces/CatalogListQuery.md)

共享 CatalogProductsQuery。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
     `barcodes`: `string`[];
     `brand`: `string` \| `null`;
     `category`: `string` \| `null`;
     `color`: `string` \| `null`;
     `id`: `string`;
     `mergedIntoId`: `string` \| `null`;
     `name`: `string`;
     `packaging`:   \| \{
        `base`: `string`;
        `inner`: `string`;
        `level`: `"outer"` \| `"inner"` \| `"base"`;
        `outer`: `string`;
        `perInner`: `number`;
        `perOuter`: `number`;
      \}
        \| `null`;
     `scope`: `"family"` \| `"system"` \| `"third_party_cache"`;
     `sizeCm`: `number`[] \| `null`;
     `specs`: \{
        `label`: `string`;
        `value`: `string`;
     \}[];
     `status`: `"active"` \| `"deprecated"` \| `"merged"`;
     `suggestedPlace`: `string` \| `null`;
     `suggestedStock`: `number` \| `null`;
     `tags`: `string`[];
     `version`: `number`;
  \}[];
  `nextCursor`: `string` \| `null`;
  `total?`: `number`;
\}\>

共享 `CatalogProductListResponse`（游标分页）。

***

### mergeProducts()

```ts
mergeProducts(
   scope: FamilyScope, 
   sourceId: string, 
   intoId: string, 
   meta: CatalogMeta
): Promise<{
  barcodes: string[];
  brand: string | null;
  category: string | null;
  color: string | null;
  id: string;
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
}>;
```

合并家庭商品（管理 + 幂等；P1 端点按 P0 范围实现条码迁移与源标记）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### sourceId

`string`

##### intoId

`string`

##### meta

[`CatalogMeta`](../interfaces/CatalogMeta.md)

#### Returns

`Promise`\<\{
  `barcodes`: `string`[];
  `brand`: `string` \| `null`;
  `category`: `string` \| `null`;
  `color`: `string` \| `null`;
  `id`: `string`;
  `mergedIntoId`: `string` \| `null`;
  `name`: `string`;
  `packaging`:   \| \{
     `base`: `string`;
     `inner`: `string`;
     `level`: `"outer"` \| `"inner"` \| `"base"`;
     `outer`: `string`;
     `perInner`: `number`;
     `perOuter`: `number`;
   \}
     \| `null`;
  `scope`: `"family"` \| `"system"` \| `"third_party_cache"`;
  `sizeCm`: `number`[] \| `null`;
  `specs`: \{
     `label`: `string`;
     `value`: `string`;
  \}[];
  `status`: `"active"` \| `"deprecated"` \| `"merged"`;
  `suggestedPlace`: `string` \| `null`;
  `suggestedStock`: `number` \| `null`;
  `tags`: `string`[];
  `version`: `number`;
\}\>

#### Throws

404 源/目标不存在；409 自身/非 active 目标。

***

### patchFamilyProduct()

```ts
patchFamilyProduct(
   scope: FamilyScope, 
   productId: string, 
   expectedVersion: number, 
   patch: FamilyProductPatch, 
   meta: CatalogMeta
): Promise<{
  barcodes: string[];
  brand: string | null;
  category: string | null;
  color: string | null;
  id: string;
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
}>;
```

更新家庭商品（编辑；If-Match 版本必填）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

##### productId

`string`

##### expectedVersion

`number`

##### patch

[`FamilyProductPatch`](../type-aliases/FamilyProductPatch.md)

##### meta

[`CatalogMeta`](../interfaces/CatalogMeta.md)

#### Returns

`Promise`\<\{
  `barcodes`: `string`[];
  `brand`: `string` \| `null`;
  `category`: `string` \| `null`;
  `color`: `string` \| `null`;
  `id`: `string`;
  `mergedIntoId`: `string` \| `null`;
  `name`: `string`;
  `packaging`:   \| \{
     `base`: `string`;
     `inner`: `string`;
     `level`: `"outer"` \| `"inner"` \| `"base"`;
     `outer`: `string`;
     `perInner`: `number`;
     `perOuter`: `number`;
   \}
     \| `null`;
  `scope`: `"family"` \| `"system"` \| `"third_party_cache"`;
  `sizeCm`: `number`[] \| `null`;
  `specs`: \{
     `label`: `string`;
     `value`: `string`;
  \}[];
  `status`: `"active"` \| `"deprecated"` \| `"merged"`;
  `suggestedPlace`: `string` \| `null`;
  `suggestedStock`: `number` \| `null`;
  `tags`: `string`[];
  `version`: `number`;
\}\>

#### Throws

404 不存在/跨家庭；409 版本或条码冲突。

***

### resolve()

```ts
resolve(scope: FamilyScope, barcode: string): Promise<ResolveResult>;
```

条码解析（编辑权限；命中只做预填，不写物品）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### barcode

`string`

8–14 位数字条码。

#### Returns

`Promise`\<[`ResolveResult`](../interfaces/ResolveResult.md)\>

共享 `ResolveResponse`；第三方关闭/未命中时 200 降级。
