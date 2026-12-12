# Function: listAllStorageKeys()

```ts
function listAllStorageKeys(executor: SqlExecutor): Promise<ReadonlySet<string>>;
```

查询全部文件 storage_key（GC 判断对象是否仍被引用）。

## Parameters

### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

## Returns

`Promise`\<`ReadonlySet`\<`string`\>\>
