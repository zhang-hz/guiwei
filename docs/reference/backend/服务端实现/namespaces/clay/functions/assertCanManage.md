# Function: assertCanManage()

```ts
function assertCanManage(actor: ModelLibraryActor, model: Pick<ModelRow, "scope" | "family_id">): void;
```

断言执行者可以管理模型。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"scope"` \| `"family_id"`\>

模型行。

## Returns

`void`

## Throws

import('./errors.js').ModelLibraryError 无权限时 403。
