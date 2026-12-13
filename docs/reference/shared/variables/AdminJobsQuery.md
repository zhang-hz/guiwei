# Variable: AdminJobsQuery

```ts
const AdminJobsQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
  status: ZodOptional<ZodEnum<{
     canceled: "canceled";
     dead: "dead";
     done: "done";
     queued: "queued";
     running: "running";
  }>>;
  type: ZodOptional<ZodEnum<{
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
  }>>;
  typePrefix: ZodOptional<ZodString>;
}, $strict>;
```

管理台任务列表查询（模型工作室用 `typePrefix=clay.`）。
