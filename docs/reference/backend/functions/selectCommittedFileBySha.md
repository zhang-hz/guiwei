# Function: selectCommittedFileBySha()

```ts
function selectCommittedFileBySha(
   executor: SqlExecutor, 
   sha256Hex: string, 
   familyId: string | null
): Promise<FileRow | null>;
```

按内容哈希查询已提交文件（可选家庭过滤；全局唯一时用于跨家庭冲突判定）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### sha256Hex

`string`

### familyId

`string` \| `null`

## Returns

`Promise`\<[`FileRow`](../interfaces/FileRow.md) \| `null`\>
