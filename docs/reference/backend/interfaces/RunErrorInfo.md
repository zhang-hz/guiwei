# Interface: RunErrorInfo

运行错误摘要（JSONB）；不进入 Problem+JSON。

## Properties

### code

```ts
readonly code: string;
```

稳定错误标识（任务内部码，如 `WORKER_RESTART`）。

***

### details?

```ts
readonly details?: Readonly<Record<string, unknown>>;
```

脱敏诊断详情（预算上限/已用、失败阶段、调用次数、尝试次数等）。

#### Remarks

不含 Source、Prompt、用户内容或密钥；供失败排查与前端按 limit 区分布语文案。

***

### message

```ts
readonly message: string;
```

可读消息。

***

### retryable

```ts
readonly retryable: boolean;
```

是否可重试（恢复时决定是否标记失败或重入队）。
