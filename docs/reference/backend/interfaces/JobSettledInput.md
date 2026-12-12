# Interface: JobSettledInput

任务进入终态时的结算输入（终态观察者钩子）。

## Properties

### error?

```ts
readonly error?: JobErrorInfo;
```

失败/死信错误摘要（done/canceled 时缺省）。

***

### familyId

```ts
readonly familyId: string | null;
```

任务所属家庭；系统任务为 null。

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

终态（重试（queued）不是终态，不触发）。
