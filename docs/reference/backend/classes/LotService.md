# Class: LotService

批次服务。

## Constructors

### Constructor

```ts
new LotService(options: LotServiceOptions): LotService;
```

#### Parameters

##### options

[`LotServiceOptions`](../interfaces/LotServiceOptions.md)

UoW、items 端口与可注入时钟。

#### Returns

`LotService`

## Methods

### createLot()

```ts
createLot(
   scope: InventoryScope, 
   itemId: string, 
   input: {
  batchNo?: string | null;
  expiresAt?: string | null;
  note?: string | null;
  quantity: number;
}, 
   meta: InventoryMeta
): Promise<LotListResult>;
```

创建批次（首次批次把当前 remaining 转为初始批次）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### input

###### batchNo?

`string` \| `null`

###### expiresAt?

`string` \| `null`

###### note?

`string` \| `null`

###### quantity

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`LotListResult`](../interfaces/LotListResult.md)\>

***

### deleteLot()

```ts
deleteLot(
   scope: InventoryScope, 
   itemId: string, 
   lotId: string, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<LotListResult>;
```

删除批次（等价 quantity=0，写 adjust 流水）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### lotId

`string`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`LotListResult`](../interfaces/LotListResult.md)\>

***

### fefoSuggestion()

```ts
fefoSuggestion(
   scope: InventoryScope, 
   itemId: string, 
   amount: number
): Promise<Record<string, unknown>>;
```

FEFO 建议（只读，不修改批次/不产生流水）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### amount

`number`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### listLots()

```ts
listLots(scope: InventoryScope, itemId: string): Promise<LotListResult>;
```

列出批次（按到期日 NULLS LAST）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

#### Returns

`Promise`\<[`LotListResult`](../interfaces/LotListResult.md)\>

***

### patchLot()

```ts
patchLot(
   scope: InventoryScope, 
   itemId: string, 
   lotId: string, 
   input: {
  batchNo?: string | null;
  expiresAt?: string | null;
  note?: string | null;
  quantity?: number;
}, 
   expectedVersion: number, 
   meta: InventoryMeta
): Promise<LotListResult>;
```

修改批次（quantity=0 = 删除并写 adjust 流水）。

#### Parameters

##### scope

[`InventoryScope`](../interfaces/InventoryScope.md)

##### itemId

`string`

##### lotId

`string`

##### input

###### batchNo?

`string` \| `null`

###### expiresAt?

`string` \| `null`

###### note?

`string` \| `null`

###### quantity?

`number`

##### expectedVersion

`number`

##### meta

[`InventoryMeta`](../interfaces/InventoryMeta.md)

#### Returns

`Promise`\<[`LotListResult`](../interfaces/LotListResult.md)\>
