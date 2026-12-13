# Function: bindItemModel()

```ts
function bindItemModel(executor: SqlExecutor, input: BindItemModelInput): Promise<void>;
```

在调用方事务内绑定/换绑物品模型。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

物品写事务执行器。

### input

`BindItemModelInput`

绑定输入（含当前绑定快照）。

## Returns

`Promise`\<`void`\>

## Throws

[ItemDomainError](../classes/ItemDomainError.md) 404 不可见、422 规则/内容不满足。

## Throws

[ItemBindingError](../classes/ItemBindingError.md) 版本 CAS 失败（CONFLICT，`statusCode=409`）。
