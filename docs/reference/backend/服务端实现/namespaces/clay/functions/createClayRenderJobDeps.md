# Function: createClayRenderJobDeps()

```ts
function createClayRenderJobDeps(options: CreateClayRenderJobDepsOptions): Omit<ClayRenderJobDeps, "run">;
```

装配生产依赖（不含事务运行器；worker handler 补 `run`）。

## Parameters

### options

[`CreateClayRenderJobDepsOptions`](../interfaces/CreateClayRenderJobDepsOptions.md)

服务实例（revision/渲染客户端/媒体派生）。

## Returns

`Omit`\<[`ClayRenderJobDeps`](../interfaces/ClayRenderJobDeps.md), `"run"`\>

任务依赖（store 缺省用 repository/audit 实现）。
