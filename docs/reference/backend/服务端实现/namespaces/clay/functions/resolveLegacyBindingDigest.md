# Function: resolveLegacyBindingDigest()

```ts
function resolveLegacyBindingDigest(
   executor: SqlExecutor, 
   modelId: string, 
   legacyRevision: number
): Promise<string | null>;
```

解析旧序号绑定的摘要（迁移桥）；无映射返回 null。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

### modelId

`string`

模型 id。

### legacyRevision

`number`

旧 revision 序号。

## Returns

`Promise`\<`string` \| `null`\>

内容摘要或 null。
