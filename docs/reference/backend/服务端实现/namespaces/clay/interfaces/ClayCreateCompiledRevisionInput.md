# Interface: ClayCreateCompiledRevisionInput

创建 revision 入参（编译成功后由 generation/job 调用）。

## Properties

### compiled

```ts
readonly compiled: ClayCompilePayload;
```

编译产物（已通过 05 章门禁）。

***

### createdBy?

```ts
readonly createdBy?: string | null;
```

创建者（AI 为 null）。

***

### currentJobId?

```ts
readonly currentJobId?: string | null;
```

正在写入本 revision 的当前任务 id。

#### Remarks

单写者校验排除该任务自身（任务在 `queued`/`running` 时 `runs.input.modelId`
会命中同模型，若不排除会把当前生成任务误判为并发写者）；其它进行中任务仍视为冲突。

***

### generator?

```ts
readonly generator?: string | null;
```

生成器标识（如 harness/model-author）。

***

### modelId

```ts
readonly modelId: string;
```

***

### origin

```ts
readonly origin: "system" | "ai_generated" | "human_edited";
```

来源。

***

### referenceFileIds?

```ts
readonly referenceFileIds?: readonly string[];
```

参考文件 id（证据）。

***

### requestId?

```ts
readonly requestId?: string | null;
```

审计 requestId。

***

### runId?

```ts
readonly runId?: string | null;
```

生成 Run id（可空）。
