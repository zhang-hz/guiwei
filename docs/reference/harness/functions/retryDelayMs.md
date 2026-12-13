# Function: retryDelayMs()

```ts
function retryDelayMs(attempt: number, policy: RetryPolicy): number;
```

计算指数退避等待。

## Parameters

### attempt

`number`

### policy

[`RetryPolicy`](../interfaces/RetryPolicy.md)

## Returns

`number`
