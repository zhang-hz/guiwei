# Interface: ClayRunConvergenceRunsPort

收敛所需的 RunsService 能力（接口收窄，避免模块互相依赖具体类）。

## Methods

### cancelInTransaction()

```ts
cancelInTransaction(
   tx: SystemTx, 
   runId: string, 
   reason: string
): Promise<RunRow>;
```

在调用方事务内把 Run 置 canceled（写原因步骤）。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### runId

`string`

##### reason

`string`

#### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md)\>

***

### clearCheckpoint()

```ts
clearCheckpoint(tx: SystemTx, runId: string): Promise<RunRow>;
```

清空检查点正文。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### runId

`string`

#### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md)\>

***

### clearTerminalCheckpointsInTransaction()

```ts
clearTerminalCheckpointsInTransaction(tx: SystemTx, limit: number): Promise<number>;
```

清空一批终态 Run 的检查点正文。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### limit

`number`

#### Returns

`Promise`\<`number`\>

***

### expireWaitingHumanInTransaction()

```ts
expireWaitingHumanInTransaction(
   tx: SystemTx, 
   updatedBefore: Date, 
   limit: number
): Promise<{
  expired: number;
  hasMore: boolean;
}>;
```

收尾一批超过 TTL 的 waiting_human Run。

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

### failInTransaction()

```ts
failInTransaction(
   tx: SystemTx, 
   runId: string, 
   error: RunErrorInfo
): Promise<RunRow>;
```

在调用方事务内把 Run 置 failed。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### runId

`string`

##### error

[`RunErrorInfo`](../../../../interfaces/RunErrorInfo.md)

#### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md)\>

***

### getByJobIdForUpdate()

```ts
getByJobIdForUpdate(tx: SystemTx, jobId: string): Promise<RunRow | null>;
```

按 job 读取生产 Run（加行锁）。

#### Parameters

##### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

##### jobId

`string`

#### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>
