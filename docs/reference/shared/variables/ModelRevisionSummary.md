# Variable: ModelRevisionSummary

```ts
const ModelRevisionSummary: ZodObject<{
  contentDigest: ZodString;
  createdAt: ZodISODateTime;
  published: ZodBoolean;
  reviewNote: ZodNullable<ZodString>;
  reviewStatus: ZodEnum<{
     approved: "approved";
     pending: "pending";
     rejected: "rejected";
  }>;
  runtimeProfile: ZodString;
}, $strict>;
```

工作台 revision 列表项：仅身份摘要与审核状态。
