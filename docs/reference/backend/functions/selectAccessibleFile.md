# Function: selectAccessibleFile()

```ts
function selectAccessibleFile(
   executor: SqlExecutor, 
   fileId: string, 
   familyId: string
): Promise<FileRow | null>;
```

按 ID 读取可访问文件（家庭可见：本家庭或系统文件；只返回已提交）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### fileId

`string`

### familyId

`string`

## Returns

`Promise`\<[`FileRow`](../interfaces/FileRow.md) \| `null`\>
