# Interface: JobRow

`jobs` 表行（snake_case，保持与数据库一致，避免在仓储层改名）。

## Extended by

- [`JobDetailRow`](JobDetailRow.md)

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

***

### created\_at

```ts
readonly created_at: Date;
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

### idempotency\_key

```ts
readonly idempotency_key: string | null;
```

***

### last\_error

```ts
readonly last_error: JobErrorInfo | null;
```

***

### max\_attempts

```ts
readonly max_attempts: number;
```

***

### payload

```ts
readonly payload: unknown;
```

***

### priority

```ts
readonly priority: number;
```

***

### progress

```ts
readonly progress: number;
```

***

### run\_at

```ts
readonly run_at: Date;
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
