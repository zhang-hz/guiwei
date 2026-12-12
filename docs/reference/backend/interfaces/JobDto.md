# Interface: JobDto

API 任务 DTO（camelCase，对应 data-and-api §7.14 `Job` schema；共享 jobs schema 落地后替换）。

## Properties

### attempts

```ts
readonly attempts: number;
```

***

### cancelRequestedAt

```ts
readonly cancelRequestedAt: string | null;
```

***

### createdAt

```ts
readonly createdAt: string;
```

***

### error

```ts
readonly error: JobErrorInfo | null;
```

***

### finishedAt

```ts
readonly finishedAt: string | null;
```

***

### id

```ts
readonly id: string;
```

***

### maxAttempts

```ts
readonly maxAttempts: number;
```

***

### message

```ts
readonly message: string | null;
```

***

### progress

```ts
readonly progress: number;
```

***

### result

```ts
readonly result: Record<string, unknown> | null;
```

***

### runId

```ts
readonly runId: string | null;
```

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

***

### stage

```ts
readonly stage: string | null;
```

***

### status

```ts
readonly status: "done" | "dead" | "queued" | "running" | "canceled";
```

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

***

### updatedAt

```ts
readonly updatedAt: string;
```

***

### waitingHuman

```ts
readonly waitingHuman: boolean;
```

***

### waitingReason

```ts
readonly waitingReason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action"
  | null;
```
