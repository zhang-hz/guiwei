# Class: RunEngine

Run 执行引擎；一个进程内可承载多个并发运行时 Run 与单并发生产 Run。

## Constructors

### Constructor

```ts
new RunEngine(options: RunEngineOptions): RunEngine;
```

#### Parameters

##### options

[`RunEngineOptions`](../interfaces/RunEngineOptions.md)

端口与执行策略。

#### Returns

`RunEngine`

## Methods

### cancelRun()

```ts
cancelRun(runId: string, reason?: string): Promise<"canceled" | "queued" | "running" | "waiting_human" | "done" | "failed">;
```

取消 Run。

#### Parameters

##### runId

`string`

Run ID。

##### reason?

`string`

取消原因摘要（只记录字符数，不记录全文）。

#### Returns

`Promise`\<`"canceled"` \| `"queued"` \| `"running"` \| `"waiting_human"` \| `"done"` \| `"failed"`\>

取消后的状态；已终态时返回原状态。

***

### continueProductionRun()

```ts
continueProductionRun(runId: string, options?: ExecutionSliceOptions): Promise<ProductionRunResult>;
```

从检查点续跑生产 Run（Worker 崩溃恢复/优雅停机使用）。

#### Parameters

##### runId

`string`

Run ID。

##### options?

[`ExecutionSliceOptions`](../interfaces/ExecutionSliceOptions.md) = `{}`

执行切片选项。

#### Returns

`Promise`\<[`ProductionRunResult`](../interfaces/ProductionRunResult.md)\>

当前 Run 状态；若仍在闸门则原样返回 `waiting_human`。

***

### createProductionRun()

```ts
createProductionRun(request: StartRunRequest): Promise<{
  checkpoint: RunCheckpoint;
  runId: string;
}>;
```

创建生产 Run（queued）并写入初始检查点；Worker 随后调用 [RunEngine.executeProductionRun](#executeproductionrun)。

#### Parameters

##### request

[`StartRunRequest`](../interfaces/StartRunRequest.md)

启动请求。

#### Returns

`Promise`\<\{
  `checkpoint`: [`RunCheckpoint`](../interfaces/RunCheckpoint.md);
  `runId`: `string`;
\}\>

Run ID 与初始检查点；生产 Run 与 `jobs` 同事务创建由 Host 负责。

***

### executeProductionRun()

```ts
executeProductionRun(runId: string, options?: ExecutionSliceOptions): Promise<ProductionRunResult>;
```

执行（或续跑）生产 Run 的一个执行切片。

#### Parameters

##### runId

`string`

Run ID。

##### options?

[`ExecutionSliceOptions`](../interfaces/ExecutionSliceOptions.md) = `{}`

执行切片选项。

#### Returns

`Promise`\<[`ProductionRunResult`](../interfaces/ProductionRunResult.md)\>

当前 Run 状态与检查点；切片耗尽时返回 `status='running'`，调用方可再次续跑。

***

### resumeProductionRun()

```ts
resumeProductionRun(runId: string, decision: HumanGateDecision): Promise<ProductionRunResult>;
```

注入人工闸门决定并恢复生产 Run。

#### Parameters

##### runId

`string`

Run ID。

##### decision

[`HumanGateDecision`](../interfaces/HumanGateDecision.md)

上层 service 校验权限与状态后的决定。

#### Returns

`Promise`\<[`ProductionRunResult`](../interfaces/ProductionRunResult.md)\>

决定后的 Run 状态（继续迭代可能再次进入 `waiting_human`）。

#### Throws

[HarnessRunError](HarnessRunError.md) Run 不在 `waiting_human`、已有不同决定或已终态时抛出。

***

### runRuntime()

```ts
runRuntime(request: StartRunRequest, options?: {
  signal?: AbortSignal;
}): Promise<RuntimeRunResult>;
```

执行运行时 Run（API 内存执行）。

#### Parameters

##### request

[`StartRunRequest`](../interfaces/StartRunRequest.md)

启动请求。

##### options?

外部取消信号（HTTP 请求中断）。

###### signal?

`AbortSignal`

#### Returns

`Promise`\<[`RuntimeRunResult`](../interfaces/RuntimeRunResult.md)\>

终态结果与用量摘要；失败/取消不抛异常。
