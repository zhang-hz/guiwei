# Function: normalizeModelTargetSpec()

```ts
function normalizeModelTargetSpec(spec: unknown): NormalizedModelTargetSpec;
```

校验并归一化生产规格（模型库 422 映射）。

## Parameters

### spec

`unknown`

`model_targets.spec` 原始 JSON。

## Returns

[`NormalizedModelTargetSpec`](../interfaces/NormalizedModelTargetSpec.md)

归一化规格（颜色小写、数组复制、缺省值补齐）。

## Throws

import('./errors.js').ModelLibraryError 形状/范围非法时 422 `VALIDATION_FAILED`。
