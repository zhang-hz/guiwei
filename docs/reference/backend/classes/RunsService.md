# Class: RunsService

Run 服务实现。

## Constructors

### Constructor

```ts
new RunsService(options: RunsServiceOptions): RunsService;
```

#### Parameters

##### options

[`RunsServiceOptions`](../interfaces/RunsServiceOptions.md)

连接池、UoW 与终态清理端口。

#### Returns

`RunsService`

## Methods

### appendStep()

```ts
appendStep(
   tx: SystemTx, 
   runId: string, 
   input: AppendRunStepInput
): Promise<number>;
```

追加运行步骤（仅生产 Run；终态 Run 不得追加）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### input

[`AppendRunStepInput`](../interfaces/AppendRunStepInput.md)

步骤类型与数据。

#### Returns

`Promise`\<`number`\>

新步骤序号。

***

### attachJob()

```ts
attachJob(
   tx: SystemTx, 
   runId: string, 
   jobId: string
): Promise<RunRow>;
```

把 Run 关联到新的任务（用户 continue/check 后以新 job 恢复同一 Run）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### jobId

`string`

新任务 id。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

#### Throws

[RunStateError](RunStateError.md) Run 不存在或已终态。

***

### cancel()

```ts
cancel(runId: string): Promise<RunRow>;
```

把 Run 置 canceled。

#### Parameters

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### cancelInTransaction()

```ts
cancelInTransaction(
   tx: SystemTx, 
   runId: string, 
   reason: string
): Promise<RunRow>;
```

在调用方事务内把 Run 置 canceled（命令/清理使用；不走独立 UoW）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### reason

`string`

取消原因摘要（写入 run_steps）

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

#### Throws

[RunStateError](RunStateError.md) Run 不存在或迁移非法。

***

### clearCheckpoint()

```ts
clearCheckpoint(tx: SystemTx, runId: string): Promise<RunRow>;
```

清空检查点正文（终态清理；不改变 Run 状态）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### clearTerminalCheckpointsInTransaction()

```ts
clearTerminalCheckpointsInTransaction(tx: SystemTx, limit: number): Promise<number>;
```

在调用方事务内清空一批终态 Run 的检查点正文（终态残留收敛，G-02）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

事务执行器。

##### limit

`number`

单批上限。

#### Returns

`Promise`\<`number`\>

清理行数。

***

### createProductionRun()

```ts
createProductionRun(tx: SystemTx, input: CreateProductionRunInput): Promise<RunRow>;
```

创建生产 Run（与入队 job 同事务）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### input

[`CreateProductionRunInput`](../interfaces/CreateProductionRunInput.md)

生产 Run 参数。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

新建 Run 行（状态 queued）。

***

### createRuntimeRun()

```ts
createRuntimeRun(tx: SystemTx, input: CreateRuntimeRunInput): Promise<RunRow>;
```

创建运行时 Run 摘要（调用 AI 的请求内使用）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### input

[`CreateRuntimeRunInput`](../interfaces/CreateRuntimeRunInput.md)

运行时 Run 参数。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

新建 Run 行（状态 running）。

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

在调用方事务内收尾超过 TTL 的 `waiting_human` 生产 Run（G-04）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

事务执行器。

##### updatedBefore

`Date`

TTL 截止时刻（`updated_at` 早于该时刻）。

##### limit

`number`

单批上限。

#### Returns

`Promise`\<\{
  `expired`: `number`;
  `hasMore`: `boolean`;
\}\>

本批收尾数量与是否还有剩余。

#### Remarks

到期自动 canceled：清检查点、调用终态清理端口回收工作区、写 `run_steps`。
单批有限；重复执行幂等（终态 Run 不再命中）。

***

### fail()

```ts
fail(runId: string, error: RunErrorInfo): Promise<RunRow>;
```

把运行中的 Run（生产或运行时）置 failed。

#### Parameters

##### runId

`string`

Run ID。

##### error

[`RunErrorInfo`](../interfaces/RunErrorInfo.md)

错误摘要。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### failInTransaction()

```ts
failInTransaction(
   tx: SystemTx, 
   runId: string, 
   error: RunErrorInfo
): Promise<RunRow>;
```

在调用方事务内把 Run 置 failed（任务终结收敛使用；不走独立 UoW）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

事务执行器。

##### runId

`string`

Run ID。

##### error

[`RunErrorInfo`](../interfaces/RunErrorInfo.md)

错误摘要。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

#### Throws

[RunStateError](RunStateError.md) Run 不存在或迁移非法。

***

### failRunningProductionRuns()

```ts
failRunningProductionRuns(): Promise<number>;
```

启动恢复：把上次异常退出遗留的 running 生产 Run 置 failed（WORKER_RESTART）并收敛中间内容。

#### Returns

`Promise`\<`number`\>

被置失败的 Run 数量。

#### Remarks

G-02：只改状态会让工作区/检查点活到 90 天保留期；这里在同一事务内清检查点
（SQL 内完成）并调用终态清理端口回收工作区，恢复顺序为「先收敛再重新排队任务」。

***

### finishRuntime()

```ts
finishRuntime(runId: string, input: {
  error?: RunErrorInfo;
  output?: Readonly<Record<string, unknown>>;
  status: "done" | "failed" | "canceled";
}): Promise<RunRow>;
```

结束运行时 Run（写 output 摘要后进入终态）。

#### Parameters

##### runId

`string`

Run ID。

##### input

终态、输出摘要与错误。

###### error?

[`RunErrorInfo`](../interfaces/RunErrorInfo.md)

###### output?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### status

`"done"` \| `"failed"` \| `"canceled"`

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### getById()

```ts
getById(runId: string): Promise<RunRow | null>;
```

按 ID 读取 Run。

#### Parameters

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。

***

### getByIdForUpdate()

```ts
getByIdForUpdate(tx: SystemTx, runId: string): Promise<RunRow | null>;
```

在调用方事务内读取并锁定 Run。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。

***

### getByJobId()

```ts
getByJobId(jobId: string): Promise<RunRow | null>;
```

按 job ID 读取生产 Run。

#### Parameters

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。

***

### getByJobIdForUpdate()

```ts
getByJobIdForUpdate(tx: SystemTx, jobId: string): Promise<RunRow | null>;
```

在调用方事务内读取按 job 关联的生产 Run（加行锁）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

事务执行器。

##### jobId

`string`

任务 ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md) \| `null`\>

Run 行；不存在时 null。

***

### listSteps()

```ts
listSteps(runId: string): Promise<RunStepRow[]>;
```

读取 Run 步骤。

#### Parameters

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunStepRow`](../interfaces/RunStepRow.md)[]\>

步骤列表（只追加）。

***

### markRunning()

```ts
markRunning(runId: string): Promise<RunRow>;
```

把生产 Run 从 queued 置 running（claim SQL 之外的手动路径）。

#### Parameters

##### runId

`string`

Run ID。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### requestHumanGate()

```ts
requestHumanGate(
   tx: SystemTx, 
   runId: string, 
   input: RequestHumanGateInput
): Promise<RunRow>;
```

请求人工闸门：仅生产 Run 的 running → waiting_human。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### input

[`RequestHumanGateInput`](../interfaces/RequestHumanGateInput.md)

等待原因、检查点与步骤数据。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

***

### resolveHumanGate()

```ts
resolveHumanGate(
   tx: SystemTx, 
   runId: string, 
   input: ResolveHumanGateInput
): Promise<HumanGateResolution>;
```

解析人工闸门决定并迁移 Run 状态。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### input

[`ResolveHumanGateInput`](../interfaces/ResolveHumanGateInput.md)

决定与是否继续修订。

#### Returns

`Promise`\<[`HumanGateResolution`](../interfaces/HumanGateResolution.md)\>

迁移计划（目标状态、是否需要 model.continue 任务）。

#### Remarks

迁移规则（backend.md §8.2 第 3 条）：
- 需要继续 AI 修订：`waiting_human → running`，调用方必须同事务入队 `model.continue`；
- 不需要继续：`waiting_human → done` 并写 `output.decision`。
条目发布状态迁移不属于 Run 服务，由模型/目录模块在调用方事务内完成。

#### Throws

[RunDomainError](RunDomainError.md) Run 不处于 waiting_human 时抛出 409。

***

### resumeWaitingRun()

```ts
resumeWaitingRun(
   tx: SystemTx, 
   runId: string, 
   reason: string
): Promise<RunRow>;
```

人工闸门恢复为运行中（continue/check 新建 job 前调用）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### reason

`string`

恢复原因（continue/check/retry）。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。

#### Remarks

与 `resolveHumanGate` 的差别：不写审查决定（这不是审批结论），
只记录恢复原因与新的任务；Run 从 `waiting_human` 回到 `running`。

#### Throws

[RunStateError](RunStateError.md) 非等待态或迁移非法时抛出。

***

### saveCheckpoint()

```ts
saveCheckpoint(
   tx: SystemTx, 
   runId: string, 
   checkpoint: Readonly<Record<string, unknown>>
): Promise<RunRow>;
```

保存检查点（供人工闸门/Worker 恢复使用）。

#### Parameters

##### tx

[`SystemTx`](../interfaces/SystemTx.md)

系统作用域事务。

##### runId

`string`

Run ID。

##### checkpoint

`Readonly`\<`Record`\<`string`, `unknown`\>\>

检查点数据。

#### Returns

`Promise`\<[`RunRow`](../interfaces/RunRow.md)\>

更新后的 Run 行。
