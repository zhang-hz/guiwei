# Interface: EnqueueJobInput

入队参数。

## Properties

### familyId?

```ts
readonly familyId?: string | null;
```

所属家庭；系统任务为 null（默认）。

***

### idempotencyKey?

```ts
readonly idempotencyKey?: string;
```

幂等键；同一家庭下活跃任务唯一。

***

### maxAttempts?

```ts
readonly maxAttempts?: number;
```

最大尝试次数 1–10；默认取配置注册表 `JOB_MAX_ATTEMPTS`。

***

### payload

```ts
readonly payload: Readonly<Record<string, unknown>>;
```

任务 payload；只放 ID 与最小参数，不放文件内容。

***

### priority?

```ts
readonly priority?: number;
```

优先级；越大越先执行，默认 0。

***

### runAt?

```ts
readonly runAt?: Date;
```

最早执行时间；默认立即。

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
