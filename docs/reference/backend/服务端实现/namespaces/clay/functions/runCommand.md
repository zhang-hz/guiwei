# Function: runCommand()

```ts
function runCommand<T>(
   deps: ModelLibraryServiceDeps, 
   context: CommandContext, 
   profile: {
  statementTimeoutMs: number;
  timeoutMs: number;
}, 
   work: (tx: Tx) => Promise<T>
): Promise<T>;
```

在家庭作用域事务中执行命令（UoW 的唯一入口）。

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
