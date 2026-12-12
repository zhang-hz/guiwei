# Function: selectClayRevision()

```ts
function selectClayRevision(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<ClayRevisionRow | null>;
```

按 `(model_id, revision)` 读取 revision。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

模型 id。

### revision

`number`

revision 号。

## Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md) \| `null`\>

revision 行或 null。
