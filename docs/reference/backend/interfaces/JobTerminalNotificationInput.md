# Interface: JobTerminalNotificationInput

任务终结通知输入。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭 id（系统任务不产生通知）。

***

### jobId

```ts
readonly jobId: string;
```

任务 id。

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

任务类型。

***

### status

```ts
readonly status: "done" | "dead" | "canceled";
```

终结状态。
