# Function: isCountableAuthFailure()

```ts
function isCountableAuthFailure(code: string): boolean;
```

判断领域错误码是否属于「认证失败」并应计入限流。

## Parameters

### code

`string`

稳定错误码。

## Returns

`boolean`

属于可计数失败时 true；限流/内部错误不计入，避免自我放大。
