# Function: attachFileRef()

```ts
function attachFileRef(
   executor: SqlExecutor, 
   fileId: string, 
   ownerType: FileOwnerType, 
   ownerId: string
): Promise<void>;
```

登记文件引用（幂等；供 items/models 等模块在自身事务内调用）。

迁移 0016 把 `file_refs` 唯一键扩为 `(file_id, owner_type, owner_id, owner_revision)`
（`NULLS NOT DISTINCT`，模型资产按 revision 引用）；此处不区分 revision，显式写入 NULL 并按
四列推断冲突目标，避免旧三列 ON CONFLICT 在新 schema 下报 42P10。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### fileId

`string`

### ownerType

[`FileOwnerType`](../type-aliases/FileOwnerType.md)

### ownerId

`string`

## Returns

`Promise`\<`void`\>
