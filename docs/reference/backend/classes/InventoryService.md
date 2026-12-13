# Class: InventoryService

库存服务。

## Constructors

### Constructor

```ts
new InventoryService(options: InventoryServiceOptions): InventoryService;
```

#### Parameters

##### options

[`InventoryServiceOptions`](../interfaces/InventoryServiceOptions.md)

UoW、items 端口与可注入时钟/阈值。

#### Returns

`InventoryService`

## Methods

### adjust()

```ts
adjust(
   scope: InventoryScope, 
   itemId: string, 
   input: {
  lotCounts?: {
     lotId: string;
     quantity: number;
  }[];
  note: string;
  remaining: number;
}, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<StockMutationResult>;
```

盘点调整（差额写 adjust 流水）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### input

###### lotCounts?

\{
  `lotId`: `string`;
  `quantity`: `number`;
\}[]

###### note

`string`

###### remaining

`number`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`StockMutationResult`](../interfaces/StockMutationResult.md)\>

***

### getInventory()

```ts
getInventory(scope: InventoryScope, itemId: string): Promise<Record<string, unknown>>;
```

读取库存（不存在库存能力 → 422 INVENTORY_NOT_ENABLED）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### listLogs()

```ts
listLogs(
   scope: InventoryScope, 
   itemId: string, 
   cursor: string | undefined, 
   limit: number
): Promise<Record<string, unknown>>;
```

流水列表（offset 游标）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### cursor

`string` \| `undefined`

##### limit

`number`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### patchThreshold()

```ts
patchThreshold(
   scope: InventoryScope, 
   itemId: string, 
   lowThreshold: number | null, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<Record<string, unknown>>;
```

修改低库存阈值（If-Match 库存版本）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### lowThreshold

`number` \| `null`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### readForItem()

```ts
readForItem(
   familyId: string, 
   itemId: string, 
   db?: Queryable
): Promise<{
  inventory: Record<string, unknown> | null;
  lots: Record<string, unknown>[];
}>;
```

读取物品库存与批次（items DTO 回填用；无库存能力时返回 null/[]，不抛错）。

#### Parameters

##### familyId

`string`

家庭作用域。

##### itemId

`string`

物品 id。

##### db?

[`Queryable`](../type-aliases/Queryable.md)

可选事务执行器（物品创建事务内回填读自己的未提交写入）；缺省用连接池。

#### Returns

`Promise`\<\{
  `inventory`: `Record`\<`string`, `unknown`\> \| `null`;
  `lots`: `Record`\<`string`, `unknown`\>[];
\}\>

。

***

### repack()

```ts
repack(
   scope: InventoryScope, 
   itemId: string, 
   input: {
  count: number;
  from: "outer" | "inner" | "base";
  to: "outer" | "inner" | "base";
}, 
   meta: InventoryMeta
): Promise<StockMutationResult>;
```

拆零（P1 边界：端点保留，首版未启用计量链拆零）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### input

###### count

`number`

###### from

`"outer"` \| `"inner"` \| `"base"`

###### to

`"outer"` \| `"inner"` \| `"base"`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`StockMutationResult`](../interfaces/StockMutationResult.md)\>

***

### restock()

```ts
restock(
   scope: InventoryScope, 
   itemId: string, 
   input: {
  amount: number;
  batchNo?: string | null;
  expiresAt?: string | null;
  note?: string | null;
}, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<StockMutationResult>;
```

补货（total 与 remaining 同增；可指定批次）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### input

###### amount

`number`

###### batchNo?

`string` \| `null`

###### expiresAt?

`string` \| `null`

###### note?

`string` \| `null`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`StockMutationResult`](../interfaces/StockMutationResult.md)\>

***

### take()

```ts
take(
   scope: InventoryScope, 
   itemId: string, 
   input: {
  amount: number;
  note?: string | null;
}, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<StockMutationResult>;
```

取用（FEFO 扣减，不能超卖）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### input

###### amount

`number`

###### note?

`string` \| `null`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`StockMutationResult`](../interfaces/StockMutationResult.md)\>
