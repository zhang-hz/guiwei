# Function: createToolResultReadTool()

```ts
function createToolResultReadTool(artifacts: ArtifactStore): ToolDefinition;
```

构造 `tool.result.read` 工具。

## Parameters

### artifacts

[`ArtifactStore`](../interfaces/ArtifactStore.md)

产物存储端口；读取范围受当前 Run 的 artifact 约束（由 artifact 存储实现保证）。

## Returns

[`ToolDefinition`](../interfaces/ToolDefinition.md)

可直接注册到 ToolRegistry 的工具定义。
