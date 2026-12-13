# Function: listBatches()

```ts
function listBatches(
   executor: ModelLibrarySqlExecutor, 
   filter: {
  familyId: string | null;
  familyWrite: boolean;
  isAdmin: boolean;
  modelId: string | null;
}, 
   cursor: 
  | {
  id: string;
  updatedAt: Date;
}
  | null, 
   fetchLimit: number
): Promise<ModelBatchRow[]>;
```

分页读取批次列表（仅返回包含执行者可见/可管理模型 target 的批次；`updatedAt DESC, id DESC`）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### filter

模型过滤与可见性谓词参数（`modelId`/`isAdmin`/`familyId`/`familyWrite`）。

#### familyId

`string` \| `null`

#### familyWrite

`boolean`

#### isAdmin

`boolean`

#### modelId

`string` \| `null`

### cursor

  \| \{
  `id`: `string`;
  `updatedAt`: `Date`;
\}
  \| `null`

游标（首页为 null）。

### fetchLimit

`number`

查询条数（调用方多取一条判断 hasMore）。

## Returns

`Promise`\<[`ModelBatchRow`](../interfaces/ModelBatchRow.md)[]\>

批次行。
