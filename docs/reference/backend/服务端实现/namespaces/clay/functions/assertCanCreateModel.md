# Function: assertCanCreateModel()

```ts
function assertCanCreateModel(actor: ModelLibraryActor, scope: "family" | "system"): void;
```

断言执行者可以创建目标作用域的模型。

家庭作用域要求会话家庭可写；系统作用域要求管理员；`scope=family` 不读取请求体家庭标识。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### scope

`"family"` \| `"system"`

目标作用域。

## Returns

`void`

## Throws

import('./errors.js').ModelLibraryError 无权限时 403，缺少家庭时 403。
