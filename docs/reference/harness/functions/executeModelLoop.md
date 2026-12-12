# Function: executeModelLoop()

```ts
function executeModelLoop(context: RunExecutionContext, options: LoopOptions): Promise<LoopOutcome>;
```

执行模型循环（一次执行切片）。

## Parameters

### context

[`RunExecutionContext`](../interfaces/RunExecutionContext.md)

执行上下文。

### options

[`LoopOptions`](../interfaces/LoopOptions.md)

执行切片限制。

## Returns

`Promise`\<[`LoopOutcome`](../type-aliases/LoopOutcome.md)\>

循环结果：完成、失败、取消、等待人工或切片耗尽暂停。
