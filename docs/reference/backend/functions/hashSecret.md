# Function: hashSecret()

```ts
function hashSecret(value: string): Buffer;
```

计算凭据摘要（会话 token/二维码 secret/历史 SHA-256 恢复码只存摘要，不存明文）。

## Parameters

### value

`string`

## Returns

`Buffer`
