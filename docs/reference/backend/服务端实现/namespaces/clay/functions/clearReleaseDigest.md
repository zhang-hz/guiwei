# Function: clearReleaseDigest()

```ts
function clearReleaseDigest(executor: ModelLibrarySqlExecutor): Promise<void>;
```

置空 `current_release_digest`（系统当前集偏离最近导入发行物时）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<`void`\>
