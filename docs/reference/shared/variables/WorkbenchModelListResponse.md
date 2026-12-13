# Variable: WorkbenchModelListResponse

```ts
const WorkbenchModelListResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     activeRun: ZodNullable<ZodObject<{
        cancelRequested: ZodBoolean;
        id: ZodUUID;
        status: ZodEnum<{
           queued: "queued";
           running: "running";
        }>;
     }, $strict>>;
     category: ZodNullable<ZodString>;
     currentRevision: ZodNullable<ZodObject<{
        contentDigest: ZodString;
        publishedAt: ZodISODateTime;
        runtimeProfile: ZodString;
     }, $strict>>;
     id: ZodUUID;
     latestTarget: ZodNullable<ZodObject<{
        id: ZodUUID;
        status: ZodEnum<{
           cancelled: "cancelled";
           done: "done";
           failed: "failed";
           queued: "queued";
           review_pending: "review_pending";
           running: "running";
        }>;
        updatedAt: ZodISODateTime;
     }, $strict>>;
     manageable: ZodBoolean;
     name: ZodString;
     pendingReviewCount: ZodNumber;
     scope: ZodEnum<{
        family: "family";
        system: "system";
     }>;
     status: ZodEnum<{
        draft: "draft";
        published: "published";
     }>;
     tags: ZodArray<ZodString>;
     updatedAt: ZodISODateTime;
     version: ZodNumber;
  }, $strict>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

工作台列表响应。
