# Variable: ItemModelUnavailableReason

```ts
const ItemModelUnavailableReason: ZodEnum<{
  asset_missing: "asset_missing";
  legacy_revision_unresolved: "legacy_revision_unresolved";
  model_hidden: "model_hidden";
  model_missing: "model_missing";
  revision_missing: "revision_missing";
  runtime_profile_mismatch: "runtime_profile_mismatch";
}>;
```

模型绑定不可用原因（稳定分类；`resolvedStatus='unavailable'` 时给出）。
