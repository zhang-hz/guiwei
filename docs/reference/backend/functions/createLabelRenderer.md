# Function: createLabelRenderer()

```ts
function createLabelRenderer(options?: LabelRendererOptions): LabelRenderer;
```

创建标签渲染器（组合根注入入口）。

## Parameters

### options?

[`LabelRendererOptions`](../interfaces/LabelRendererOptions.md) = `{}`

字体/缓存/并发/超时配置；字体资产校验失败立即抛错（启动失败）。

## Returns

[`LabelRenderer`](../interfaces/LabelRenderer.md)

渲染器实例（线程内可重入、无请求上下文、不写 DB）。
