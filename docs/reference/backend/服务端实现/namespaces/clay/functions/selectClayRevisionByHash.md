# Function: selectClayRevisionByHash()

```ts
function selectClayRevisionByHash(
   executor: SqlExecutor, 
   modelId: string, 
   revisionHash: string
): Promise<ClayRevisionRow | null>;
```

按内容哈希读取同模型既有 revision（去重）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

模型 id。

### revisionHash

`string`

revision 哈希（64 位十六进制）。

## Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md) \| `null`\>

revision 行或 null。
