# Function: summarizeToolArgs()

```ts
function summarizeToolArgs(args: JsonValue, maxChars?: number): string;
```

把工具参数摘要为短字符串，供 run_steps 与日志使用。

## Parameters

### args

[`JsonValue`](../type-aliases/JsonValue.md)

已校验的 JSON 参数。

### maxChars?

`number` = `200`

最大字符数，默认 200；超出截断并附省略计数。

## Returns

`string`

单行参数摘要；不用于模型上下文，也不得包含敏感全文。
