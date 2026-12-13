# Function: sendProblem()

```ts
function sendProblem(reply: FastifyReply, problem: {
  challengeState?:   | "not_found"
     | "expired"
     | "consumed"
     | "purpose_mismatch"
     | "verify_failed"
     | "credential_duplicate";
  code:   | "AUTH_REQUIRED"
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
  conflicts?: {
     detail: string;
     itemId?: string;
     kind: string;
     modelId?: string;
  }[];
  current?: unknown;
  currentVersion?: number;
  detail: string;
  errors?: {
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
  fallback?: "manual" | "keyword" | "basic_stats";
  gaps?: {
     detail: string;
     fromDigest?: string;
     itemId?: string;
     kind: string;
     modelId?: string;
  }[];
  instance?: string;
  references?: {
     activeRuns: number;
     activeTargets: number;
     bindings: number;
  };
  remaining?: number;
  requested?: number;
  requestId: string;
  retryAfter?: number;
  status: number;
  title: string;
  type: string;
}): void;
```

发送 Problem+JSON 响应。

## Parameters

### reply

`FastifyReply`

Fastify 响应对象。

### problem

Problem 结构。

#### challengeState?

  \| `"not_found"`
  \| `"expired"`
  \| `"consumed"`
  \| `"purpose_mismatch"`
  \| `"verify_failed"`
  \| `"credential_duplicate"` = `...`

挑战失败分类；仅 `AUTH_CHALLENGE_INVALID` 携带，用于区分可重试与确定性失败。

#### code

  \| `"AUTH_REQUIRED"`
  \| `"INVALID_CREDENTIALS"`
  \| `"AUTH_CHALLENGE_INVALID"`
  \| `"RECOVERY_CODE_INVALID"`
  \| `"PAIR_INVALID"`
  \| `"PAIR_EXPIRED"`
  \| `"PAIR_DENIED"`
  \| `"PAIR_CONSUMED"`
  \| `"PAIR_STEPUP_REQUIRED"`
  \| `"SESSION_REVOKED"`
  \| `"FORBIDDEN"`
  \| `"BOOTSTRAP_CLOSED"`
  \| `"NOT_FOUND"`
  \| `"VALIDATION_FAILED"`
  \| `"PHOTO_LIMIT_EXCEEDED"`
  \| `"INVALID_CURSOR"`
  \| `"PRECONDITION_REQUIRED"`
  \| `"CONFLICT"`
  \| `"IDEMPOTENCY_KEY_REUSED"`
  \| `"FAMILY_EXISTS"`
  \| `"LAST_OWNER_REQUIRED"`
  \| `"FAMILY_DELETION_PENDING"`
  \| `"INVITE_INVALID"`
  \| `"STRUCTURE_INVALID"`
  \| `"STRUCTURE_TOO_LARGE"`
  \| `"STRUCTURE_ID_INVALID"`
  \| `"STRUCTURE_CONFLICT"`
  \| `"ROOM_NOT_EMPTY"`
  \| `"MIGRATION_FAILED"`
  \| `"PLACEMENT_INVALID"`
  \| `"STACK_CONFLICT"`
  \| `"LOCATION_INVALID"`
  \| `"CONTAINER_DEPTH_EXCEEDED"`
  \| `"ITEM_NOT_SPLITTABLE"`
  \| `"QUANTITY_MANAGED_BY_INVENTORY"`
  \| `"INVENTORY_NOT_ENABLED"`
  \| `"STOCK_INSUFFICIENT"`
  \| `"STOCK_CONFLICT"`
  \| `"UNIT_CHAIN_INVALID"`
  \| `"LOT_STATE_INVALID"`
  \| `"PRODUCT_BARCODE_EXISTS"`
  \| `"BARCODE_INVALID"`
  \| `"BARCODE_CHECKSUM_FAILED"`
  \| `"BARCODE_SYMBOLOGY_UNSUPPORTED"`
  \| `"UNSUPPORTED_FORMAT"`
  \| `"PAYLOAD_TOO_LARGE"`
  \| `"UPLOAD_STATE_INVALID"`
  \| `"STORAGE_FULL"`
  \| `"RATE_LIMITED"`
  \| `"QUOTA_EXCEEDED"`
  \| `"AI_UNAVAILABLE"`
  \| `"MODEL_VALIDATION_FAILED"`
  \| `"MODEL_GENERATION_FAILED"`
  \| `"MODEL_BUDGET_EXCEEDED"`
  \| `"MODEL_REFERENCE_UNSUPPORTED"`
  \| `"MODEL_NAME_CONFLICT"`
  \| `"MODEL_NOT_REVIEWABLE"`
  \| `"PREVIEW_CONFIRM_REQUIRED"`
  \| `"PUBLISH_CONFLICT"`
  \| `"RUN_NOT_WAITING_HUMAN"`
  \| `"MODEL_SCOPE_INVALID"`
  \| `"MODEL_TARGET_CONFLICT"`
  \| `"MODEL_RUN_NOT_CANCELABLE"`
  \| `"MODEL_REVIEW_CONFLICT"`
  \| `"MODEL_REVISION_NOT_PUBLISHABLE"`
  \| `"MODEL_NOT_PROMOTABLE"`
  \| `"MODEL_IN_USE"`
  \| `"MODEL_ASSET_INVALID"`
  \| `"MODEL_PROFILE_PREFLIGHT_GAP"`
  \| `"MODEL_PROFILE_PLAN_STALE"`
  \| `"MODEL_RELEASE_INVALID"`
  \| `"MODEL_RELEASE_CONFLICT"`
  \| `"MODEL_RELEASE_PLAN_STALE"`
  \| `"MODEL_RELEASE_LOCKED"`
  \| `"JOB_NOT_CANCELABLE"`
  \| `"CATALOG_UNAVAILABLE"`
  \| `"NOT_READY"`
  \| `"INTERNAL"`
  \| `"CODE_INVALID"`
  \| `"CODE_CHECKSUM_FAILED"`
  \| `"CODE_NOT_FOUND"`
  \| `"CODE_RETIRED"`
  \| `"CODE_ALREADY_BOUND"`
  \| `"CODE_TYPE_MISMATCH"`
  \| `"CODE_SPACE_EXHAUSTED"`
  \| `"CODE_INCONSISTENT"`
  \| `"LABEL_TEMPLATE_INVALID"`
  \| `"LABEL_SIZE_UNSUPPORTED"`
  \| `"LABEL_FIELD_MISSING"`
  \| `"LABEL_FONT_MISSING_GLYPH"`
  \| `"LABEL_EXPORT_REQUIRED"`
  \| `"LABEL_RENDER_KEY_STALE"`
  \| `"LABEL_RENDER_FAILED"` = `ErrorCode`

稳定错误码；必须已在注册表登记。

#### conflicts?

\{
  `detail`: `string`;
  `itemId?`: `string`;
  `kind`: `string`;
  `modelId?`: `string`;
\}[] = `...`

导入冲突清单；仅 `MODEL_RELEASE_CONFLICT` 携带。

#### current?

`unknown` = `...`

冲突时的当前资源摘要；仅 409 `CONFLICT`。

#### currentVersion?

`number` = `...`

冲突时的当前版本；仅 409 `CONFLICT`。

#### detail

`string` = `...`

中文详情模板；仅用于开发与兜底，前端不直接展示。

#### errors?

\{
  `code?`:   \| `"AUTH_REQUIRED"`
     \| `"INVALID_CREDENTIALS"`
     \| `"AUTH_CHALLENGE_INVALID"`
     \| `"RECOVERY_CODE_INVALID"`
     \| `"PAIR_INVALID"`
     \| `"PAIR_EXPIRED"`
     \| `"PAIR_DENIED"`
     \| `"PAIR_CONSUMED"`
     \| `"PAIR_STEPUP_REQUIRED"`
     \| `"SESSION_REVOKED"`
     \| `"FORBIDDEN"`
     \| `"BOOTSTRAP_CLOSED"`
     \| `"NOT_FOUND"`
     \| `"VALIDATION_FAILED"`
     \| `"PHOTO_LIMIT_EXCEEDED"`
     \| `"INVALID_CURSOR"`
     \| `"PRECONDITION_REQUIRED"`
     \| `"CONFLICT"`
     \| `"IDEMPOTENCY_KEY_REUSED"`
     \| `"FAMILY_EXISTS"`
     \| `"LAST_OWNER_REQUIRED"`
     \| `"FAMILY_DELETION_PENDING"`
     \| `"INVITE_INVALID"`
     \| `"STRUCTURE_INVALID"`
     \| `"STRUCTURE_TOO_LARGE"`
     \| `"STRUCTURE_ID_INVALID"`
     \| `"STRUCTURE_CONFLICT"`
     \| `"ROOM_NOT_EMPTY"`
     \| `"MIGRATION_FAILED"`
     \| `"PLACEMENT_INVALID"`
     \| `"STACK_CONFLICT"`
     \| `"LOCATION_INVALID"`
     \| `"CONTAINER_DEPTH_EXCEEDED"`
     \| `"ITEM_NOT_SPLITTABLE"`
     \| `"QUANTITY_MANAGED_BY_INVENTORY"`
     \| `"INVENTORY_NOT_ENABLED"`
     \| `"STOCK_INSUFFICIENT"`
     \| `"STOCK_CONFLICT"`
     \| `"UNIT_CHAIN_INVALID"`
     \| `"LOT_STATE_INVALID"`
     \| `"PRODUCT_BARCODE_EXISTS"`
     \| `"BARCODE_INVALID"`
     \| `"BARCODE_CHECKSUM_FAILED"`
     \| `"BARCODE_SYMBOLOGY_UNSUPPORTED"`
     \| `"UNSUPPORTED_FORMAT"`
     \| `"PAYLOAD_TOO_LARGE"`
     \| `"UPLOAD_STATE_INVALID"`
     \| `"STORAGE_FULL"`
     \| `"RATE_LIMITED"`
     \| `"QUOTA_EXCEEDED"`
     \| `"AI_UNAVAILABLE"`
     \| `"MODEL_VALIDATION_FAILED"`
     \| `"MODEL_GENERATION_FAILED"`
     \| `"MODEL_BUDGET_EXCEEDED"`
     \| `"MODEL_REFERENCE_UNSUPPORTED"`
     \| `"MODEL_NAME_CONFLICT"`
     \| `"MODEL_NOT_REVIEWABLE"`
     \| `"PREVIEW_CONFIRM_REQUIRED"`
     \| `"PUBLISH_CONFLICT"`
     \| `"RUN_NOT_WAITING_HUMAN"`
     \| `"MODEL_SCOPE_INVALID"`
     \| `"MODEL_TARGET_CONFLICT"`
     \| `"MODEL_RUN_NOT_CANCELABLE"`
     \| `"MODEL_REVIEW_CONFLICT"`
     \| `"MODEL_REVISION_NOT_PUBLISHABLE"`
     \| `"MODEL_NOT_PROMOTABLE"`
     \| `"MODEL_IN_USE"`
     \| `"MODEL_ASSET_INVALID"`
     \| `"MODEL_PROFILE_PREFLIGHT_GAP"`
     \| `"MODEL_PROFILE_PLAN_STALE"`
     \| `"MODEL_RELEASE_INVALID"`
     \| `"MODEL_RELEASE_CONFLICT"`
     \| `"MODEL_RELEASE_PLAN_STALE"`
     \| `"MODEL_RELEASE_LOCKED"`
     \| `"JOB_NOT_CANCELABLE"`
     \| `"CATALOG_UNAVAILABLE"`
     \| `"NOT_READY"`
     \| `"INTERNAL"`
     \| `"CODE_INVALID"`
     \| `"CODE_CHECKSUM_FAILED"`
     \| `"CODE_NOT_FOUND"`
     \| `"CODE_RETIRED"`
     \| `"CODE_ALREADY_BOUND"`
     \| `"CODE_TYPE_MISMATCH"`
     \| `"CODE_SPACE_EXHAUSTED"`
     \| `"CODE_INCONSISTENT"`
     \| `"LABEL_TEMPLATE_INVALID"`
     \| `"LABEL_SIZE_UNSUPPORTED"`
     \| `"LABEL_FIELD_MISSING"`
     \| `"LABEL_FONT_MISSING_GLYPH"`
     \| `"LABEL_EXPORT_REQUIRED"`
     \| `"LABEL_RENDER_KEY_STALE"`
     \| `"LABEL_RENDER_FAILED"`;
  `message`: `string`;
  `path`: `string`;
\}[] = `...`

字段级错误；`VALIDATION_FAILED` 与领域 422 携带。

#### fallback?

`"manual"` \| `"keyword"` \| `"basic_stats"` = `...`

降级出口；前端据此给出手动/关键词/基础统计入口。

#### gaps?

\{
  `detail`: `string`;
  `fromDigest?`: `string`;
  `itemId?`: `string`;
  `kind`: `string`;
  `modelId?`: `string`;
\}[] = `...`

发行链/Profile 缺口清单；仅 `MODEL_REVISION_NOT_PUBLISHABLE` 导出与 preflight 缺口携带。

#### instance?

`string` = `...`

具体实例 URI（可空）。

#### references?

\{
  `activeRuns`: `number`;
  `activeTargets`: `number`;
  `bindings`: `number`;
\} = `...`

硬删除引用守卫的引用计数；仅 `MODEL_IN_USE` 携带。

#### references.activeRuns

`number` = `...`

活跃 run 数（queued/running）。

#### references.activeTargets

`number` = `...`

未终结 target 数（queued/running/review_pending）。

#### references.bindings

`number` = `...`

指向该模型的物品绑定数。

#### remaining?

`number` = `...`

库存不足时的当前剩余量（库存单位）。

#### requested?

`number` = `...`

库存不足时的请求量（库存单位）。

#### requestId

`string` = `...`

请求链路 id，便于服务端排查。

#### retryAfter?

`number` = `...`

限流或配额耗尽后的建议等待秒数。

#### status

`number` = `...`

HTTP 状态码，与响应行一致。

#### title

`string` = `...`

面向开发者的简短标题。

#### type

`string` = `...`

问题类型 URI（RFC 9457）。

## Returns

`void`
