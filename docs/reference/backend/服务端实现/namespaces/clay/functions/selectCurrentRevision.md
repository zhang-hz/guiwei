# Function: selectCurrentRevision()

```ts
function selectCurrentRevision(executor: ModelLibrarySqlExecutor, model: Pick<ModelRow, "id" | "current_revision_digest">): Promise<ModelRevisionRow | null>;
```

读取模型的当前发布 revision 行（当前指针为空返回 null）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"id"` \| `"current_revision_digest"`\>

模型行。

## Returns

`Promise`\<[`ModelRevisionRow`](../interfaces/ModelRevisionRow.md) \| `null`\>

当前 revision 行或 null。
