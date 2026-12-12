# Function: isOpsCleanupTarget()

```ts
function isOpsCleanupTarget(value: string): value is "media-expired" | "media-references" | "jobs-retention" | "runs-retention" | "idempotency-retention" | "auth-throttle" | "auth-pair" | "lifecycle-expired" | "admin-import" | "export-retention" | "items-trash" | "spaces-trash" | "family-deletion" | "notifications-retention" | "audit-retention" | "history-retention" | "render-retention" | "model-library";
```

判断字符串是否为已实现的清理目标。

## Parameters

### value

`string`

待判定值。

## Returns

value is "media-expired" \| "media-references" \| "jobs-retention" \| "runs-retention" \| "idempotency-retention" \| "auth-throttle" \| "auth-pair" \| "lifecycle-expired" \| "admin-import" \| "export-retention" \| "items-trash" \| "spaces-trash" \| "family-deletion" \| "notifications-retention" \| "audit-retention" \| "history-retention" \| "render-retention" \| "model-library"

是已登记目标时返回 true（类型收窄）。
