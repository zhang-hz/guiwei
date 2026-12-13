# Function: assertCanManageEnvironment()

```ts
function assertCanManageEnvironment(actor: ModelLibraryActor): void;
```

断言执行者可以执行环境级管理命令。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

## Returns

`void`

## Throws

import('./errors.js').ModelLibraryError 非管理员时 403。
