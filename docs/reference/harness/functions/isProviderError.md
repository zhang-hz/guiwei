# Function: isProviderError()

```ts
function isProviderError(value: unknown): value is ProviderError;
```

判断任意值是否为 [ProviderError](../classes/ProviderError.md)。

## Parameters

### value

`unknown`

待判断值。

## Returns

`value is ProviderError`

是 ProviderError 实例时返回 `true`。
