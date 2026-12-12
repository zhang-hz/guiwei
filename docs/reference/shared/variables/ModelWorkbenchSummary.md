# Variable: ModelWorkbenchSummary

```ts
const ModelWorkbenchSummary: ZodObject<{
  activeRunCount: ZodNumber;
  activeTargetCount: ZodNumber;
  pendingReviewCount: ZodNumber;
  revisionCount: ZodNumber;
}, $strict>;
```

管理者可见的工作台摘要（仅 `manageable` 时返回）。
