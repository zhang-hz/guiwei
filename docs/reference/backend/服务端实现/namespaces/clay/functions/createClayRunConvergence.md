# Function: createClayRunConvergence()

```ts
function createClayRunConvergence(options: ClayRunConvergenceOptions): ClayRunConvergencePort;
```

创建 Clay Run 收敛端口。

## Parameters

### options

[`ClayRunConvergenceOptions`](../interfaces/ClayRunConvergenceOptions.md)

Run 服务（事务方法）。

## Returns

[`ClayRunConvergencePort`](../interfaces/ClayRunConvergencePort.md)

任务终态钩子 + TTL/残留清理端口。
