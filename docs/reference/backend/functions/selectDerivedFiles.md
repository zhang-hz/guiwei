# Function: selectDerivedFiles()

```ts
function selectDerivedFiles(executor: SqlExecutor, sourceFileId: string): Promise<readonly FileRow[]>;
```

查询由某源文件派生的文件行（按 meta.sourceFileId）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### sourceFileId

`string`

## Returns

`Promise`\<readonly [`FileRow`](../interfaces/FileRow.md)[]\>
