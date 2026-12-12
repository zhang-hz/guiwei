# Function: applyInitialStock()

```ts
function applyInitialStock(tx: Queryable, input: InitialStockInput): Promise<void>;
```

写入初始库存与批次（调用方事务内）。

## Parameters

### tx

[`Queryable`](../type-aliases/Queryable.md)

事务执行器。

### input

[`InitialStockInput`](../interfaces/InitialStockInput.md)

家庭/物品/初始库存与批次。

## Returns

`Promise`\<`void`\>

## Throws

InventoryDomainError 422 `QUANTITY_MANAGED_BY_INVENTORY`/`VALIDATION_FAILED`/
`LOT_STATE_INVALID`/`UNIT_CHAIN_INVALID`，或 409 `CONFLICT`（批次号 + 到期日重复）。

## Remarks

先完成全部校验再写入；批次重复在写库前拦截，避免触发唯一约束后事务进入 aborted 状态。
