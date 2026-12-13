# Function: requireLibraryState()

```ts
function requireLibraryState(executor: ModelLibrarySqlExecutor): Promise<LibraryStateRow>;
```

读取并锁定环境状态（任何需要目录版本/当前 profile 的写命令都必须先取）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

## Returns

`Promise`\<[`LibraryStateRow`](../interfaces/LibraryStateRow.md)\>

环境状态行。

## Throws

import('./errors.js').ModelLibraryError 状态行缺失时 `NOT_READY`。
