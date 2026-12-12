# Function: looksLikeRawUserAgent()

```ts
function looksLikeRawUserAgent(value: string | null | undefined): boolean;
```

判断字符串是否像原始 User-Agent（用于拒绝把旧会话的 UA 当设备名展示）。

## Parameters

### value

`string` \| `null` \| `undefined`

待判断字符串。

## Returns

`boolean`

形如 UA 时 true。
