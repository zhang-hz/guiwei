# Function: createLabelGlyphChecker()

```ts
function createLabelGlyphChecker(options?: LabelFontContextOptions): LabelGlyphCheckerPort;
```

创建字体覆盖检查端口（`LabelGlyphCheckerPort`）。

## Parameters

### options?

[`LabelFontContextOptions`](../interfaces/LabelFontContextOptions.md) = `{}`

字体目录/显式路径；缺省使用环境变量与模块资产目录。

## Returns

[`LabelGlyphCheckerPort`](../interfaces/LabelGlyphCheckerPort.md)

端口实现：`missingGlyphs(text)` 返回缺失字符（空数组=全覆盖）。

## Throws

Error 字体资产校验失败（启动期失败，不渲染缺字标签）。
