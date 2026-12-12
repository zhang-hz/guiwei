# Interface: ClayRunCheckpoint

运行检查点（持久化到 `runs.checkpoint`；恢复所需最小状态）。

## Properties

### evaluation

```ts
readonly evaluation: ClayEvaluationEvidence | null;
```

评价证据（已评价时）。

***

### imageIdentity

```ts
readonly imageIdentity: ClayImageIdentity | null;
```

五视图身份（已渲染时）。

***

### inputHash

```ts
readonly inputHash: string;
```

输入哈希（冻结请求）。

***

### irHash

```ts
readonly irHash: string | null;
```

IR 身份（未编译时为 null）。

***

### ledger

```ts
readonly ledger: ClayBudgetLedger;
```

预算账本。

***

### measurement

```ts
readonly measurement: ClayCompileStats | null;
```

原型测量（已编译时）。

***

### round

```ts
readonly round: number;
```

当前轮次与阶段摘要（不保存完整对话）。

***

### sessionSummary

```ts
readonly sessionSummary: {
  lastFeedbackHash: string | null;
  promptVersion: string;
  systemPromptHash: string;
  toolResultCount: number;
  userPromptHash: string;
};
```

会话摘要（system/user 固定提示的哈希 + 最近工具结果引用，不保存完整对话）。

#### lastFeedbackHash

```ts
readonly lastFeedbackHash: string | null;
```

#### promptVersion

```ts
readonly promptVersion: string;
```

#### systemPromptHash

```ts
readonly systemPromptHash: string;
```

#### toolResultCount

```ts
readonly toolResultCount: number;
```

#### userPromptHash

```ts
readonly userPromptHash: string;
```

***

### sourceHash

```ts
readonly sourceHash: string;
```

Source 身份。

***

### stage

```ts
readonly stage: ClayRunStage;
```

已通过的最高阶段；`done`/`failed` 为终态。

***

### targetSnapshotHash

```ts
readonly targetSnapshotHash: string;
```

目标快照哈希。

***

### versions

```ts
readonly versions: 
  | {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
}
  | null;
```

版本向量（已编译时）。

#### Union Members

##### Type Literal

```ts
{
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
}
```

##### clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

##### compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

##### kitVersion

```ts
kitVersion: string;
```

Kit 版本。

##### qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

##### sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。

***

`null`

***

### workspace

```ts
readonly workspace: ClayWorkspaceSnapshot;
```

工作区快照（恢复时复用；不包含模型会话全文）。

***

### workspaceVersion

```ts
readonly workspaceVersion: number;
```

工作区版本。
