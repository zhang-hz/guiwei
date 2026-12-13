# Interface: EnqueueClayRenderDeps

渲染入队依赖（结构化窄接口，便于单测/组合根注入）。

## Properties

### jobs

```ts
readonly jobs: Pick<JobsService, "enqueue">;
```

任务服务（`jobs.enqueue`）。

***

### revisions

```ts
readonly revisions: Pick<ClayRevisionService, "assertAvailable">;
```

revision 服务（可用性校验）。
