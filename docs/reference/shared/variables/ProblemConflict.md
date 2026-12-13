# Variable: ProblemConflict

```ts
const ProblemConflict: ZodObject<{
  detail: ZodString;
  itemId: ZodOptional<ZodUUID>;
  kind: ZodString;
  modelId: ZodOptional<ZodUUID>;
}, $strip>;
```

导入冲突项（`MODEL_RELEASE_CONFLICT` 的 Problem 扩展）。

`kind` 取发行物冲突分类（`family_scope_collision`/`bound_model_removal`/
`active_workbench_removal`/`invalid_revision`/`duplicate_id`/`asset_missing`/
`asset_checksum_mismatch`）。
