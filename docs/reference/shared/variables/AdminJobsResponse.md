# Variable: AdminJobsResponse

```ts
const AdminJobsResponse: ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<ZodObject<{
     attempts: ZodNumber;
     cancelRequestedAt: ZodNullable<ZodISODateTime>;
     createdAt: ZodISODateTime;
     error: ZodNullable<ZodObject<{
        code: ZodString;
        message: ZodString;
        stage: ZodNullable<ZodString>;
     }, $strip>>;
     finishedAt: ZodNullable<ZodISODateTime>;
     id: ZodString;
     maxAttempts: ZodNumber;
     message: ZodNullable<ZodString>;
     progress: ZodNumber;
     result: ZodNullable<ZodRecord<ZodString, ZodUnknown>>;
     runId: ZodNullable<ZodString>;
     runStatus: ZodNullable<ZodEnum<{
        canceled: "canceled";
        done: "done";
        failed: "failed";
        queued: "queued";
        running: "running";
        waiting_human: "waiting_human";
     }>>;
     stage: ZodNullable<ZodString>;
     status: ZodEnum<{
        canceled: "canceled";
        dead: "dead";
        done: "done";
        queued: "queued";
        running: "running";
     }>;
     type: ZodEnum<{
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
     updatedAt: ZodISODateTime;
     waitingHuman: ZodBoolean;
     waitingReason: ZodNullable<ZodEnum<{
        family_preview: "family_preview";
        human_approval: "human_approval";
        model_action: "model_action";
        sampling_review: "sampling_review";
     }>>;
  }, $strip>>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

管理台任务列表响应（含 total 仅用于展示）。
