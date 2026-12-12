# Function: selectClayRevisions()

```ts
function selectClayRevisions(executor: SqlExecutor, modelId: string): Promise<ClayRevisionRow[]>;
```

读取模型全部 revision（新→旧）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

模型 id。

## Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)[]\>

revision 行（按 revision 降序）。
