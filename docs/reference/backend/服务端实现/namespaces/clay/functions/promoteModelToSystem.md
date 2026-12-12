# Function: promoteModelToSystem()

```ts
function promoteModelToSystem(
   executor: ModelLibrarySqlExecutor, 
   modelId: string, 
   expectedVersion: number, 
   now: Date
): Promise<ModelRow | null>;
```

把模型原地提升为系统作用域（不复制模型/revision，不移动当前指针）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

### expectedVersion

`number`

期望版本。

### now

`Date`

更新时间。

## Returns

`Promise`\<[`ModelRow`](../interfaces/ModelRow.md) \| `null`\>

更新后的模型行；版本不匹配返回 null。
