# Function: createClayGenerationJobDeps()

```ts
function createClayGenerationJobDeps(options: {
  compiler: ClayCompilePort;
  evaluation?: ClayEvaluationPort;
  evaluationFactory?: (context: {
     familyId: string | null;
     runId: string;
     signal: AbortSignal;
  }) => ClayEvaluationPort;
  model?: ClayAuthorModelPort;
  modelFactory?: (context: ClayGenerationExecContext) => ClayAuthorModelPort;
  modelLibrary?: ModelLibraryGenerationIntegration;
  newId?: () => string;
  renderer?: ClayRenderPort;
  rendererFactory?: (context: ClayGenerationExecContext) => ClayRenderPort;
  revisions: Pick<ClayRevisionService, "createFromCompiled" | "list">;
  runs: {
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
  workspace: {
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
}): ClayGenerationJobDeps;
```

创建生成 job 执行依赖（组合根用；测试可直接构造 `ClayGenerationJobDeps`）。

## Parameters

### options

编译/渲染/模型/审查端口与可选覆盖。

#### compiler

[`ClayCompilePort`](../interfaces/ClayCompilePort.md)

#### evaluation?

`ClayEvaluationPort`

#### evaluationFactory?

(`context`: \{
  `familyId`: `string` \| `null`;
  `runId`: `string`;
  `signal`: `AbortSignal`;
\}) => `ClayEvaluationPort`

#### model?

`ClayAuthorModelPort`

#### modelFactory?

(`context`: [`ClayGenerationExecContext`](../interfaces/ClayGenerationExecContext.md)) => `ClayAuthorModelPort`

#### modelLibrary?

[`ModelLibraryGenerationIntegration`](../interfaces/ModelLibraryGenerationIntegration.md)

#### newId?

() => `string`

#### renderer?

[`ClayRenderPort`](../interfaces/ClayRenderPort.md)

#### rendererFactory?

(`context`: [`ClayGenerationExecContext`](../interfaces/ClayGenerationExecContext.md)) => [`ClayRenderPort`](../interfaces/ClayRenderPort.md)

#### revisions

`Pick`\<[`ClayRevisionService`](../classes/ClayRevisionService.md), `"createFromCompiled"` \| `"list"`\>

#### runs

\{
  `appendStep`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
     `data`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
     `type`: `"model"` \| `"tool"` \| `"human"` \| `"stage"`;
  \}): `Promise`\<`number`\>;
  `attachJob?`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `jobId`: `string`): `Promise`\<`unknown`\>;
  `cancel?`(`runId`: `string`): `Promise`\<`unknown`\>;
  `cancelInTransaction?`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `reason`: `string`): `Promise`\<`unknown`\>;
  `clearCheckpoint?`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`): `Promise`\<`unknown`\>;
  `fail`(`runId`: `string`, `error`: [`RunErrorInfo`](../../../../interfaces/RunErrorInfo.md)): `Promise`\<`unknown`\>;
  `getById?`(`runId`: `string`): `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>;
  `getByIdForUpdate?`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`): `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>;
  `getByJobId`(`jobId`: `string`): `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>;
  `markRunning`(`runId`: `string`): `Promise`\<`unknown`\>;
  `requestHumanGate`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
     `checkpoint?`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
     `data?`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
     `reason`:   \| `"family_preview"`
        \| `"human_approval"`
        \| `"sampling_review"`
        \| `"model_action"`;
  \}): `Promise`\<`unknown`\>;
  `resolveHumanGate?`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
     `decision`: `"approved"`;
     `needsContinue`: `false`;
  \}): `Promise`\<`unknown`\>;
  `saveCheckpoint`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `checkpoint`: `Readonly`\<`Record`\<`string`, `unknown`\>\>): `Promise`\<`unknown`\>;
\}

#### runs.appendStep

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
  `data`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
  `type`: `"model"` \| `"tool"` \| `"human"` \| `"stage"`;
\}) => `Promise`\<`number`\>

#### runs.attachJob?

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `jobId`: `string`) => `Promise`\<`unknown`\>

把 Run 关联到新任务（continue/check；生产注入）。

#### runs.cancel?

(`runId`: `string`) => `Promise`\<`unknown`\>

取消 Run（继续/检查任务收到取消信号时；生产注入）。

#### runs.cancelInTransaction?

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `reason`: `string`) => `Promise`\<`unknown`\>

在调用方事务内取消 Run（取消命令直接收敛等待/排队态；生产注入）。

#### runs.clearCheckpoint?

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`) => `Promise`\<`unknown`\>

清空检查点正文（终态清理；生产注入）。

#### runs.fail

(`runId`: `string`, `error`: [`RunErrorInfo`](../../../../interfaces/RunErrorInfo.md)) => `Promise`\<`unknown`\>

#### runs.getById?

(`runId`: `string`) => `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

读取 Run（continue/check 任务按 runId 恢复；生产注入）。

#### runs.getByIdForUpdate?

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`) => `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

加锁读取 Run（取消命令守卫；生产注入）。

#### runs.getByJobId

(`jobId`: `string`) => `Promise`\<[`RunRow`](../../../../interfaces/RunRow.md) \| `null`\>

#### runs.markRunning

(`runId`: `string`) => `Promise`\<`unknown`\>

#### runs.requestHumanGate

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
  `checkpoint?`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
  `data?`: `Readonly`\<`Record`\<`string`, `unknown`\>\>;
  `reason`:   \| `"family_preview"`
     \| `"human_approval"`
     \| `"sampling_review"`
     \| `"model_action"`;
\}) => `Promise`\<`unknown`\>

#### runs.resolveHumanGate?

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `input`: \{
  `decision`: `"approved"`;
  `needsContinue`: `false`;
\}) => `Promise`\<`unknown`\>

解析人工闸门并迁移 Run 状态（模型库生成成功后把执行 Run 收束为 done；生产注入）。

#### runs.saveCheckpoint

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `checkpoint`: `Readonly`\<`Record`\<`string`, `unknown`\>\>) => `Promise`\<`unknown`\>

#### workspace

\{
  `clear`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`): `Promise`\<`unknown`\>;
  `mirror`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `checkpoint`: [`ClayRunCheckpoint`](../interfaces/ClayRunCheckpoint.md), `status?`: [`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md)): `Promise`\<`unknown`\>;
  `read`(`executor`: [`SqlExecutor`](../../../../interfaces/SqlExecutor.md), `runId`: `string`): `Promise`\<`unknown`\>;
  `update`(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `patch`: \{
     `revision?`: `number` \| `null`;
     `score?`: `number` \| `null`;
     `status?`: [`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md);
     `stopReason?`: `string` \| `null`;
  \}): `Promise`\<`unknown`\>;
\}

#### workspace.clear

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`) => `Promise`\<`unknown`\>

#### workspace.mirror

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `checkpoint`: [`ClayRunCheckpoint`](../interfaces/ClayRunCheckpoint.md), `status?`: [`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md)) => `Promise`\<`unknown`\>

#### workspace.read

(`executor`: [`SqlExecutor`](../../../../interfaces/SqlExecutor.md), `runId`: `string`) => `Promise`\<`unknown`\>

#### workspace.update

(`tx`: [`SystemTx`](../../../../interfaces/SystemTx.md), `runId`: `string`, `patch`: \{
  `revision?`: `number` \| `null`;
  `score?`: `number` \| `null`;
  `status?`: [`ClayWorkspaceStatus`](../type-aliases/ClayWorkspaceStatus.md);
  `stopReason?`: `string` \| `null`;
\}) => `Promise`\<`unknown`\>

## Returns

[`ClayGenerationJobDeps`](../interfaces/ClayGenerationJobDeps.md)

可直接传给 `executeClayGenerateJob` 的依赖。
