# Function: lockModelLibraryWrite()

```ts
function lockModelLibraryWrite(executor: ModelLibrarySqlExecutor): Promise<void>;
```

获取全局模型库写锁；失败 409 `MODEL_RELEASE_LOCKED`。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<`void`\>

## Throws

import('./errors.js').ModelLibraryError 锁不可得时 409。
