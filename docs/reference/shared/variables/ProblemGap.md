# Variable: ProblemGap

```ts
const ProblemGap: ZodObject<{
  detail: ZodString;
  fromDigest: ZodOptional<ZodString>;
  itemId: ZodOptional<ZodUUID>;
  kind: ZodString;
  modelId: ZodOptional<ZodUUID>;
}, $strip>;
```

发行链/Profile 缺口项（`MODEL_REVISION_NOT_PUBLISHABLE` 导出缺口与
`MODEL_PROFILE_PREFLIGHT_GAP` 升级缺口的 Problem 扩展）。

`kind` 由端点决定语义：导出为 `missing_revision`/`profile_mismatch`/`asset_missing`/
`asset_checksum_mismatch`；preflight 为 `uncompilable`/`not_approved`/`asset_missing`/
`binding_without_mapping`。
