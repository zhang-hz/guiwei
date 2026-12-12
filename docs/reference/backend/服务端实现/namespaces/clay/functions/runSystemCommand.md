# Function: runSystemCommand()

```ts
function runSystemCommand<T>(
   deps: ModelLibraryServiceDeps, 
   context: CommandContext, 
   profile: {
  statementTimeoutMs: number;
  timeoutMs: number;
}, 
   work: (tx: Tx) => Promise<T>
): Promise<T>;
```

在系统作用域事务中执行端口回调（Worker/导入无家庭会话）。

## Type Parameters

### T

`T`

结果类型。

## Parameters

### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

服务依赖。

### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文。

### profile

超时档位。

#### statementTimeoutMs

`number`

#### timeoutMs

`number`

### work

(`tx`: [`Tx`](../../../../interfaces/Tx.md)) => `Promise`\<`T`\>

事务体。

## Returns

`Promise`\<`T`\>

事务体结果。
