# Function: lockLibraryState()

```ts
function lockLibraryState(executor: ModelLibrarySqlExecutor): Promise<LibraryStateRow>;
```

锁定并读取环境状态单例行（`SELECT ... FOR UPDATE`）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`LibraryStateRow`](../interfaces/LibraryStateRow.md)\>

环境状态行。

## Throws

import('./errors.js').ModelLibraryError 行缺失时 `NOT_READY`（fail-closed）。
