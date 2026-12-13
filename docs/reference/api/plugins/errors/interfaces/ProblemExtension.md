# Interface: ProblemExtension

Problem 扩展字段（按错误码按需携带）。

## Properties

### challengeState?

```ts
readonly challengeState?: 
  | "not_found"
  | "expired"
  | "consumed"
  | "purpose_mismatch"
  | "verify_failed"
  | "credential_duplicate";
```

挑战失败分类；仅 401 `AUTH_CHALLENGE_INVALID`，前端据此决定是否换新挑战重试。

***

### conflicts?

```ts
readonly conflicts?: {
  detail: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[];
```

模型库导入冲突清单；仅 `MODEL_RELEASE_CONFLICT` 携带。

#### detail

```ts
detail: string;
```

#### itemId?

```ts
itemId?: string;
```

#### kind

```ts
kind: string;
```

#### modelId?

```ts
modelId?: string;
```

***

### current?

```ts
readonly current?: unknown;
```

409 CONFLICT 的当前资源摘要。

***

### currentVersion?

```ts
readonly currentVersion?: number;
```

409 CONFLICT 的当前版本。

***

### errors?

```ts
readonly errors?: {
  code?:   | "AUTH_REQUIRED"
     | "INVALID_CREDENTIALS"
     | "AUTH_CHALLENGE_INVALID"
     | "RECOVERY_CODE_INVALID"
     | "PAIR_INVALID"
     | "PAIR_EXPIRED"
     | "PAIR_DENIED"
     | "PAIR_CONSUMED"
     | "PAIR_STEPUP_REQUIRED"
     | "SESSION_REVOKED"
     | "FORBIDDEN"
     | "BOOTSTRAP_CLOSED"
     | "NOT_FOUND"
     | "VALIDATION_FAILED"
     | "PHOTO_LIMIT_EXCEEDED"
     | "INVALID_CURSOR"
     | "PRECONDITION_REQUIRED"
     | "CONFLICT"
     | "IDEMPOTENCY_KEY_REUSED"
     | "FAMILY_EXISTS"
     | "LAST_OWNER_REQUIRED"
     | "FAMILY_DELETION_PENDING"
     | "INVITE_INVALID"
     | "STRUCTURE_INVALID"
     | "STRUCTURE_TOO_LARGE"
     | "STRUCTURE_ID_INVALID"
     | "STRUCTURE_CONFLICT"
     | "ROOM_NOT_EMPTY"
     | "MIGRATION_FAILED"
     | "PLACEMENT_INVALID"
     | "STACK_CONFLICT"
     | "LOCATION_INVALID"
     | "CONTAINER_DEPTH_EXCEEDED"
     | "ITEM_NOT_SPLITTABLE"
     | "QUANTITY_MANAGED_BY_INVENTORY"
     | "INVENTORY_NOT_ENABLED"
     | "STOCK_INSUFFICIENT"
     | "STOCK_CONFLICT"
     | "UNIT_CHAIN_INVALID"
     | "LOT_STATE_INVALID"
     | "PRODUCT_BARCODE_EXISTS"
     | "BARCODE_INVALID"
     | "BARCODE_CHECKSUM_FAILED"
     | "BARCODE_SYMBOLOGY_UNSUPPORTED"
     | "UNSUPPORTED_FORMAT"
     | "PAYLOAD_TOO_LARGE"
     | "UPLOAD_STATE_INVALID"
     | "STORAGE_FULL"
     | "RATE_LIMITED"
     | "QUOTA_EXCEEDED"
     | "AI_UNAVAILABLE"
     | "MODEL_VALIDATION_FAILED"
     | "MODEL_GENERATION_FAILED"
     | "MODEL_BUDGET_EXCEEDED"
     | "MODEL_REFERENCE_UNSUPPORTED"
     | "MODEL_NAME_CONFLICT"
     | "MODEL_NOT_REVIEWABLE"
     | "PREVIEW_CONFIRM_REQUIRED"
     | "PUBLISH_CONFLICT"
     | "RUN_NOT_WAITING_HUMAN"
     | "MODEL_SCOPE_INVALID"
     | "MODEL_TARGET_CONFLICT"
     | "MODEL_RUN_NOT_CANCELABLE"
     | "MODEL_REVIEW_CONFLICT"
     | "MODEL_REVISION_NOT_PUBLISHABLE"
     | "MODEL_NOT_PROMOTABLE"
     | "MODEL_IN_USE"
     | "MODEL_ASSET_INVALID"
     | "MODEL_PROFILE_PREFLIGHT_GAP"
     | "MODEL_PROFILE_PLAN_STALE"
     | "MODEL_RELEASE_INVALID"
     | "MODEL_RELEASE_CONFLICT"
     | "MODEL_RELEASE_PLAN_STALE"
     | "MODEL_RELEASE_LOCKED"
     | "JOB_NOT_CANCELABLE"
     | "CATALOG_UNAVAILABLE"
     | "NOT_READY"
     | "INTERNAL"
     | "CODE_INVALID"
     | "CODE_CHECKSUM_FAILED"
     | "CODE_NOT_FOUND"
     | "CODE_RETIRED"
     | "CODE_ALREADY_BOUND"
     | "CODE_TYPE_MISMATCH"
     | "CODE_SPACE_EXHAUSTED"
     | "CODE_INCONSISTENT"
     | "LABEL_TEMPLATE_INVALID"
     | "LABEL_SIZE_UNSUPPORTED"
     | "LABEL_FIELD_MISSING"
     | "LABEL_FONT_MISSING_GLYPH"
     | "LABEL_EXPORT_REQUIRED"
     | "LABEL_RENDER_KEY_STALE"
     | "LABEL_RENDER_FAILED";
  message: string;
  path: string;
}[];
```

字段级错误（VALIDATION_FAILED/领域 422）；与共享 Problem schema 的可变数组类型对齐。

#### code?

```ts
code?: 
  | "AUTH_REQUIRED"
  | "INVALID_CREDENTIALS"
  | "AUTH_CHALLENGE_INVALID"
  | "RECOVERY_CODE_INVALID"
  | "PAIR_INVALID"
  | "PAIR_EXPIRED"
  | "PAIR_DENIED"
  | "PAIR_CONSUMED"
  | "PAIR_STEPUP_REQUIRED"
  | "SESSION_REVOKED"
  | "FORBIDDEN"
  | "BOOTSTRAP_CLOSED"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "PHOTO_LIMIT_EXCEEDED"
  | "INVALID_CURSOR"
  | "PRECONDITION_REQUIRED"
  | "CONFLICT"
  | "IDEMPOTENCY_KEY_REUSED"
  | "FAMILY_EXISTS"
  | "LAST_OWNER_REQUIRED"
  | "FAMILY_DELETION_PENDING"
  | "INVITE_INVALID"
  | "STRUCTURE_INVALID"
  | "STRUCTURE_TOO_LARGE"
  | "STRUCTURE_ID_INVALID"
  | "STRUCTURE_CONFLICT"
  | "ROOM_NOT_EMPTY"
  | "MIGRATION_FAILED"
  | "PLACEMENT_INVALID"
  | "STACK_CONFLICT"
  | "LOCATION_INVALID"
  | "CONTAINER_DEPTH_EXCEEDED"
  | "ITEM_NOT_SPLITTABLE"
  | "QUANTITY_MANAGED_BY_INVENTORY"
  | "INVENTORY_NOT_ENABLED"
  | "STOCK_INSUFFICIENT"
  | "STOCK_CONFLICT"
  | "UNIT_CHAIN_INVALID"
  | "LOT_STATE_INVALID"
  | "PRODUCT_BARCODE_EXISTS"
  | "BARCODE_INVALID"
  | "BARCODE_CHECKSUM_FAILED"
  | "BARCODE_SYMBOLOGY_UNSUPPORTED"
  | "UNSUPPORTED_FORMAT"
  | "PAYLOAD_TOO_LARGE"
  | "UPLOAD_STATE_INVALID"
  | "STORAGE_FULL"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "AI_UNAVAILABLE"
  | "MODEL_VALIDATION_FAILED"
  | "MODEL_GENERATION_FAILED"
  | "MODEL_BUDGET_EXCEEDED"
  | "MODEL_REFERENCE_UNSUPPORTED"
  | "MODEL_NAME_CONFLICT"
  | "MODEL_NOT_REVIEWABLE"
  | "PREVIEW_CONFIRM_REQUIRED"
  | "PUBLISH_CONFLICT"
  | "RUN_NOT_WAITING_HUMAN"
  | "MODEL_SCOPE_INVALID"
  | "MODEL_TARGET_CONFLICT"
  | "MODEL_RUN_NOT_CANCELABLE"
  | "MODEL_REVIEW_CONFLICT"
  | "MODEL_REVISION_NOT_PUBLISHABLE"
  | "MODEL_NOT_PROMOTABLE"
  | "MODEL_IN_USE"
  | "MODEL_ASSET_INVALID"
  | "MODEL_PROFILE_PREFLIGHT_GAP"
  | "MODEL_PROFILE_PLAN_STALE"
  | "MODEL_RELEASE_INVALID"
  | "MODEL_RELEASE_CONFLICT"
  | "MODEL_RELEASE_PLAN_STALE"
  | "MODEL_RELEASE_LOCKED"
  | "JOB_NOT_CANCELABLE"
  | "CATALOG_UNAVAILABLE"
  | "NOT_READY"
  | "INTERNAL"
  | "CODE_INVALID"
  | "CODE_CHECKSUM_FAILED"
  | "CODE_NOT_FOUND"
  | "CODE_RETIRED"
  | "CODE_ALREADY_BOUND"
  | "CODE_TYPE_MISMATCH"
  | "CODE_SPACE_EXHAUSTED"
  | "CODE_INCONSISTENT"
  | "LABEL_TEMPLATE_INVALID"
  | "LABEL_SIZE_UNSUPPORTED"
  | "LABEL_FIELD_MISSING"
  | "LABEL_FONT_MISSING_GLYPH"
  | "LABEL_EXPORT_REQUIRED"
  | "LABEL_RENDER_KEY_STALE"
  | "LABEL_RENDER_FAILED";
```

该字段/该项的稳定错误码（可选）：批量聚合 422 时逐项保留各自阻断码
（如 `codeIds[i]` 分别是 `LABEL_FIELD_MISSING` / `CODE_TYPE_MISMATCH`），
前端据此分类修复，而不是只看首条整体错误码。

#### message

```ts
message: string;
```

#### path

```ts
path: string;
```

***

### fallback?

```ts
readonly fallback?: "manual" | "keyword" | "basic_stats";
```

降级出口提示（manual/keyword/basic_stats）。

***

### gaps?

```ts
readonly gaps?: {
  detail: string;
  fromDigest?: string;
  itemId?: string;
  kind: string;
  modelId?: string;
}[];
```

发行链/Profile 缺口清单；导出缺口与 preflight 缺口携带。

#### detail

```ts
detail: string;
```

#### fromDigest?

```ts
fromDigest?: string;
```

#### itemId?

```ts
itemId?: string;
```

#### kind

```ts
kind: string;
```

#### modelId?

```ts
modelId?: string;
```

***

### remaining?

```ts
readonly remaining?: number;
```

库存不足的剩余量。

***

### requested?

```ts
readonly requested?: number;
```

库存不足的请求量。

***

### retryAfter?

```ts
readonly retryAfter?: number;
```

限流/配额后的建议等待秒数。
