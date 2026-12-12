# Interface: ExecutionInit

执行上下文初始化参数。

## Properties

### controller

```ts
readonly controller: AbortController;
```

取消控制器。

***

### host

```ts
readonly host: HarnessHost;
```

Harness 宿主（由 Profile 决定）。

***

### kind

```ts
readonly kind: "runtime" | "production";
```

Run 类型。

***

### messages

```ts
readonly messages: readonly LlmMessage[];
```

初始会话消息。

***

### restored?

```ts
readonly restored?: {
  artifactRefs?: readonly ArtifactRef[];
  callVersion?: string | null;
  fallbackUsed?: boolean;
  gate?: HumanGateState | null;
  output?: JsonValue;
  outputText?: string | null;
  repairCount?: number;
  revisionCount?: number;
  stage?: StageCheckpointData;
  stepSeq?: number;
  turnIndex?: number;
  usage?: RunUsage;
};
```

恢复时的可选初始状态。

#### artifactRefs?

```ts
readonly artifactRefs?: readonly ArtifactRef[];
```

#### callVersion?

```ts
readonly callVersion?: string | null;
```

#### fallbackUsed?

```ts
readonly fallbackUsed?: boolean;
```

#### gate?

```ts
readonly gate?: HumanGateState | null;
```

#### output?

```ts
readonly output?: JsonValue;
```

#### outputText?

```ts
readonly outputText?: string | null;
```

#### repairCount?

```ts
readonly repairCount?: number;
```

#### revisionCount?

```ts
readonly revisionCount?: number;
```

#### stage?

```ts
readonly stage?: StageCheckpointData;
```

#### stepSeq?

```ts
readonly stepSeq?: number;
```

#### turnIndex?

```ts
readonly turnIndex?: number;
```

#### usage?

```ts
readonly usage?: RunUsage;
```

***

### runId

```ts
readonly runId: string;
```

Run ID。

***

### signal

```ts
readonly signal: AbortSignal;
```

当前执行切片的取消信号。

***

### snapshot

```ts
readonly snapshot: ProfileSnapshot;
```

Profile 快照。

***

### spec

```ts
readonly spec: RunSpec;
```

冻结的 Run 规格。

***

### startedAtMs

```ts
readonly startedAtMs: number;
```

当前执行切片开始时刻（毫秒时间戳）；用于时长预算。

***

### toolDefs

```ts
readonly toolDefs: readonly ToolDefinition[];
```

可见工具定义（含 `tool.result.read`）。
