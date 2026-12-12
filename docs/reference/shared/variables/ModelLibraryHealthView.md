# Variable: ModelLibraryHealthView

```ts
const ModelLibraryHealthView: ZodObject<{
  activeRuns: ZodNumber;
  activeRuntimeProfile: ZodString;
  assetMissingModels: ZodNumber;
  catalogVersion: ZodNumber;
  currentReleaseDigest: ZodNullable<ZodString>;
  danglingBindings: ZodNullable<ZodNumber>;
  draftModels: ZodNumber;
  pendingRevisions: ZodNumber;
  profileStaleModels: ZodNumber;
  publishedModels: ZodNumber;
}, $strict>;
```

环境健康视图（管理员只读）。
