# Variable: CLAY\_GENERATE\_JOB\_TYPE

```ts
const CLAY_GENERATE_JOB_TYPE: 
  | "media.thumbnail"
  | "media.gc"
  | "model.generate"
  | "model.render"
  | "model.review"
  | "model.publish"
  | "model.continue"
  | "model.batch"
  | "clay.generate"
  | "clay.render"
  | "clay.review"
  | "clay.publish"
  | "clay.continue"
  | "clay.recompile"
  | "clay.batch"
  | "search.index.item"
  | "search.reindex.family"
  | "ai.storage_advice"
  | "ai.memory.aggregate"
  | "export.family"
  | "notify.reminder.scan"
  | "ops.cleanup";
```

`clay.generate` 任务类型字面量。

## Remarks

共享 `JobType` 枚举未加入 `clay.*` 时以窄化方式提供稳定字面量；DB CHECK 由迁移维护。
