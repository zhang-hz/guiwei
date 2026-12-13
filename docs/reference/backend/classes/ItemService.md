# Class: ItemService

物品域服务（公共 API 门面）。

## Remarks

方法由 ITEM\_METHOD\_MIXINS 在原型上组合；类型由同名 interface 合并声明。

## Extends

- `ItemServiceCore`
- `ItemQueryMethods`
- `ItemMutationMethods`
- `ItemMediaMethods`

## Constructors

### Constructor

```ts
new ItemService(options: ItemServiceOptions): ItemService;
```

#### Parameters

##### options

[`ItemServiceOptions`](../interfaces/ItemServiceOptions.md)

UoW、位置解析端口、搜索入队端口与时钟。

#### Returns

`ItemService`

#### Inherited from

`ItemServiceCore.constructor`

## Properties

### clock

```ts
protected readonly clock: () => Date;
```

#### Returns

`Date`

#### Inherited from

`ItemServiceCore.clock`

***

### inventory

```ts
protected readonly inventory: 
  | ItemInventoryReadPort
  | undefined;
```

#### Inherited from

`ItemServiceCore.inventory`

***

### labels

```ts
protected readonly labels: LabelsTxPort | undefined;
```

#### Inherited from

`ItemServiceCore.labels`

***

### location

```ts
protected readonly location: ItemLocationReader | undefined;
```

#### Inherited from

`ItemServiceCore.location`

***

### photos

```ts
protected readonly photos: PhotoAssetPort | undefined;
```

#### Inherited from

`ItemServiceCore.photos`

***

### placement

```ts
protected readonly placement: PlacementPort;
```

#### Inherited from

`ItemServiceCore.placement`

***

### risk

```ts
protected readonly risk: ItemRiskFilterPort | undefined;
```

#### Inherited from

`ItemServiceCore.risk`

***

### searchIndex

```ts
protected readonly searchIndex: SearchIndexPort | undefined;
```

#### Inherited from

`ItemServiceCore.searchIndex`

***

### uow

```ts
protected readonly uow: UnitOfWork;
```

#### Inherited from

`ItemServiceCore.uow`

## Methods

### addPhotos()

```ts
addPhotos(
   scope: ItemScope, 
   itemId: string, 
   fileIds: readonly string[], 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

添加照片（总量 ≤10；不部分写入）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### fileIds

readonly `string`[]

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### attachPhotos()

```ts
protected attachPhotos(
   tx: SqlExecutor, 
   itemId: string, 
   fileIds: readonly string[]
): Promise<void>;
```

同事务登记照片引用。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### itemId

`string`

##### fileIds

readonly `string`[]

#### Returns

`Promise`\<`void`\>

#### Inherited from

`ItemServiceCore.attachPhotos`

***

### borrow()

```ts
borrow(
   scope: ItemScope, 
   itemId: string, 
   input: {
  borrowerMemberId?: string | null;
  borrowerName?: string | null;
  dueAt?: string | null;
  note?: string | null;
  quantity?: number;
}, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

借出物品（MVP）：状态置 `lent`，写借出记录/状态事件/审计；同一物品最多一条未归还记录。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### itemId

`string`

物品 id。

##### input

借出人（家庭成员或外部姓名，二选一）、数量、约定归还时间、备注。

###### borrowerMemberId?

`string` \| `null`

###### borrowerName?

`string` \| `null`

###### dueAt?

`string` \| `null`

###### note?

`string` \| `null`

###### quantity?

`number`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

`BorrowResponse`（物品详情 + 借出记录摘要）。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 物品不存在；409 已借出/版本冲突；422 校验失败。

#### Remarks

并发：借出记录部分唯一索引 + 物品版本 CAS 双保险；任一步失败整体回滚，不留半写记录。

***

### borrowRecords()

```ts
borrowRecords(
   scope: ItemScope, 
   query: {
  cursor?: string;
  status: BorrowListStatus;
}, 
   limit: number
): Promise<Record<string, unknown>>;
```

借还记录列表（家庭作用域；keyset 游标按 `out_at` + id 倒序）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### query

状态筛选（active/overdue/returned/all）与游标。

###### cursor?

`string`

###### status

[`BorrowListStatus`](../type-aliases/BorrowListStatus.md)

##### limit

`number`

每页条数。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

契约 `BorrowRecordsResponse`；`overdue` 由服务端按当前时间派生。

***

### countItems()

```ts
countItems(scope: ItemScope, filter?: {
  inbox?: boolean;
}): Promise<number>;
```

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### filter?

###### inbox?

`boolean`

#### Returns

`Promise`\<`number`\>

***

### create()

```ts
create(
   scope: ItemScope, 
   input: {
  attributes: Record<string, unknown>;
  barcode?: string | null;
  brand?: string | null;
  categoryId?: string | null;
  color?: string | null;
  currency?: string | null;
  description?: string | null;
  dimensionsCm?:   | {
     d: number;
     h: number;
     w: number;
   }
     | null;
  expiresAt?: string | null;
  inventory?:   | {
     lowThreshold?: number | null;
     total: number;
     unit: string;
   }
     | null;
  lots: {
     batchNo: string | null;
     expiresAt: string | null;
     note: string | null;
     quantity: number;
  }[];
  manufacturer?: string | null;
  material?: string | null;
  model?:   | {
     modelId: string;
     overrides?: {
        params?: Record<string, string | number | boolean>;
        primaryColor?: string;
        rotationY?: number;
        scale?: number;
     };
     revisionDigest: string;
   }
     | null;
  modelName?: string | null;
  name: string;
  packaging?:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
  photoFileIds: string[];
  placement:   | {
     cellKey: string;
   }
     | {
     containerId: string;
   }
     | {
     inbox: true;
   };
  purchaseDate?: string | null;
  purchasePriceCents?: number | null;
  quantity: number;
  specs: {
     label: string;
     value: string;
  }[];
  splitFromItemId?: string | null;
  tagIds: string[];
  unit: string;
  warrantyUntil?: string | null;
}, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

创建物品（位置唯一：格位或容器；inbox 即待归位；同一事务内落初始库存与批次）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### input

###### attributes

`Record`\<`string`, `unknown`\> = `...`

扩展属性。

###### barcode?

`string` \| `null` = `...`

条码（≤14 字符，可空）。

###### brand?

`string` \| `null` = `...`

品牌（可空）。

###### categoryId?

`string` \| `null` = `...`

分类 id（可空）。

###### color?

`string` \| `null` = `...`

颜色（可空）。

###### currency?

`string` \| `null` = `...`

币种（≤3 字符，可空）。

###### description?

`string` \| `null` = `...`

描述（≤2000 字符，可空）。

###### dimensionsCm?

  \| \{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\}
  \| `null` = `...`

尺寸（cm，可空）。

###### expiresAt?

`string` \| `null` = `...`

非库存型物品有效期（可空）。

###### inventory?

  \| \{
  `lowThreshold?`: `number` \| `null`;
  `total`: `number`;
  `unit`: `string`;
\}
  \| `null` = `...`

初始库存（可空，可同时给批次）。

###### lots

\{
  `batchNo`: `string` \| `null`;
  `expiresAt`: `string` \| `null`;
  `note`: `string` \| `null`;
  `quantity`: `number`;
\}[] = `...`

初始批次（≤50，数量以外字段可空）。

###### manufacturer?

`string` \| `null` = `...`

厂家（≤80 字符，可空）。

###### material?

`string` \| `null` = `...`

材质（可空）。

###### model?

  \| \{
  `modelId`: `string`;
  `overrides?`: \{
     `params?`: `Record`\<`string`, `string` \| `number` \| `boolean`\>;
     `primaryColor?`: `string`;
     `rotationY?`: `number`;
     `scale?`: `number`;
  \};
  `revisionDigest`: `string`;
\}
  \| `null` = `...`

创建时绑定模型（可空）。

`revisionDigest` 必须为该模型当前发布 revision（见 `PATCH /items/:id/model` 规则）；
服务端在同一事务内校验并写入绑定，失败整体回滚。

###### modelName?

`string` \| `null` = `...`

型号（≤80 字符，可空）。

###### name

`string` = `...`

物品名称（1–80 字符）。

###### packaging?

  \| \{
  `base`: `string`;
  `inner`: `string`;
  `level`: `"outer"` \| `"inner"` \| `"base"`;
  `outer`: `string`;
  `perInner`: `number`;
  `perOuter`: `number`;
\}
  \| `null` = `...`

计量链（可空）。

###### photoFileIds

`string`[] = `...`

照片文件 id 列表（≤10，第一张为主图）。

###### placement

  \| \{
  `cellKey`: `string`;
\}
  \| \{
  `containerId`: `string`;
\}
  \| \{
  `inbox`: `true`;
\} = `...`

初始位置（默认待归位）。

###### purchaseDate?

`string` \| `null` = `...`

购买日期（可空）。

###### purchasePriceCents?

`number` \| `null` = `...`

购买价格（分，可空）。

###### quantity

`number` = `...`

集合件数（1–9999，默认 1）。

###### specs

\{
  `label`: `string`;
  `value`: `string`;
\}[] = `...`

规格列表（≤20）。

###### splitFromItemId?

`string` \| `null` = `...`

拆分来源物品 id（可空）。

###### tagIds

`string`[] = `...`

标签 id 列表（≤20）。

###### unit

`string` = `...`

计量单位（默认「件」）。

###### warrantyUntil?

`string` \| `null` = `...`

保修截止自然日（可空）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### createInTransaction()

```ts
createInTransaction(
   tx: Tx, 
   scope: ItemScope, 
   input: {
  attributes: Record<string, unknown>;
  barcode?: string | null;
  brand?: string | null;
  categoryId?: string | null;
  color?: string | null;
  currency?: string | null;
  description?: string | null;
  dimensionsCm?:   | {
     d: number;
     h: number;
     w: number;
   }
     | null;
  expiresAt?: string | null;
  inventory?:   | {
     lowThreshold?: number | null;
     total: number;
     unit: string;
   }
     | null;
  lots: {
     batchNo: string | null;
     expiresAt: string | null;
     note: string | null;
     quantity: number;
  }[];
  manufacturer?: string | null;
  material?: string | null;
  model?:   | {
     modelId: string;
     overrides?: {
        params?: Record<string, string | number | boolean>;
        primaryColor?: string;
        rotationY?: number;
        scale?: number;
     };
     revisionDigest: string;
   }
     | null;
  modelName?: string | null;
  name: string;
  packaging?:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
  photoFileIds: string[];
  placement:   | {
     cellKey: string;
   }
     | {
     containerId: string;
   }
     | {
     inbox: true;
   };
  purchaseDate?: string | null;
  purchasePriceCents?: number | null;
  quantity: number;
  specs: {
     label: string;
     value: string;
  }[];
  splitFromItemId?: string | null;
  tagIds: string[];
  unit: string;
  warrantyUntil?: string | null;
}, 
   meta: ItemMeta, 
   now?: Date
): Promise<Record<string, unknown>>;
```

在调用方事务内创建物品（不自行开事务）。

#### Parameters

##### tx

[`Tx`](../interfaces/Tx.md)

调用方事务执行器（家庭作用域）。

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭/成员作用域。

##### input

创建请求。

###### attributes

`Record`\<`string`, `unknown`\> = `...`

扩展属性。

###### barcode?

`string` \| `null` = `...`

条码（≤14 字符，可空）。

###### brand?

`string` \| `null` = `...`

品牌（可空）。

###### categoryId?

`string` \| `null` = `...`

分类 id（可空）。

###### color?

`string` \| `null` = `...`

颜色（可空）。

###### currency?

`string` \| `null` = `...`

币种（≤3 字符，可空）。

###### description?

`string` \| `null` = `...`

描述（≤2000 字符，可空）。

###### dimensionsCm?

  \| \{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\}
  \| `null` = `...`

尺寸（cm，可空）。

###### expiresAt?

`string` \| `null` = `...`

非库存型物品有效期（可空）。

###### inventory?

  \| \{
  `lowThreshold?`: `number` \| `null`;
  `total`: `number`;
  `unit`: `string`;
\}
  \| `null` = `...`

初始库存（可空，可同时给批次）。

###### lots

\{
  `batchNo`: `string` \| `null`;
  `expiresAt`: `string` \| `null`;
  `note`: `string` \| `null`;
  `quantity`: `number`;
\}[] = `...`

初始批次（≤50，数量以外字段可空）。

###### manufacturer?

`string` \| `null` = `...`

厂家（≤80 字符，可空）。

###### material?

`string` \| `null` = `...`

材质（可空）。

###### model?

  \| \{
  `modelId`: `string`;
  `overrides?`: \{
     `params?`: `Record`\<`string`, `string` \| `number` \| `boolean`\>;
     `primaryColor?`: `string`;
     `rotationY?`: `number`;
     `scale?`: `number`;
  \};
  `revisionDigest`: `string`;
\}
  \| `null` = `...`

创建时绑定模型（可空）。

`revisionDigest` 必须为该模型当前发布 revision（见 `PATCH /items/:id/model` 规则）；
服务端在同一事务内校验并写入绑定，失败整体回滚。

###### modelName?

`string` \| `null` = `...`

型号（≤80 字符，可空）。

###### name

`string` = `...`

物品名称（1–80 字符）。

###### packaging?

  \| \{
  `base`: `string`;
  `inner`: `string`;
  `level`: `"outer"` \| `"inner"` \| `"base"`;
  `outer`: `string`;
  `perInner`: `number`;
  `perOuter`: `number`;
\}
  \| `null` = `...`

计量链（可空）。

###### photoFileIds

`string`[] = `...`

照片文件 id 列表（≤10，第一张为主图）。

###### placement

  \| \{
  `cellKey`: `string`;
\}
  \| \{
  `containerId`: `string`;
\}
  \| \{
  `inbox`: `true`;
\} = `...`

初始位置（默认待归位）。

###### purchaseDate?

`string` \| `null` = `...`

购买日期（可空）。

###### purchasePriceCents?

`number` \| `null` = `...`

购买价格（分，可空）。

###### quantity

`number` = `...`

集合件数（1–9999，默认 1）。

###### specs

\{
  `label`: `string`;
  `value`: `string`;
\}[] = `...`

规格列表（≤20）。

###### splitFromItemId?

`string` \| `null` = `...`

拆分来源物品 id（可空）。

###### tagIds

`string`[] = `...`

标签 id 列表（≤20）。

###### unit

`string` = `...`

计量单位（默认「件」）。

###### warrantyUntil?

`string` \| `null` = `...`

保修截止自然日（可空）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（请求 id/来源/审计字段）。

##### now?

`Date` = `...`

统一时间戳（同一事务内多行一致）。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

物品 DTO。

#### Remarks

供导入批次等“多行单事务”写路径复用：物品行、发码、标签、照片、初始库存、事件与检索
入队全部落在调用方事务内，任一行失败整批回滚，避免“批次已提交、逐行各自提交”的中断半成品。

***

### decorateItem()

```ts
protected decorateItem(
   _scope: ItemScope, 
   item: Record<string, unknown>, 
   tx?: SqlExecutor
): Promise<Record<string, unknown>>;
```

回填库存/批次（只读端口；未注入时保持契约占位）。

#### Parameters

##### \_scope

[`ItemScope`](../interfaces/ItemScope.md)

##### item

`Record`\<`string`, `unknown`\>

##### tx?

[`SqlExecutor`](../interfaces/SqlExecutor.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

#### Inherited from

`ItemServiceCore.decorateItem`

***

### deletePhoto()

```ts
deletePhoto(
   scope: ItemScope, 
   itemId: string, 
   photoId: string, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

删除照片（主图自动顺延为最小 sort_order）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### photoId

`string`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### describeItem()

```ts
describeItem(scope: ItemScope, itemId: string): Promise<Record<string, unknown>>;
```

读取 ItemDTO（库存响应 item 字段；不存在 404）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### detachPhotos()

```ts
protected detachPhotos(
   tx: SqlExecutor, 
   itemId: string, 
   fileIds: readonly string[]
): Promise<void>;
```

同事务解除照片引用。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

##### itemId

`string`

##### fileIds

readonly `string`[]

#### Returns

`Promise`\<`void`\>

#### Inherited from

`ItemServiceCore.detachPhotos`

***

### enqueueIndex()

```ts
protected enqueueIndex(
   tx: {
  query: unknown;
}, 
   itemId: string, 
   familyId: string, 
   itemVersion: number
): Promise<void>;
```

搜索索引入队（可选端口；失败由事务回滚）。

#### Parameters

##### tx

###### query

`unknown`

##### itemId

`string`

##### familyId

`string`

##### itemVersion

`number`

#### Returns

`Promise`\<`void`\>

#### Inherited from

`ItemServiceCore.enqueueIndex`

***

### familyScope()

```ts
protected familyScope(scope: ItemScope): FamilyScope;
```

家庭作用域。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

#### Returns

[`FamilyScope`](../interfaces/FamilyScope.md)

#### Inherited from

`ItemServiceCore.familyScope`

***

### get()

```ts
get(scope: ItemScope, itemId: string): Promise<Record<string, unknown>>;
```

物品详情。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### getFamilyInventorySettings()

```ts
getFamilyInventorySettings(familyId: string): Promise<{
  expiringWarnDays: number;
  lowRatio: number;
  timezone: string | null;
}>;
```

读取家庭库存设置（settings.inventory；供 inventory/home/notify 共用口径）。

#### Parameters

##### familyId

`string`

#### Returns

`Promise`\<\{
  `expiringWarnDays`: `number`;
  `lowRatio`: `number`;
  `timezone`: `string` \| `null`;
\}\>

***

### getFavoritedItemIds()

```ts
getFavoritedItemIds(scope: ItemScope, itemIds: readonly string[]): Promise<ReadonlySet<string>>;
```

批量查询当前成员已收藏的物品 id（供 search 的 `favorite` 过滤，成员级 ADR-145）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（使用 `scope.memberId`）。

##### itemIds

readonly `string`[]

候选物品 id 列表。

#### Returns

`Promise`\<`ReadonlySet`\<`string`\>\>

已收藏物品 id 集合；空入参返回空集。

***

### getItemExpiries()

```ts
getItemExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>>;
```

批量读取物品级到期日（无批次时临期派生用）。

#### Parameters

##### familyId

`string`

##### itemIds

readonly `string`[]

#### Returns

`Promise`\<`Map`\<`string`, `string` \| `null`\>\>

***

### getSearchProjection()

```ts
getSearchProjection(scope: ItemScope, itemId: string): Promise<ItemSearchProjection | null>;
```

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

#### Returns

`Promise`\<[`ItemSearchProjection`](../interfaces/ItemSearchProjection.md) \| `null`\>

***

### getSearchProjections()

```ts
getSearchProjections(scope: ItemScope, itemIds: readonly string[]): Promise<(ItemSearchProjection | null)[]>;
```

批量读取检索投影（顺序与入参一致，缺失/跨家庭项为 null，不抛错）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### itemIds

readonly `string`[]

物品 id 列表（≤1000）。

#### Returns

`Promise`\<([`ItemSearchProjection`](../interfaces/ItemSearchProjection.md) \| `null`)[]\>

与 itemIds 等长的投影数组。

#### Throws

ItemDomainError 未注入位置读取端口（INTERNAL）。

***

### history()

```ts
history(
   scope: ItemScope, 
   itemId: string, 
   cursor: string | undefined, 
   limit: number
): Promise<Record<string, unknown>>;
```

历史投影（事件 + 移动 + 库存流水 + 借还记录；keyset 用 offset cursor）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### cursor

`string` \| `undefined`

##### limit

`number`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### issueLabel()

```ts
protected issueLabel(
   tx: Tx, 
   scope: ItemScope, 
   entityType: "item" | "container", 
   entityId: string, 
   entityName: string, 
   meta: ItemMeta
): Promise<void>;
```

同事务为新建实体发码并绑定（创建即发码；标签端口未注入时跳过，仅测试隔离场景）。

#### Parameters

##### tx

[`Tx`](../interfaces/Tx.md)

物品创建/拆分事务。

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域。

##### entityType

`"item"` \| `"container"`

实体类型。

##### entityId

`string`

实体 id。

##### entityName

`string`

实体名称（绑定快照）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息（审计 requestId）。

#### Returns

`Promise`\<`void`\>

#### Throws

LabelDomainError 发码失败（序列耗尽等）→ 整个创建事务回滚。

#### Inherited from

`ItemServiceCore.issueLabel`

***

### list()

```ts
list(
   scope: ItemScope, 
   filter: ItemsFilter, 
   cursor: string | undefined, 
   limit: number
): Promise<Record<string, unknown>>;
```

物品列表（keyset 分页；inbox 与 trash 互斥由路由层校验）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### filter

[`ItemsFilter`](../interfaces/ItemsFilter.md)

##### cursor

`string` \| `undefined`

##### limit

`number`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### lockInventoryItem()

```ts
lockInventoryItem(
   tx: SqlExecutor, 
   familyId: string, 
   itemId: string
): Promise<
  | {
  deletedAt: string | null;
  expiresAt: string | null;
  id: string;
  quantity: number;
  status: string;
  unit: string;
  version: number;
}
| null>;
```

库存模块端口：锁定物品行（调用方事务内），供库存原子操作读取数量/单位/版本。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务句柄。

##### familyId

`string`

家庭作用域。

##### itemId

`string`

物品 id。

#### Returns

`Promise`\<
  \| \{
  `deletedAt`: `string` \| `null`;
  `expiresAt`: `string` \| `null`;
  `id`: `string`;
  `quantity`: `number`;
  `status`: `string`;
  `unit`: `string`;
  `version`: `number`;
\}
  \| `null`\>

快照；不存在返回 null（软删由调用方按 deletedAt 判断）。

***

### move()

```ts
move(
   scope: ItemScope, 
   itemId: string, 
   input: {
  placement?: {
     column: number;
     layer: number;
     units: number;
  };
  to:   | {
     cellKey: string;
   }
     | {
     containerId: string;
   }
     | {
     inbox: true;
   };
}, 
   expectedVersion: number, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

移动物品（If-Match；inbox 清空位置=待归位；写 item_moves）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### input

###### placement?

\{
  `column`: `number`;
  `layer`: `number`;
  `units`: `number`;
\} = `...`

目标为格位时的叠放坐标（可选）。

###### placement.column

`number` = `...`

同层列序。

###### placement.layer

`number` = `...`

层号。

###### placement.units

`number` = `...`

占位单位（1–4）。

###### to

  \| \{
  `cellKey`: `string`;
\}
  \| \{
  `containerId`: `string`;
\}
  \| \{
  `inbox`: `true`;
\} = `...`

目标位置：格位 / 容器 / 待归位。

##### expectedVersion

`number`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### patch()

```ts
patch(
   scope: ItemScope, 
   itemId: string, 
   input: {
  attributes?: Record<string, unknown>;
  barcode?: string | null;
  brand?: string | null;
  categoryId?: string | null;
  color?: string | null;
  currency?: string | null;
  description?: string | null;
  dimensionsCm?:   | {
     d: number;
     h: number;
     w: number;
   }
     | null;
  expiresAt?: string | null;
  manufacturer?: string | null;
  material?: string | null;
  modelName?: string | null;
  name?: string;
  packaging?:   | {
     base: string;
     inner: string;
     level: "outer" | "inner" | "base";
     outer: string;
     perInner: number;
     perOuter: number;
   }
     | null;
  purchaseDate?: string | null;
  purchasePriceCents?: number | null;
  quantity?: number;
  specs?: {
     label: string;
     value: string;
  }[];
  status?: "stored" | "lost" | "discarded" | "donated" | "wishlist";
  tagIds?: string[];
  unit?: string;
  warrantyUntil?: string | null;
}, 
   expectedVersion: number, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

更新物品属性（If-Match；位置/照片/库存/批次走各自端点）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### input

###### attributes?

`Record`\<`string`, `unknown`\> = `...`

扩展属性（整体替换）。

###### barcode?

`string` \| `null` = `...`

条码（可空）。

###### brand?

`string` \| `null` = `...`

品牌（可空）。

###### categoryId?

`string` \| `null` = `...`

分类 id（可空）。

###### color?

`string` \| `null` = `...`

颜色（可空）。

###### currency?

`string` \| `null` = `...`

币种（可空）。

###### description?

`string` \| `null` = `...`

描述（可空）。

###### dimensionsCm?

  \| \{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\}
  \| `null` = `...`

尺寸（cm，可空）。

###### expiresAt?

`string` \| `null` = `...`

非库存型物品有效期（可空）。

###### manufacturer?

`string` \| `null` = `...`

厂家（≤80 字符，可空）。

###### material?

`string` \| `null` = `...`

材质（可空）。

###### modelName?

`string` \| `null` = `...`

型号（≤80 字符，可空）。

###### name?

`string` = `...`

名称（可选）。

###### packaging?

  \| \{
  `base`: `string`;
  `inner`: `string`;
  `level`: `"outer"` \| `"inner"` \| `"base"`;
  `outer`: `string`;
  `perInner`: `number`;
  `perOuter`: `number`;
\}
  \| `null` = `...`

计量链（可空）。

###### purchaseDate?

`string` \| `null` = `...`

购买日期（可空）。

###### purchasePriceCents?

`number` \| `null` = `...`

购买价格（分，可空）。

###### quantity?

`number` = `...`

集合件数（仅无库存语义物品可改）。

###### specs?

\{
  `label`: `string`;
  `value`: `string`;
\}[] = `...`

规格列表（≤20）。

###### status?

`"stored"` \| `"lost"` \| `"discarded"` \| `"donated"` \| `"wishlist"` = `...`

状态（不含 lent；lent 只能由借出接口写入）。

###### tagIds?

`string`[] = `...`

标签 id 列表（≤20）。

###### unit?

`string` = `...`

计量单位（1–10 字符；有库存记录的物品不可改，单位由库存维护）。

###### warrantyUntil?

`string` \| `null` = `...`

保修截止自然日（可空）。

##### expectedVersion

`number`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### patchModel()

```ts
patchModel(
   scope: ItemScope, 
   itemId: string, 
   input: {
  modelId: string | null;
  overrides?: {
     params?: Record<string, string | number | boolean>;
     primaryColor?: string;
     rotationY?: number;
     scale?: number;
  };
  revisionDigest: string | null;
}, 
   expectedVersion: number, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

绑定/换绑/清除物品模型（`If-Match` 版本前置；不删除物品）。

规则：目标 `revisionDigest` 必须是模型当前发布 revision（或物品已绑定的 revision，重复提交幂等）；
模型可见性（system / 本家庭）与内容可用性由模型库只读适配校验；同事务写入绑定与历史事件，
失败整体回滚并保留原绑定。`modelId=null && revisionDigest=null` 表示解绑。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭/成员作用域。

##### itemId

`string`

物品 id。

##### input

绑定请求（modelId/revisionDigest/overrides）。

###### modelId

`string` \| `null` = `...`

目标模型 id；解绑时为 null。

###### overrides?

\{
  `params?`: `Record`\<`string`, `string` \| `number` \| `boolean`\>;
  `primaryColor?`: `string`;
  `rotationY?`: `number`;
  `scale?`: `number`;
\} = `...`

覆盖参数（缺省保留原值）。

###### overrides.params?

`Record`\<`string`, `string` \| `number` \| `boolean`\> = `...`

模型参数覆盖（数值/字符串/布尔）。

###### overrides.primaryColor?

`string` = `...`

主色覆盖（≤20 字符）。

###### overrides.rotationY?

`number` = `...`

绕 Y 轴朝向（0–360 度）。

###### overrides.scale?

`number` = `...`

缩放（0.6–1.7）。

###### revisionDigest

`string` \| `null` = `...`

目标 revision 内容摘要（`sha256:`）；解绑时为 null。

##### expectedVersion

`number`

`If-Match` 期望版本。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

更新后的物品 DTO。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 不可见；422 规则/内容不满足；409 版本冲突。

***

### photoUrls()

```ts
protected photoUrls(): {
  contentUrl(fileId: string): string;
  thumbUrl(fileId: string): string;
};
```

照片 URL 提供者（未注入媒体端口时回落固定内容路由）。

#### Returns

```ts
{
  contentUrl(fileId: string): string;
  thumbUrl(fileId: string): string;
}
```

##### contentUrl()

```ts
contentUrl(fileId: string): string;
```

###### Parameters

###### fileId

`string`

###### Returns

`string`

##### thumbUrl()

```ts
thumbUrl(fileId: string): string;
```

###### Parameters

###### fileId

`string`

###### Returns

`string`

#### Inherited from

`ItemServiceCore.photoUrls`

***

### pool()

```ts
protected pool(): {
  query: never;
};
```

只读执行器。

#### Returns

```ts
{
  query: never;
}
```

##### query

```ts
query: never;
```

#### Inherited from

`ItemServiceCore.pool`

***

### purge()

```ts
purge(
   scope: ItemScope, 
   itemId: string, 
   meta: ItemMeta
): Promise<void>;
```

彻底删除物品（管理；P1 边界）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`void`\>

***

### raiseConflict()

```ts
protected raiseConflict(
   tx: Queryable, 
   scope: ItemScope, 
   itemId: string
): Promise<never>;
```

409 冲突：拉取当前版本并附 current/currentVersion；物品已不存在/已删除时 404。

#### Parameters

##### tx

`Queryable`

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

#### Returns

`Promise`\<`never`\>

#### Inherited from

`ItemServiceCore.raiseConflict`

***

### remove()

```ts
remove(
   scope: ItemScope, 
   itemId: string, 
   expectedVersion: number, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

软删物品（回收站；返回递增版本与删除时间）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### expectedVersion

`number`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### restore()

```ts
restore(
   scope: ItemScope, 
   itemId: string, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

恢复软删物品（管理）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### returnItem()

```ts
returnItem(
   scope: ItemScope, 
   itemId: string, 
   _input: {
  note?: string | null;
}, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

归还物品（MVP）：保留最近一条未归还记录的归还时间/归还人，状态置回 `stored`。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

家庭作用域（editor 及以上）。

##### itemId

`string`

物品 id。

##### \_input

归还备注（可空；当前实现不消费）。

###### note?

`string` \| `null`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

`ReturnResponse`（物品详情 + 借出记录摘要）。

#### Throws

[ItemDomainError](ItemDomainError.md) 404 物品不存在；409 无未归还记录/版本冲突。

***

### setFavorite()

```ts
setFavorite(
   scope: ItemScope, 
   itemId: string, 
   isFavorite: boolean, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

收藏切换（成员级）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### isFavorite

`boolean`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### split()

```ts
split(
   scope: ItemScope, 
   itemId: string, 
   input: {
  splitCount: number;
}, 
   expectedVersion: number, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

集合拆分（数量守恒：源数量减少 splitCount，生成 splitCount 个数量 1 的新物品）。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### input

###### splitCount

`number` = `...`

拆出数量（1–999）。

##### expectedVersion

`number`

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### syncInventoryQuantity()

```ts
syncInventoryQuantity(
   tx: SqlExecutor, 
   familyId: string, 
   itemId: string, 
   quantity: number, 
   now: Date
): Promise<{
  deletedAt: string | null;
  expiresAt: string | null;
  id: string;
  quantity: number;
  status: string;
  unit: string;
  version: number;
}>;
```

库存模块端口：同步 items.quantity=remaining 并递增版本（调用方事务内）。

#### Parameters

##### tx

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务句柄。

##### familyId

`string`

家庭作用域。

##### itemId

`string`

物品 id。

##### quantity

`number`

新数量（=库存 remaining）。

##### now

`Date`

当前时间。

#### Returns

`Promise`\<\{
  `deletedAt`: `string` \| `null`;
  `expiresAt`: `string` \| `null`;
  `id`: `string`;
  `quantity`: `number`;
  `status`: `string`;
  `unit`: `string`;
  `version`: `number`;
\}\>

更新后快照。

***

### updatePhoto()

```ts
updatePhoto(
   scope: ItemScope, 
   itemId: string, 
   photoId: string, 
   patch: {
  isPrimary?: boolean;
  sortOrder?: number;
}, 
   meta: ItemMeta
): Promise<Record<string, unknown>>;
```

更新照片排序/主图。

#### Parameters

##### scope

[`ItemScope`](../interfaces/ItemScope.md)

##### itemId

`string`

##### photoId

`string`

##### patch

###### isPrimary?

`boolean` = `...`

是否设为主图（可选）。

###### sortOrder?

`number` = `...`

新排序键（可选）。

##### meta

[`ItemMeta`](../interfaces/ItemMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>
