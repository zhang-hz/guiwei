# Function: updateClayRevisionDerived()

```ts
function updateClayRevisionDerived(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number, 
   patch: {
  previewFileIds?: readonly string[];
  renderKey?: string | null;
  reviewSummary?: unknown;
  status?: "deprecated" | "archived" | "available";
  thumbFileId?: string | null;
}
): Promise<void>;
```

revision 派生列更新（内容列/哈希列禁止 UPDATE）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### modelId

`string`

模型 id。

### revision

`number`

revision 号。

### patch

派生列（状态/渲染键/缩略图/预览/评价摘要）。

#### previewFileIds?

readonly `string`[]

#### renderKey?

`string` \| `null`

#### reviewSummary?

`unknown`

#### status?

`"deprecated"` \| `"archived"` \| `"available"`

#### thumbFileId?

`string` \| `null`

## Returns

`Promise`\<`void`\>
