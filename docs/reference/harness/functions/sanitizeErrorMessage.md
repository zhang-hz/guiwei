# Function: sanitizeErrorMessage()

```ts
function sanitizeErrorMessage(message: string, maxChars?: number): string;
```

清理错误摘要中的疑似密钥并限长。

## Parameters

### message

`string`

原始摘要。

### maxChars?

`number` = `MAX_ERROR_MESSAGE_CHARS`

最大字符数，默认 300。

## Returns

`string`

移除 `sk-…`、`Bearer …` 等疑似凭据模式、压缩空白后的短摘要。
