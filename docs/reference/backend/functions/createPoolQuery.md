# Function: createPoolQuery()

```ts
function createPoolQuery(pool: Pool): QueryFn;
```

把 `pg.Pool` 包装为参数化查询函数。

## Parameters

### pool

`Pool`

连接池。

## Returns

[`QueryFn`](../type-aliases/QueryFn.md)

满足 [QueryFn](../type-aliases/QueryFn.md) 的查询函数（每次查询独立连接，不参与事务）。
