# Function: isClayDomainError()

```ts
function isClayDomainError(value: unknown): value is ClayDomainError;
```

判断任意值是否为 Clay 领域错误。

## Parameters

### value

`unknown`

待判断值。

## Returns

`value is ClayDomainError`

是则返回 true（跨 VM/序列化不稳定场景可用 code 判断）。
