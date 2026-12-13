# Interface: RunExecutionContext

Run 执行上下文；由 RunEngine 在每次执行切片开始时构造。

## Remarks

可变字段（`turnIndex`/`output`/`gate` 等）只在单线程异步循环内推进；
并发 Run 各自持有独立上下文，不共享会话与结果栈。

## Properties

### artifactRefs

```ts
readonly artifactRefs: ArtifactRef[];
```

工具产物引用（可变）。

***

### budget

```ts
readonly budget: RunBudgetTracker;
```

预算跟踪器（含累计用量）。

***

### callVersion

```ts
callVersion: string | null;
```

最终调用版本。

***

### controller

```ts
readonly controller: AbortController;
```

取消控制器。

***

### deps

```ts
readonly deps: RunEngineDeps;
```

依赖集合。

***

### fallbackUsed

```ts
fallbackUsed: boolean;
```

是否使用过回退 Provider。

***

### gate

```ts
gate: HumanGateState | null;
```

人工闸门状态。

***

### host

```ts
readonly host: HarnessHost;
```

Harness 宿主。

***

### kind

```ts
readonly kind: "runtime" | "production";
```

Run 类型。

***

### output

```ts
output: JsonValue;
```

已通过校验的 canonical 输出。

***

### outputText

```ts
outputText: string | null;
```

纯文本输出（无输出 schema 时）。

***

### resultStack

```ts
readonly resultStack: ResultStack;
```

工具结果栈（本执行切片）。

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

取消信号。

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

### stage

```ts
stage: StageCheckpointData;
```

业务阶段数据。

***

### stepSeq

```ts
stepSeq: number;
```

`run_steps` 序号；仅生产 Run 使用。

***

### toolDefs

```ts
readonly toolDefs: readonly ToolDefinition[];
```

可见工具定义。

***

### transcript

```ts
readonly transcript: LlmMessage[];
```

会话消息（可变）；每模型独立。

***

### turnIndex

```ts
turnIndex: number;
```

累计完成的模型回合数。
