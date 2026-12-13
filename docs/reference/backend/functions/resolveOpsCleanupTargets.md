# Function: resolveOpsCleanupTargets()

```ts
function resolveOpsCleanupTargets(payload: unknown): readonly (
  | "media-expired"
  | "media-references"
  | "jobs-retention"
  | "runs-retention"
  | "idempotency-retention"
  | "auth-throttle"
  | "auth-pair"
  | "lifecycle-expired"
  | "admin-import"
  | "export-retention"
  | "items-trash"
  | "spaces-trash"
  | "family-deletion"
  | "notifications-retention"
  | "audit-retention"
  | "history-retention"
  | "render-retention"
  | "model-library")[];
```

校验调度 payload 中声明的目标集合。

## Parameters

### payload

`unknown`

`ops.cleanup` 任务 payload。

## Returns

readonly (
  \| `"media-expired"`
  \| `"media-references"`
  \| `"jobs-retention"`
  \| `"runs-retention"`
  \| `"idempotency-retention"`
  \| `"auth-throttle"`
  \| `"auth-pair"`
  \| `"lifecycle-expired"`
  \| `"admin-import"`
  \| `"export-retention"`
  \| `"items-trash"`
  \| `"spaces-trash"`
  \| `"family-deletion"`
  \| `"notifications-retention"`
  \| `"audit-retention"`
  \| `"history-retention"`
  \| `"render-retention"`
  \| `"model-library"`)[]

去重后的目标列表（保持声明顺序）；payload 未声明 targets 时返回全部目标。

## Remarks

定时器必须传入全部目标；手工重放允许子集，但未知目标一律拒绝（fail-closed），
避免拼错目标名被静默跳过。

## Throws

声明了未知目标时抛出（由 handler 转为不可重试任务失败）。
