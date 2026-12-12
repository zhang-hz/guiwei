# Interface: AdminJobRow

任务管理列表行（含生产 Run 引用与最近事件摘要）。

## Properties

### attempts

```ts
readonly attempts: number;
```

***

### cancel\_requested\_at

```ts
readonly cancel_requested_at: Date | null;
```

取消请求时间（Worker 在检查点消费）。

***

### created\_at

```ts
readonly created_at: Date;
```

***

### done\_result

```ts
readonly done_result: unknown;
```

***

### family\_id

```ts
readonly family_id: string | null;
```

***

### finished\_at

```ts
readonly finished_at: Date | null;
```

***

### id

```ts
readonly id: string;
```

***

### last\_error

```ts
readonly last_error: unknown;
```

***

### max\_attempts

```ts
readonly max_attempts: number;
```

***

### progress

```ts
readonly progress: number;
```

***

### progress\_message

```ts
readonly progress_message: string | null;
```

***

### run\_id

```ts
readonly run_id: string | null;
```

***

### run\_status

```ts
readonly run_status: 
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

### updated\_at

```ts
readonly updated_at: Date;
```

***

### waiting\_reason

```ts
readonly waiting_reason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action"
  | null;
```
