# Function: parseIfMatchVersion()

```ts
function parseIfMatchVersion(headerValue: string | undefined): number | null;
```

解析 `If-Match` 头中的数字版本。

## Parameters

### headerValue

`string` \| `undefined`

If-Match 头（可含 W/ 前缀与逗号分隔多值）。

## Returns

`number` \| `null`

版本号；无法解析时 null。
