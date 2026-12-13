# Variable: ModelRevisionListResponse

```ts
const ModelRevisionListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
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
  }, $strict>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

revision 列表响应。
