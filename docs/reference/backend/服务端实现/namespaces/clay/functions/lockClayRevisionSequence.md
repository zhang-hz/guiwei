# Function: lockClayRevisionSequence()

```ts
function lockClayRevisionSequence(executor: SqlExecutor, modelId: string): Promise<number>;
```

取得模型下一个 revision 号（advisory lock 保证同模型串行分配）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

## Returns

`Promise`\<`number`\>

下一个 revision 号（从 1 开始）。
