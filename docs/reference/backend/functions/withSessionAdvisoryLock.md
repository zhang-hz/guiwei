# Function: withSessionAdvisoryLock()

```ts
function withSessionAdvisoryLock<T>(
   client: Pick<PoolClient, "query">, 
   lockName: string, 
   work: () => Promise<T>
): Promise<T>;
```

在会话级 advisory lock 保护下执行工作。

## Type Parameters

### T

`T`

工作函数返回值。

## Parameters

### client

`Pick`\<`PoolClient`, `"query"`\>

独占连接。

### lockName

`string`

锁名。

### work

() => `Promise`\<`T`\>

受保护的工作函数。

## Returns

`Promise`\<`T`\>

工作函数结果。

## Remarks

无论工作成功与否都会尝试释放锁；释放失败不掩盖原始错误（调用方应丢弃该连接）。
