# Variable: LabelStateBucket

```ts
const LabelStateBucket: ZodObject<{
  exported: ZodNumber;
  noCode: ZodNumber;
  retired: ZodNumber;
  stuck: ZodNumber;
  unprinted: ZodNumber;
}, $strip>;
```

汇总分桶（六项互斥且和等于 total；`contentUpdated` 为叠加计数）。
