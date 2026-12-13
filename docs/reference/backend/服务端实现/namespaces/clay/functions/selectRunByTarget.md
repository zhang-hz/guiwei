# Function: selectRunByTarget()

```ts
function selectRunByTarget(executor: ModelLibrarySqlExecutor, targetId: string): Promise<ModelRunRow | null>;
```

按 target 读取 run（0..1）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### targetId

`string`

target id。

## Returns

`Promise`\<[`ModelRunRow`](../interfaces/ModelRunRow.md) \| `null`\>

run 行；不存在返回 null。
