# Function: deleteThirdPartyProductRow()

```ts
function deleteThirdPartyProductRow(executor: SqlExecutor, productId: string): Promise<void>;
```

硬删除第三方缓存商品与其条码映射（调用方已在同一事务内锁行并校验版本）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

系统事务执行器。

### productId

`string`

商品 id。

## Returns

`Promise`\<`void`\>
