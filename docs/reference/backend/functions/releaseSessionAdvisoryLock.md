# Function: releaseSessionAdvisoryLock()

```ts
function releaseSessionAdvisoryLock(client: Pick<PoolClient, "query">, lockName: string): Promise<void>;
```

释放会话级 advisory lock。

## Parameters

### client

`Pick`\<`PoolClient`, `"query"`\>

持有锁的连接。

### lockName

`string`

与获取时相同的锁名。

## Returns

`Promise`\<`void`\>
