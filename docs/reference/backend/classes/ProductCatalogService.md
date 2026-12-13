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
  `description`: `string` \| `null`;
  `id`: `string`;
  `manufacturer`: `string` \| `null`;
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

### deleteThirdPartyProduct()

```ts
deleteThirdPartyProduct(
   scope: FamilyScope, 
   productId: string, 
   expectedVersion: number, 
   meta: CatalogMeta
): Promise<void>;
```

硬删除第三方缓存商品（管理；仅 `scope='third_party_cache'`）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

操作者家庭作用域（写入审计归属）。

##### productId

`string`

第三方商品 id。

##### expectedVersion

`number`

`If-Match` 版本。

##### meta

[`CatalogMeta`](../interfaces/CatalogMeta.md)

请求元信息。

#### Returns

`Promise`\<`void`\>

#### Throws

404 不存在、已删除或非第三方缓存；409 版本冲突（附当前版本）。

#### Remarks

单系统事务内锁行、校验版本、删除商品与条码、清理对应负缓存并写审计；
删除后下一次解析重新请求 provider，已创建物品与家庭商品持有各自快照。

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
     `description`: `string` \| `null`;
     `id`: `string`;
     `manufacturer`: `string` \| `null`;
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
  `description`: `string` \| `null`;
  `id`: `string`;
  `manufacturer`: `string` \| `null`;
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
  `description`: `string` \| `null`;
  `id`: `string`;
  `manufacturer`: `string` \| `null`;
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

### prepareBarcodeImage()

```ts
prepareBarcodeImage(
   scope: FamilyScope, 
   barcode: string, 
   meta?: CatalogMeta
): Promise<{
  barcode: string;
  height: number | null;
  imageFileId: string | null;
  warning: string | null;
  width: number | null;
}>;
```

准备条码商品图：只读第三方永久缓存，按需下载并归档为 `item_photo`。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（归档文件归属与内容寻址去重范围）。

##### barcode

`string`

8–14 位数字条码。

##### meta?

[`CatalogMeta`](../interfaces/CatalogMeta.md)

请求元信息（上传审计；缺省使用稳定内部请求 ID）。

#### Returns

`Promise`\<\{
  `barcode`: `string`;
  `height`: `number` \| `null`;
  `imageFileId`: `string` \| `null`;
  `warning`: `string` \| `null`;
  `width`: `number` \| `null`;
\}\>

共享 `BarcodePrepareResponse`；无缓存、源图缺失/过期、下载或归档失败时
  `imageFileId`/`width`/`height` 为 null、`warning` 为可读原因，HTTP 仍为 200。

#### Remarks

- 不调用 ShowAPI，也不受部署/家庭目录开关影响：永久缓存始终可读；
- 仅当 `source_image_url` 非空且 `source_image_fetched_at` 在约 24 小时窗口内才发起下载；
- 网络与文件流不在数据库事务内执行；归档由可注入导入端口负责，目录服务不依赖媒体实现；
- 日志只写失败分类与条码长度，不写源图 URL、appKey 或响应正文。

***

### resolve()

```ts
resolve(
   scope: FamilyScope, 
   barcode: string, 
   options?: CatalogResolveOptions
): Promise<ResolveResult>;
```

条码解析（编辑权限；命中只做预填，不写物品）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### barcode

`string`

8–14 位数字条码。

##### options?

[`CatalogResolveOptions`](../interfaces/CatalogResolveOptions.md) = `{}`

家庭目录开关（缺省视为开启）。

#### Returns

`Promise`\<[`ResolveResult`](../interfaces/ResolveResult.md)\>

共享 `ResolveResponse`；第三方不可用/未收录时 200 降级。
