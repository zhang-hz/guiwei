# Function: withPoolClient()

```ts
function withPoolClient<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T>;
```

从池中取出一条连接执行工作，并保证 `finally` 中归还连接。

## Type Parameters

### T

`T`

工作函数返回值。

## Parameters

### pool

`Pool`

连接池。

### work

(`client`: `PoolClient`) => `Promise`\<`T`\>

使用连接的回调；不得长期持有连接。

## Returns

`Promise`\<`T`\>

回调结果。

## Remarks

仅用于短生命周期的连接级操作（迁移、advisory lock、健康检查）；
业务读写应通过 UoW 获取 Tx。
