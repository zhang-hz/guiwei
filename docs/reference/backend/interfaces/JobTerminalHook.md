# Interface: JobTerminalHook

任务终态观察者钩子：把「任务终态」收敛到关联领域状态（如 Clay Run 状态机）。

## Remarks

在同一结算事务内调用；实现必须幂等（重复结算/重试安全），失败会回滚任务结算，
由任务重试重放。用于 G-03：job canceled/dead 必须驱动关联 Run 进入终态并回收中间内容。

## Extended by

- [`ClayRunConvergencePort`](../服务端实现/namespaces/clay/interfaces/ClayRunConvergencePort.md)

## Methods

### onJobSettled()

```ts
onJobSettled(tx: SystemTx, input: JobSettledInput): Promise<void>;
```

任务进入终态时调用。

#### Parameters

##### tx

[`SystemTx`](SystemTx.md)

任务结算事务执行器。

##### input

[`JobSettledInput`](JobSettledInput.md)

任务 id/类型/家庭/终态与错误摘要。

#### Returns

`Promise`\<`void`\>
