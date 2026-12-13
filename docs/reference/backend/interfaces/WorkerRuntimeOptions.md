# Interface: WorkerRuntimeOptions

WorkerRuntime 构造选项。

## Properties

### handlers

```ts
readonly handlers: ReadonlyMap<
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
| "ops.cleanup", JobHandler>;
```

已注册 handler；未注册类型进入死信。

***

### jobs

```ts
readonly jobs: JobsService;
```

任务服务。

***

### jobTimeoutMs?

```ts
readonly jobTimeoutMs?: number;
```

单任务兜底超时；默认 32.5min（大于 Clay 作者 Run 墙钟 1800s，给渲染/评价/落库留余量）。

***

### logger

```ts
readonly logger: AppLogger;
```

结构化日志器。

***

### pollIntervalMs?

```ts
readonly pollIntervalMs?: number;
```

轮询间隔；默认取配置注册表（500ms）。

***

### runs

```ts
readonly runs: RunsService;
```

Run 服务（生产 Run 恢复/失败标记）。

***

### schedulers?

```ts
readonly schedulers?: readonly WorkerSchedulerDefinition[];
```

内置定时器（缺省为空：handler 就绪后再注册）。

***

### shutdownGraceMs?

```ts
readonly shutdownGraceMs?: number;
```

优雅停机在途等待上限；默认 60s。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界（handler 短事务）。
