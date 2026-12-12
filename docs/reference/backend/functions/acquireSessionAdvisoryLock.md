# Function: acquireSessionAdvisoryLock()

```ts
function acquireSessionAdvisoryLock(client: Pick<PoolClient, "query">, lockName: string): Promise<void>;
```

获取会话级 advisory lock（阻塞等待，受 `lock_timeout` 约束）。

## Parameters

### client

`Pick`\<`PoolClient`, `"query"`\>

独占连接；锁与连接生命周期绑定。

### lockName

`string`

锁名（通常为 `命名空间:业务键`）。

## Returns

`Promise`\<`void`\>
