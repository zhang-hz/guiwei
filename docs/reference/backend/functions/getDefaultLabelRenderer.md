# Function: getDefaultLabelRenderer()

```ts
function getDefaultLabelRenderer(options?: LabelRendererOptions): LabelRenderer;
```

获取进程级默认渲染器（共享字体注册与缓存）。

## Parameters

### options?

[`LabelRendererOptions`](../interfaces/LabelRendererOptions.md) = `{}`

仅在首次创建时生效。

## Returns

[`LabelRenderer`](../interfaces/LabelRenderer.md)

默认渲染器。

## Throws

Error 字体资产校验失败。
