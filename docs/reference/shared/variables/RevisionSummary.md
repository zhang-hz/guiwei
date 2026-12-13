# Variable: RevisionSummary

```ts
const RevisionSummary: ZodObject<{
  createdAt: ZodISODateTime;
  createdBy: ZodNullable<ZodObject<{
     displayName: ZodString;
     id: ZodString;
  }, $strip>>;
  migrationReport: ZodRecord<ZodString, ZodUnknown>;
  revision: ZodNumber;
}, $strip>;
```

结构修订摘要（历史记录条目；字段为最小可用形状）。
