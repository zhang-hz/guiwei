# Variable: ModelLibraryStateView

```ts
const ModelLibraryStateView: ZodObject<{
  activeRuntimeProfile: ZodString;
  catalogVersion: ZodNumber;
  currentReleaseDigest: ZodNullable<ZodString>;
  modelCounts: ZodObject<{
     family: ZodNumber;
     system: ZodNumber;
  }, $strict>;
  updatedAt: ZodISODateTime;
}, $strict>;
```

环境级状态视图（管理员）。
