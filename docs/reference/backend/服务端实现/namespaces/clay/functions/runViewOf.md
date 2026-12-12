# Function: runViewOf()

```ts
function runViewOf(
   run: ModelRunRow, 
   modelId: string, 
   execution: ModelExecutionView | undefined
): {
  cancelRequested: boolean;
  createdAt: string;
  errorCode?: string;
  errorSummary?: string;
  evaluation?: Record<string, unknown>;
  finishedAt: string | null;
  id: string;
  modelId: string;
  previewRefs?: string[];
  stage?: string;
  startedAt: string | null;
  status: "queued" | "running" | "failed" | "succeeded" | "cancelled";
  targetId: string;
  waitingReason?: string;
};
```

组装 run 视图（可选合并内容链只读执行视图）。

## Parameters

### run

[`ModelRunRow`](../interfaces/ModelRunRow.md)

run 行。

### modelId

`string`

所属模型 id。

### execution

[`ModelExecutionView`](../interfaces/ModelExecutionView.md) \| `undefined`

内容链执行只读视图（端口不可用/未返回时为 undefined）。

## Returns

run DTO。

### cancelRequested

```ts
cancelRequested: boolean;
```

是否已请求取消（执行中）。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间。

### errorCode?

```ts
errorCode?: string;
```

失败分类码（脱敏）。

### errorSummary?

```ts
errorSummary?: string;
```

失败摘要（脱敏）。

### evaluation?

```ts
evaluation?: Record<string, unknown>;
```

评价证据摘要（内容链只读端口返回）。

### finishedAt

```ts
finishedAt: string | null;
```

结束时间。

### id

```ts
id: string = Id;
```

run id。

### modelId

```ts
modelId: string = Id;
```

所属模型 id。

### previewRefs?

```ts
previewRefs?: string[];
```

工作预览引用（内容链只读端口返回）。

### stage?

```ts
stage?: string;
```

内容链阶段（内容链定义，不解释内部结构）。

### startedAt

```ts
startedAt: string | null;
```

开始时间。

### status

```ts
status: "queued" | "running" | "failed" | "succeeded" | "cancelled" = ModelRunStatus;
```

run 状态。

### targetId

```ts
targetId: string = Id;
```

所属 target id。

### waitingReason?

```ts
waitingReason?: string;
```

等待原因（内容链定义）。
