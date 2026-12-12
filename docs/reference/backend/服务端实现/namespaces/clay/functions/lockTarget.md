# Function: lockTarget()

```ts
function lockTarget(executor: ModelLibrarySqlExecutor, targetId: string): Promise<ModelTargetRow | null>;
```

锁定 target 行（`SELECT ... FOR UPDATE`）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### targetId

`string`

target id。

## Returns

`Promise`\<[`ModelTargetRow`](../interfaces/ModelTargetRow.md) \| `null`\>

target 行；不存在返回 null。
