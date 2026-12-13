# Variable: ReviewModelRevisionRequest

```ts
const ReviewModelRevisionRequest: ZodObject<{
  decision: ZodEnum<{
     approved: "approved";
     rejected: "rejected";
  }>;
  expectedReviewStatus: ZodEnum<{
     approved: "approved";
     pending: "pending";
     rejected: "rejected";
  }>;
  note: ZodOptional<ZodNullable<ZodString>>;
}, $strict>;
```

审核请求：使用期望审核状态做前置条件（不需要 If-Match）。
