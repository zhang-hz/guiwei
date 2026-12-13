# Interface: JobsConfig

任务与 Worker 配置分组。

## Properties

### maxAttempts

```ts
readonly maxAttempts: number;
```

任务默认重试上限。

***

### mediaGcIntervalMs

```ts
readonly mediaGcIntervalMs: number;
```

`media.gc` 周期（毫秒）。

***

### opsCleanupIntervalMs

```ts
readonly opsCleanupIntervalMs: number;
```

`ops.cleanup` 周期（毫秒）。

***

### pollIntervalMs

```ts
readonly pollIntervalMs: number;
```

Worker 轮询间隔（毫秒）。

***

### schedulersEnabled

```ts
readonly schedulersEnabled: boolean;
```

内置定时器总开关（`WORKER_SCHEDULERS_ENABLED`）。

***

### searchReindexIntervalMs

```ts
readonly searchReindexIntervalMs: number;
```

`search.reindex.family` 对账周期（毫秒）。

***

### shutdownGraceMs

```ts
readonly shutdownGraceMs: number;
```

优雅停机在途任务等待上限（毫秒）。

***

### timeoutMs

```ts
readonly timeoutMs: number;
```

兜底任务超时（毫秒）。

***

### workerConcurrency

```ts
readonly workerConcurrency: number;
```

任务宿主并发上限；配置层允许 1–2，但首版 Worker 只支持 1。

#### Remarks

与 `models.workerConcurrency`（模型派生渲染 worker 的并发，配置键
`MODEL_WORKER_CONCURRENCY`）是两个独立概念：前者是任务宿主进程并发，后者是模型派生任务内部并发。
