# Function: createLabelFontContext()

```ts
function createLabelFontContext(options?: LabelFontContextOptions): LabelFontContext;
```

创建/复用字体上下文（同一进程同一资产组合只构造一次）。

## Parameters

### options?

[`LabelFontContextOptions`](../interfaces/LabelFontContextOptions.md) = `{}`

字体目录/显式路径。

## Returns

[`LabelFontContext`](../interfaces/LabelFontContext.md)

字体上下文（含 canvas 注册与 fontkit 解析）。

## Throws

Error 资产校验失败或 canvas 注册失败。
