# Function: selectReleaseStatusCounts()

```ts
function selectReleaseStatusCounts(executor: ModelLibrarySqlExecutor): Promise<ReleaseStatusCounts>;
```

读取发行链只读状态计数（CLI status）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`ReleaseStatusCounts`](../interfaces/ReleaseStatusCounts.md)\>

计数快照。
