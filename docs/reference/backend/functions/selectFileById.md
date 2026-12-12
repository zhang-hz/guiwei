# Function: selectFileById()

```ts
function selectFileById(executor: SqlExecutor, fileId: string): Promise<FileRow | null>;
```

按 ID 读取文件（worker/系统用途，不做家庭过滤；调用方负责权限）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### fileId

`string`

## Returns

`Promise`\<[`FileRow`](../interfaces/FileRow.md) \| `null`\>
