# Function: assertModelVersion()

```ts
function assertModelVersion(model: ModelRow, expectedVersion: number): void;
```

断言模型版本与期望一致（`If-Match`）。

## Parameters

### model

[`ModelRow`](../interfaces/ModelRow.md)

当前模型行。

### expectedVersion

`number`

期望版本。

## Returns

`void`

## Throws

import('./errors.js').ModelLibraryError 不匹配时 409 `CONFLICT`（附当前版本）。
