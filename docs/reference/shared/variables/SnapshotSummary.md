# Variable: SnapshotSummary

```ts
const SnapshotSummary: ZodObject<{
  entryCount: ZodNumber;
  id: ZodString;
  manifestHash: ZodString;
  publishedAt: ZodISODateTime;
  scope: ZodEnum<{
     family: "family";
     system: "system";
  }>;
  version: ZodNumber;
}, $strip>;
```

目录快照列表条目（P1 边界）。
