# Function: createAuthoringRenderPort()

```ts
function createAuthoringRenderPort(deps: AuthoringRenderPortDeps): ClayRenderPort;
```

创建 authoring 渲染端口（每个生成任务/调用会话构造一次；不可跨家庭复用）。

## Parameters

### deps

[`AuthoringRenderPortDeps`](../interfaces/AuthoringRenderPortDeps.md)

渲染客户端、媒体派生、UoW 与任务作用域信息。

## Returns

[`ClayRenderPort`](../interfaces/ClayRenderPort.md)

`ClayRenderPort` 实现（供 authoring 工具与生成管线注入）。
