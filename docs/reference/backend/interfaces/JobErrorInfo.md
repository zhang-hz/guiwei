# Interface: JobErrorInfo

`jobs.last_error`/SSE error 的结构化错误；不进入 Problem+JSON。

## Properties

### code

```ts
readonly code: string;
```

任务内部错误码（如 `MODEL_GENERATION_FAILED`、`JOB_HANDLER_MISSING`）。

***

### details?

```ts
readonly details?: Readonly<Record<string, unknown>>;
```

脱敏诊断详情（预算上限/已用、已用调用、尝试次数等）。

#### Remarks

不含 Source、Prompt、用户内容或密钥；随 `last_error` 持久化，便于失败事后定位。

***

### message

```ts
readonly message: string;
```

可读消息；不含用户内容全文。

***

### retryable

```ts
readonly retryable: boolean;
```

是否可重试；决定进入 queued 还是 dead。

***

### stage

```ts
readonly stage: string | null;
```

失败发生阶段（展示用）。
