# Function: selectModelCounts()

```ts
function selectModelCounts(executor: ModelLibrarySqlExecutor): Promise<ModelCounts>;
```

读取环境级模型/revision 计数（只读，供管理员状态与健康视图）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`ModelCounts`](../interfaces/ModelCounts.md)\>

计数快照。
