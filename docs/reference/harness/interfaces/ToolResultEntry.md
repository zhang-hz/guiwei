# Interface: ToolResultEntry

单条工具结果记录。

## Properties

### artifact

```ts
readonly artifact: ArtifactRef | null;
```

artifact 引用；失败或未落库为 `null`。

***

### attempts

```ts
readonly attempts: number;
```

实际尝试次数。

***

### callId

```ts
readonly callId: string;
```

工具调用稳定 ID；与 `ToolExecutionContext.callId` 一致。

***

### content

```ts
readonly content: string;
```

已按工具 retention 剪枝的模型可见 content；失败时为结构化错误 JSON。

***

### durationMs

```ts
readonly durationMs: number;
```

执行耗时，毫秒；含重试。

***

### ok

```ts
readonly ok: boolean;
```

是否成功；失败记录不产生 artifact，但保留结构化错误摘要。

***

### omittedChars

```ts
readonly omittedChars: number;
```

content 相对完整结果被省略的字符数；未剪枝为 0。

***

### recordedAt

```ts
readonly recordedAt: Date;
```

记录时刻（UTC）。

***

### toolName

```ts
readonly toolName: string;
```

工具名。
