# Interface: JobEventRow

`job_events` 行；`id` 为 bigserial，`seq` 为每任务内严格递增序号（SSE `id` 来源）。

## Properties

### created\_at

```ts
readonly created_at: Date;
```

***

### data

```ts
readonly data: unknown;
```

***

### event

```ts
readonly event: JobEventName;
```

***

### id

```ts
readonly id: string;
```

***

### job\_id

```ts
readonly job_id: string;
```

***

### seq

```ts
readonly seq: number;
```
