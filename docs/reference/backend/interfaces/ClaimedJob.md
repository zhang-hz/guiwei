# Interface: ClaimedJob

Worker 领取到的任务快照（只含 handler 需要的字段，不携带整行内部列）。

## Properties

### attempts

```ts
readonly attempts: number;
```

本次执行是第几次尝试（从 1 开始）。

***

### familyId

```ts
readonly familyId: string | null;
```

所属家庭；系统任务为 null。

***

### id

```ts
readonly id: string;
```

任务 ID。

***

### idempotencyKey

```ts
readonly idempotencyKey: string | null;
```

幂等键（可空）；handler 应用它吸收重复投递。

***

### maxAttempts

```ts
readonly maxAttempts: number;
```

允许的最大尝试次数。

***

### payload

```ts
readonly payload: unknown;
```

任务 payload（只放 ID 与最小参数）。

***

### type

```ts
readonly type: 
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
