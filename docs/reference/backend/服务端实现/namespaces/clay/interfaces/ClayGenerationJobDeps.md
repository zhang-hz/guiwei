# Interface: ClayGenerationJobDeps

Worker 执行依赖（组合根注入；测试用 fake）。

## Properties

### compiler

```ts
readonly compiler: ClayCompilePort;
```

编译端口（`createClayCompilerPort()` 或 fake）。

***

### evaluation?

```ts
readonly evaluation?: ClayEvaluationPort;
```

九维评价端口（`review-port.ts`；缺省=不可用证据，不判失败、不绕过）。

***

### evaluationFactory?

```ts
readonly evaluationFactory?: (context: {
  familyId: string | null;
  runId: string;
  signal: AbortSignal;
}) => ClayEvaluationPort;
```

九维评价端口按执行上下文构造（生产用；需要 runId/familyId/signal）。

#### Parameters

##### context

###### familyId

`string` \| `null`

###### runId

`string`

###### signal

`AbortSignal`

#### Returns

`ClayEvaluationPort`

#### Remarks

与 `evaluation` 二选一；两者都缺省时使用不可用端口（检查未完成）。

***

### model?

```ts
readonly model?: ClayAuthorModelPort;
```

模型候选端口（Harness Provider 适配；06/07 章组合根提供）。

***

### modelFactory?

```ts
readonly modelFactory?: (context: ClayGenerationExecContext) => ClayAuthorModelPort;
```

模型候选端口按执行上下文构造（生产用：Provider 调用需要 runId/familyId/signal）。

#### Parameters

##### context

[`ClayGenerationExecContext`](ClayGenerationExecContext.md)

#### Returns

`ClayAuthorModelPort`

#### Remarks

与 `model` 二选一；`model` 优先（测试/静态装配）。

***

### modelLibrary?

```ts
readonly modelLibrary?: ModelLibraryGenerationIntegration;
```

模型库生成集成（Worker 组合根注入）：模型库 Run 绑定存在时，生成收尾改为登记候选 revision 并
回调模型库 Run 状态；缺省时只处理 legacy 内容链 Run（模型库 Run 显式失败，不静默降级）。

***

### newId?

```ts
readonly newId?: () => string;
```

id 生成器（测试注入确定性 id）。

#### Returns

`string`

***

### renderer?

```ts
readonly renderer?: ClayRenderPort;
```

AI 渲染端口（authoring 自检；由 render-job/组合根提供）。

***

### rendererFactory?

```ts
readonly rendererFactory?: (context: ClayGenerationExecContext) => ClayRenderPort;
```

渲染端口按执行上下文构造（生产用：authoring 渲染适配器需要 runId/familyId/signal）。

#### Parameters

##### context

[`ClayGenerationExecContext`](ClayGenerationExecContext.md)

#### Returns

[`ClayRenderPort`](ClayRenderPort.md)

#### Remarks

与 `renderer` 二选一；`renderer` 优先（测试/静态装配）。

***

### revisions

```ts
readonly revisions: Pick<ClayRevisionService, "createFromCompiled" | "list">;
```

revision 服务（落 revision/读最新基线）。

***

### runs

```ts
readonly runs: {
  appendStep(tx: SystemTx, runId: string, input: {
     data: Readonly<Record<string, unknown>>;
     type: "model" | "tool" | "human" | "stage";
  }): Promise<number>;
  attachJob?(tx: SystemTx, runId: string, jobId: string): Promise<unknown>;
  cancel?(runId: string): Promise<unknown>;
  cancelInTransaction?(tx: SystemTx, runId: string, reason: string): Promise<unknown>;
  clearCheckpoint?(tx: SystemTx, runId: string): Promise<unknown>;
  fail(runId: string, error: RunErrorInfo): Promise<unknown>;
  getById?(runId: string): Promise<RunRow | null>;
  getByIdForUpdate?(tx: SystemTx, runId: string): Promise<RunRow | null>;
  getByJobId(jobId: string): Promise<RunRow | null>;
  markRunning(runId: string): Promise<unknown>;
  requestHumanGate(tx: SystemTx, runId: string, input: {
     checkpoint?: Readonly<Record<string, unknown>>;
     data?: Readonly<Record<string, unknown>>;
     reason:   | "family_preview"
        | "human_approval"
        | "sampling_review"
        | "model_action";
  }): Promise<unknown>;
  resolveHumanGate?(tx: SystemTx, runId: string, input: {
     decision: "approved";
     needsContinue: false;
  }): Promise<unknown>;
  saveCheckpoint(tx: SystemTx, runId: string, checkpoint: Readonly<Record<string, unknown>>): Promise<unknown>;
};
```

Run 服务子集（检查点/步骤/闸门/失败）。

#### appendStep()

```ts
appendStep(
   tx: SystemTx, 
   runId: string, 
   input: {
  data: Readonly<Record<string, unknown>>;
  type: "model" | "tool" | "human" | "stage";
}
): Promise<number>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### input

###### data

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### type

`"model"` \| `"tool"` \| `"human"` \| `"stage"`

##### Returns

`Promise`\<`number`\>

#### attachJob()?

```ts
attachJob?(
   tx: SystemTx, 
   runId: string, 
   jobId: string
): Promise<unknown>;
```

把 Run 关联到新任务（continue/check；生产注入）。

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### jobId

`string`

##### Returns

`Promise`\<`unknown`\>

#### cancel()?

```ts
cancel?(runId: string): Promise<unknown>;
```

取消 Run（继续/检查任务收到取消信号时；生产注入）。

##### Parameters

###### runId

`string`

##### Returns

`Promise`\<`unknown`\>

#### cancelInTransaction()?

```ts
cancelInTransaction?(
   tx: SystemTx, 
   runId: string, 
   reason: string
): Promise<unknown>;
```

在调用方事务内取消 Run（取消命令直接收敛等待/排队态；生产注入）。

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### reason

`string`

##### Returns

`Promise`\<`unknown`\>

#### clearCheckpoint()?

```ts
clearCheckpoint?(tx: SystemTx, runId: string): Promise<unknown>;
```

清空检查点正文（终态清理；生产注入）。

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

##### Returns

`Promise`\<`unknown`\>

#### fail()

```ts
fail(runId: string, error: RunErrorInfo): Promise<unknown>;
```

##### Parameters

###### runId

`string`

###### error

[`RunErrorInfo`](../../../../interfaces/RunErrorInfo.md)

##### Returns

`Promise`\<`unknown`\>

#### getById()?

```ts
getById?(runId: string): Promise<RunRow | null>;
```

读取 Run（continue/check 任务按 runId 恢复；生产注入）。

##### Parameters

###### runId

`string`

##### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

#### getByIdForUpdate()?

```ts
getByIdForUpdate?(tx: SystemTx, runId: string): Promise<RunRow | null>;
```

加锁读取 Run（取消命令守卫；生产注入）。

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

##### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

#### getByJobId()

```ts
getByJobId(jobId: string): Promise<RunRow | null>;
```

##### Parameters

###### jobId

`string`

##### Returns

`Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

#### markRunning()

```ts
markRunning(runId: string): Promise<unknown>;
```

##### Parameters

###### runId

`string`

##### Returns

`Promise`\<`unknown`\>

#### requestHumanGate()

```ts
requestHumanGate(
   tx: SystemTx, 
   runId: string, 
   input: {
  checkpoint?: Readonly<Record<string, unknown>>;
  data?: Readonly<Record<string, unknown>>;
  reason:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action";
}
): Promise<unknown>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### input

###### checkpoint?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### data?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### reason

  \| `"family_preview"`
  \| `"human_approval"`
  \| `"sampling_review"`
  \| `"model_action"`

##### Returns

`Promise`\<`unknown`\>

#### resolveHumanGate()?

```ts
resolveHumanGate?(
   tx: SystemTx, 
   runId: string, 
   input: {
  decision: "approved";
  needsContinue: false;
}
): Promise<unknown>;
```

解析人工闸门并迁移 Run 状态（模型库生成成功后把执行 Run 收束为 done；生产注入）。

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### input

###### decision

`"approved"`

###### needsContinue

`false`

##### Returns

`Promise`\<`unknown`\>

#### saveCheckpoint()

```ts
saveCheckpoint(
   tx: SystemTx, 
   runId: string, 
   checkpoint: Readonly<Record<string, unknown>>
): Promise<unknown>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### checkpoint

`Readonly`\<`Record`\<`string`, `unknown`\>\>

##### Returns

`Promise`\<`unknown`\>

***

### workspace?

```ts
readonly workspace?: {
  clear(tx: SystemTx, runId: string): Promise<unknown>;
  mirror(tx: SystemTx, runId: string, checkpoint: ClayRunCheckpoint, status?: ClayWorkspaceStatus): Promise<unknown>;
  read(executor: SqlExecutor, runId: string): Promise<unknown>;
  update(tx: SystemTx, runId: string, patch: {
     revision?: number | null;
     score?: number | null;
     status?: ClayWorkspaceStatus;
     stopReason?: string | null;
  }): Promise<unknown>;
};
```

工作区持久化端口（生产组合根注入；缺省时 AI 路径显式失败，不静默跳过）。

#### clear()

```ts
clear(tx: SystemTx, runId: string): Promise<unknown>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

##### Returns

`Promise`\<`unknown`\>

#### mirror()

```ts
mirror(
   tx: SystemTx, 
   runId: string, 
   checkpoint: ClayRunCheckpoint, 
   status?: ClayWorkspaceStatus
): Promise<unknown>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### checkpoint

[`ClayRunCheckpoint`](ClayRunCheckpoint.md)

###### status?

[`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md)

##### Returns

`Promise`\<`unknown`\>

#### read()

```ts
read(executor: SqlExecutor, runId: string): Promise<unknown>;
```

##### Parameters

###### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

###### runId

`string`

##### Returns

`Promise`\<`unknown`\>

#### update()

```ts
update(
   tx: SystemTx, 
   runId: string, 
   patch: {
  revision?: number | null;
  score?: number | null;
  status?: ClayWorkspaceStatus;
  stopReason?: string | null;
}
): Promise<unknown>;
```

##### Parameters

###### tx

[`SystemTx`](../../../../interfaces/SystemTx.md)

###### runId

`string`

###### patch

###### revision?

`number` \| `null`

###### score?

`number` \| `null`

###### status?

[`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md)

###### stopReason?

`string` \| `null`

##### Returns

`Promise`\<`unknown`\>

#### Remarks

生成任务要求该端口存在；单元测试可注入内存实现。
