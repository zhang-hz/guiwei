# Function: pruneContent()

```ts
function pruneContent(raw: string, retention: ToolRetention): PrunedContent;
```

应用工具级 retention。

## Parameters

### raw

`string`

工具 `render` 产生的完整 content。

### retention

[`ToolRetention`](../type-aliases/ToolRetention.md)

工具声明的保留策略。

## Returns

[`PrunedContent`](../interfaces/PrunedContent.md)

剪枝后的文本、精确省略字符数与是否截断；`none` 时原样返回。
