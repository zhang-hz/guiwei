# Interface: ClayRunConvergencePort

Clay Run 收敛端口（Worker 组合根装配）。

## Extends

- [`JobTerminalHook`](../../../../interfaces/JobTerminalHook.md)

## Methods

### expireWaitingHuman()

```ts
expireWaitingHuman(
   tx: SystemTx, 
   updatedBefore: Date, 
   limit: number
): Promise<{
  expired: number;
  hasMore: boolean;
}>;
```

收尾超过 TTL 的 waiting_human Run（G-04）。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### updatedBefore

`Date`

##### limit

`number`

#### Returns

`Promise`\<\{
  `expired`: `number`;
  `hasMore`: `boolean`;
\}\>

***

### onJobSettled()

```ts
onJobSettled(tx: SystemTx, input: JobSettledInput): Promise<void>;
```

任务进入终态时调用。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

任务结算事务执行器。

##### input

[`JobSettledInput`](../../../../interfaces/JobSettledInput.md)

任务 id/类型/家庭/终态与错误摘要。

#### Returns

`Promise`\<`void`\>

#### Inherited from

[`JobTerminalHook`](../../../../interfaces/JobTerminalHook.md).[`onJobSettled`](../../../../interfaces/JobTerminalHook.md#onjobsettled)

***

### settleTerminalResidue()

```ts
settleTerminalResidue(tx: SystemTx, limit: number): Promise<{
  converged: number;
  hasMore: boolean;
}>;
```

清理终态 Run 遗留的检查点与工作区（G-02 安全网）。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### limit

`number`

#### Returns

`Promise`\<\{
  `converged`: `number`;
  `hasMore`: `boolean`;
\}\>
