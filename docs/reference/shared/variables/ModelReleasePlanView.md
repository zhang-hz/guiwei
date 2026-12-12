# Variable: ModelReleasePlanView

```ts
const ModelReleasePlanView: ZodObject<{
  action: ZodEnum<{
     apply: "apply";
     noop: "noop";
  }>;
  conflicts: ZodArray<ZodObject<{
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
  }, $strict>>;
  create: ZodArray<ZodObject<{
     bindings: ZodOptional<ZodNumber>;
     currentRevisionDigest: ZodNullable<ZodString>;
     id: ZodUUID;
     name: ZodString;
  }, $strict>>;
  manifestDigest: ZodString;
  planDigest: ZodString;
  remove: ZodArray<ZodObject<{
     bindings: ZodOptional<ZodNumber>;
     currentRevisionDigest: ZodNullable<ZodString>;
     id: ZodUUID;
     name: ZodString;
  }, $strict>>;
  runtimeProfile: ZodString;
  update: ZodArray<ZodObject<{
     bindings: ZodOptional<ZodNumber>;
     currentRevisionDigest: ZodNullable<ZodString>;
     id: ZodUUID;
     name: ZodString;
  }, $strict>>;
}, $strict>;
```

导入预演计划：新增/更新/移除/冲突与计划凭证。
