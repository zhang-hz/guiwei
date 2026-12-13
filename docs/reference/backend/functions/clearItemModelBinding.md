# Function: clearItemModelBinding()

```ts
function clearItemModelBinding(executor: SqlExecutor, input: ClearItemModelInput): Promise<void>;
```

在调用方事务内清除物品模型绑定（解绑；不删除物品）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

物品写事务执行器。

### input

`ClearItemModelInput`

解绑输入。

## Returns

`Promise`\<`void`\>

## Throws

[ItemBindingError](../classes/ItemBindingError.md) 物品不存在/跨家庭（404）或版本 CAS 失败（409）。
