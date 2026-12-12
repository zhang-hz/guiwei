# Variable: ModelReleaseConflict

```ts
const ModelReleaseConflict: ZodObject<{
  detail: ZodString;
  itemId: ZodOptional<ZodUUID>;
  kind: ZodEnum<{
     active_workbench_removal: "active_workbench_removal";
     asset_checksum_mismatch: "asset_checksum_mismatch";
     asset_missing: "asset_missing";
     bound_model_removal: "bound_model_removal";
     duplicate_id: "duplicate_id";
     family_scope_collision: "family_scope_collision";
     invalid_revision: "invalid_revision";
  }>;
  modelId: ZodOptional<ZodUUID>;
}, $strict>;
```

导入冲突项：预演即返回，apply 时整包失败并原样返回。
