# Function: getContextBindings()

```ts
function getContextBindings(): Record<string, string>;
```

生成当前请求的日志绑定字段。

## Returns

`Record`\<`string`, `string`\>

可直接传给 `logger.child()` 的字段；无上下文时返回空对象。
