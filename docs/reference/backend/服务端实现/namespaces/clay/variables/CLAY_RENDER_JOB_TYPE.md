# Variable: CLAY\_RENDER\_JOB\_TYPE

```ts
const CLAY_RENDER_JOB_TYPE: 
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

`clay.render` 任务类型（共享 `JobType` 枚举尚未加入 `clay.*` 时用窄化强制；与生成任务同一约定）。

## Remarks

共享枚举补齐后应改为直接引用 `JobType`。
