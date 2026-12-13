# Function: createUnitOfWork()

```ts
function createUnitOfWork(options: CreateUnitOfWorkOptions): UnitOfWork;
```

创建 Unit of Work。

## Parameters

### options

[`CreateUnitOfWorkOptions`](../interfaces/CreateUnitOfWorkOptions.md)

连接池、默认超时与观测回调。

## Returns

[`UnitOfWork`](../interfaces/UnitOfWork.md)

UoW 实例；同一实例可并发服务多个请求（每次 `run` 独占一条连接）。
