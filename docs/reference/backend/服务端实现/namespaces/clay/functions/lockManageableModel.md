# Function: lockManageableModel()

```ts
function lockManageableModel(
   tx: Tx, 
   actor: ModelLibraryActor, 
   modelId: string
): Promise<ModelRow>;
```

锁定模型并校验执行者可管理；不存在→404，无权限→403。

## Parameters

### tx

[`Tx`](../../../../interfaces/Tx.md)

事务句柄。

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### modelId

`string`

模型 id。

## Returns

`Promise`\<[`ModelRow`](../interfaces/ModelRow.md)\>

已锁定的模型行。

## Throws

import('./errors.js').ModelLibraryError 404/403。
