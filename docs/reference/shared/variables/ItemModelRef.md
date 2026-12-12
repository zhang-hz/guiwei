# Variable: ItemModelRef

```ts
const ItemModelRef: ZodObject<{
  currentRevisionDigest: ZodNullable<ZodString>;
  manifestUrl: ZodNullable<ZodString>;
  modelId: ZodString;
  modelName: ZodNullable<ZodString>;
  overrides: ZodObject<{
     params: ZodOptional<ZodRecord<ZodString, ZodUnion<readonly [ZodNumber, ZodString, ZodBoolean]>>>;
     primaryColor: ZodOptional<ZodString>;
     rotationY: ZodOptional<ZodNumber>;
     scale: ZodOptional<ZodNumber>;
  }, $strip>;
  resolvedStatus: ZodEnum<{
     exact: "exact";
     unavailable: "unavailable";
  }>;
  revisionDigest: ZodNullable<ZodString>;
  scope: ZodNullable<ZodEnum<{
     family: "family";
     system: "system";
  }>>;
  thumbUrl: ZodNullable<ZodString>;
  unavailableReason: ZodNullable<ZodEnum<{
     asset_missing: "asset_missing";
     legacy_revision_unresolved: "legacy_revision_unresolved";
     model_hidden: "model_hidden";
     model_missing: "model_missing";
     revision_missing: "revision_missing";
     runtime_profile_mismatch: "runtime_profile_mismatch";
  }>>;
}, $strip>;
```

物品绑定的模型引用与解析状态（精确 revision；无回退、无占位）。

端点引用：`GET /items/:id`、`GET /items`、`GET /cabinets/:id/scene` 的 `model` 字段。
约束：`manifestUrl` 指向该精确 revision 的不可变 manifest，不随模型新 revision 漂移；
`revisionDigest` 是绑定身份（旧绑定经迁移桥过渡）；内容不可用时 `resolvedStatus='unavailable'`
并给出稳定 `unavailableReason`，服务端不回退其他 revision、占位或其它模型。
