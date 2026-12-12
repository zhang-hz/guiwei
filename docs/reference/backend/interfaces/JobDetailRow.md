# Interface: JobDetailRow

任务详情行：任务本体 + 最近一次生产 Run + 最近进度/终态事件数据（用于 DTO 映射）。

## Extends

- [`JobRow`](JobRow.md)

## Properties

### attempts

```ts
readonly attempts: number;
```

#### Inherited from

[`JobRow`](JobRow.md).[`attempts`](JobRow.md#attempts)

***

### cancel\_requested\_at

```ts
readonly cancel_requested_at: Date | null;
```

#### Inherited from

[`JobRow`](JobRow.md).[`cancel_requested_at`](JobRow.md#cancel_requested_at)

***

### created\_at

```ts
readonly created_at: Date;
```

#### Inherited from

[`JobRow`](JobRow.md).[`created_at`](JobRow.md#created_at)

***

### done\_data

```ts
readonly done_data: unknown;
```

***

### family\_id

```ts
readonly family_id: string | null;
```

#### Inherited from

[`JobRow`](JobRow.md).[`family_id`](JobRow.md#family_id)

***

### finished\_at

```ts
readonly finished_at: Date | null;
```

#### Inherited from

[`JobRow`](JobRow.md).[`finished_at`](JobRow.md#finished_at)

***

### id

```ts
readonly id: string;
```

#### Inherited from

[`JobRow`](JobRow.md).[`id`](JobRow.md#id)

***

### idempotency\_key

```ts
readonly idempotency_key: string | null;
```

#### Inherited from

[`JobRow`](JobRow.md).[`idempotency_key`](JobRow.md#idempotency_key)

***

### last\_error

```ts
readonly last_error: JobErrorInfo | null;
```

#### Inherited from

[`JobRow`](JobRow.md).[`last_error`](JobRow.md#last_error)

***

### max\_attempts

```ts
readonly max_attempts: number;
```

#### Inherited from

[`JobRow`](JobRow.md).[`max_attempts`](JobRow.md#max_attempts)

***

### payload

```ts
readonly payload: unknown;
```

#### Inherited from

[`JobRow`](JobRow.md).[`payload`](JobRow.md#payload)

***

### priority

```ts
readonly priority: number;
```

#### Inherited from

[`JobRow`](JobRow.md).[`priority`](JobRow.md#priority)

***

### progress

```ts
readonly progress: number;
```

#### Inherited from

[`JobRow`](JobRow.md).[`progress`](JobRow.md#progress)

***

### progress\_data

```ts
readonly progress_data: unknown;
```

***

### run\_at

```ts
readonly run_at: Date;
```

#### Inherited from

[`JobRow`](JobRow.md).[`run_at`](JobRow.md#run_at)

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

#### Inherited from

[`JobRow`](JobRow.md).[`stage`](JobRow.md#stage)

***

### status

```ts
readonly status: "done" | "dead" | "queued" | "running" | "canceled";
```

#### Inherited from

[`JobRow`](JobRow.md).[`status`](JobRow.md#status)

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

#### Inherited from

[`JobRow`](JobRow.md).[`type`](JobRow.md#type)

***

### updated\_at

```ts
readonly updated_at: Date;
```

#### Inherited from

[`JobRow`](JobRow.md).[`updated_at`](JobRow.md#updated_at)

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
