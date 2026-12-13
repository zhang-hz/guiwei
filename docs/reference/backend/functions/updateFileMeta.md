# Function: updateFileMeta()

```ts
function updateFileMeta(
   executor: SqlExecutor, 
   fileId: string, 
   meta: Readonly<Record<string, unknown>>
): Promise<void>;
```

更新文件 meta（缩略图派生引用等）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

### fileId

`string`

### meta

`Readonly`\<`Record`\<`string`, `unknown`\>\>

## Returns

`Promise`\<`void`\>
