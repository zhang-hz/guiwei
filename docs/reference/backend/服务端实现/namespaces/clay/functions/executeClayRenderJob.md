# Function: executeClayRenderJob()

```ts
function executeClayRenderJob(deps: ClayRenderJobDeps, input: ClayRenderJobInput): Promise<ClayRenderJobResult>;
```

执行一次 `clay.render` 任务（幂等、可重试分类、审计）。

## Parameters

### deps

[`ClayRenderJobDeps`](../interfaces/ClayRenderJobDeps.md)

注入依赖（revision 读、渲染客户端、媒体派生、资产写入、事务运行器）。

### input

[`ClayRenderJobInput`](../interfaces/ClayRenderJobInput.md)

任务输入（payload/familyId/取消信号/进度）。

## Returns

`Promise`\<[`ClayRenderJobResult`](../interfaces/ClayRenderJobResult.md)\>

任务结果（资产 ID/键/渲染回执摘要）。

## Throws

payload 非法/revision 不可用/渲染/媒体/超限失败（retryable 已分类）。
