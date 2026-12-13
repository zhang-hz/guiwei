# Interface: JobRetryPolicyInput

通用任务重试判定输入。

## Properties

### jobStatus

```ts
readonly jobStatus: "done" | "dead" | "queued" | "running" | "canceled";
```

任务当前状态。

***

### jobType

```ts
readonly jobType: 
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

任务类型（`jobs.type`）。

***

### runStatus

```ts
readonly runStatus: 
  | "done"
  | "queued"
  | "running"
  | "waiting_human"
  | "failed"
  | "canceled"
  | null;
```

任务最近生产 Run 的状态。

#### Remarks

null 表示没有关联生产 Run（普通任务）或 Run 已随保留策略删除。
