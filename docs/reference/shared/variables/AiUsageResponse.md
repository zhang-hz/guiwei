# Variable: AiUsageResponse

```ts
const AiUsageResponse: ZodObject<{
  byCapability: ZodArray<ZodObject<{
     capability: ZodEnum<{
        add_item: "add_item";
        complete_item: "complete_item";
        "find.answer": "find.answer";
        "find.parse": "find.parse";
        "model.author": "model.author";
        "model.review": "model.review";
        storage_advice: "storage_advice";
        "system.memory": "system.memory";
        "web.search": "web.search";
     }>;
     quota: ZodNumber;
     remaining: ZodNumber;
     used: ZodNumber;
  }, $strip>>;
  byMember: ZodOptional<ZodArray<ZodObject<{
     displayName: ZodString;
     memberId: ZodString;
     used: ZodNumber;
  }, $strip>>>;
  enabled: ZodBoolean;
  memberAvailable: ZodBoolean;
  periodEnd: ZodString;
  periodStart: ZodString;
  resetAt: ZodISODateTime;
}, $strip>;
```

AI 用量响应（配额按能力分配；不做 AI 调用）。
