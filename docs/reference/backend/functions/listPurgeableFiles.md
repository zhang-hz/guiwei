# Function: listPurgeableFiles()

```ts
function listPurgeableFiles(
   executor: SqlExecutor, 
   olderThan: Date, 
   limit: number
): Promise<readonly FileRow[]>;
```

列出可物理清理的软删文件（超过宽限期且无引用）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### olderThan

`Date`

### limit

`number`

## Returns

`Promise`\<readonly [`FileRow`](../interfaces/FileRow.md)[]\>
