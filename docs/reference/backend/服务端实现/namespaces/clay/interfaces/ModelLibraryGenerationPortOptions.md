# Interface: ModelLibraryGenerationPortOptions

生成端口依赖。

## Properties

### aiEnabled

```ts
readonly aiEnabled: boolean;
```

部署级 AI 开关；关闭时生成命令 fail-closed 503。

***

### generationEnabled

```ts
readonly generationEnabled: boolean;
```

部署级家庭生成开关。

***

### jobs

```ts
readonly jobs: Pick<JobsService, "enqueue">;
```

任务服务（同事务写 `jobs`）。

***

### pool

```ts
readonly pool: Pool;
```

只读执行视图查询用的连接池（`readExecution` 不在命令事务内）。

***

### runs

```ts
readonly runs: Pick<RunsService, 
  | "createProductionRun"
  | "resumeWaitingRun"
  | "attachJob"
  | "cancelInTransaction"
| "clearCheckpoint">;
```

Run 服务（同事务创建生产 Run、恢复/取消等待态与关联任务）。
