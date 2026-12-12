# Variable: AiCapability

```ts
const AiCapability: ZodEnum<{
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
```

AI 能力；`ai_usage.kind`、`ai_quotas.kind`、`ai_cache.capability`。配额按能力独立计算。
