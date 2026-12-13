# Function: isRetryableTransactionError()

```ts
function isRetryableTransactionError(error: unknown): boolean;
```

判断是否属于可重试的死锁或序列化失败。

## Parameters

### error

`unknown`

## Returns

`boolean`

## Remarks

只对「事务未产生外部副作用」的 UoW 生效；调用方必须自行保证重试安全。
