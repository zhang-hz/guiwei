# Variable: ModelProfilePlanView

```ts
const ModelProfilePlanView: ZodObject<{
  activeProfile: ZodString;
  bindingCount: ZodNumber;
  canApply: ZodBoolean;
  gaps: ZodArray<ZodObject<{
     detail: ZodString;
     fromDigest: ZodOptional<ZodString>;
     itemId: ZodOptional<ZodUUID>;
     kind: ZodEnum<{
        asset_missing: "asset_missing";
        binding_without_mapping: "binding_without_mapping";
        not_approved: "not_approved";
        uncompilable: "uncompilable";
     }>;
     modelId: ZodOptional<ZodUUID>;
  }, $strict>>;
  planDigest: ZodString;
  revisionMappings: ZodArray<ZodObject<{
     fromDigest: ZodString;
     modelId: ZodUUID;
     toDigest: ZodString;
  }, $strict>>;
  targetProfile: ZodString;
}, $strict>;
```

RuntimeProfile 升级计划：映射、缺口与计划凭证。
