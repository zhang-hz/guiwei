# Variable: JobType

```ts
const JobType: ZodEnum<{
  "ai.memory.aggregate": "ai.memory.aggregate";
  "ai.storage_advice": "ai.storage_advice";
  "clay.batch": "clay.batch";
  "clay.continue": "clay.continue";
  "clay.generate": "clay.generate";
  "clay.publish": "clay.publish";
  "clay.recompile": "clay.recompile";
  "clay.render": "clay.render";
  "clay.review": "clay.review";
  "export.family": "export.family";
  "media.gc": "media.gc";
  "media.thumbnail": "media.thumbnail";
  "model.batch": "model.batch";
  "model.continue": "model.continue";
  "model.generate": "model.generate";
  "model.publish": "model.publish";
  "model.render": "model.render";
  "model.review": "model.review";
  "notify.reminder.scan": "notify.reminder.scan";
  "ops.cleanup": "ops.cleanup";
  "search.index.item": "search.index.item";
  "search.reindex.family": "search.reindex.family";
}>;
```

异步任务类型；`jobs.type`。与 DDL CHECK 同源，禁止文档/DDL 两套。
