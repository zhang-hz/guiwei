# Interface: ToolExecutionContext

工具执行上下文；由 Harness 构造并注入，模型不可伪造。

## Properties

### callId

```ts
readonly callId: string;
```

工具调用稳定 ID（`${runId}:${turn}:${index}`）；领域工具用作幂等键。

***

### runId

```ts
readonly runId: string;
```

当前 Run ID；用于审计与预算归因。

***

### runKind

```ts
readonly runKind: HarnessHost;
```

当前 Run 宿主。

***

### scope

```ts
readonly scope: RunScope;
```

Run 作用域；工具只能读取该作用域内的数据。

***

### signal

```ts
readonly signal: AbortSignal;
```

取消/超时信号；工具必须在长耗时操作中协作检查。

***

### startedAt

```ts
readonly startedAt: Date;
```

执行开始时刻（UTC）；工具不得自行读系统时间以保持可回放。
