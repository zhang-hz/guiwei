# Interface: EnqueueClayRenderResult

渲染入队结果。

## Properties

### jobId

```ts
readonly jobId: string;
```

任务 id。

***

### replayed

```ts
readonly replayed: boolean;
```

是否命中已有活跃任务（幂等重放）。
