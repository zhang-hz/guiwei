# Function: toAdminJobDto()

```ts
function toAdminJobDto(row: AdminJobRow): {
  attempts: number;
  cancelRequestedAt: string | null;
  createdAt: string;
  error:   | {
     code: string;
     message: string;
     stage: string | null;
   }
     | null;
  finishedAt: string | null;
  id: string;
  maxAttempts: number;
  message: string | null;
  progress: number;
  result: Record<string, unknown> | null;
  runId: string | null;
  runStatus:   | "done"
     | "queued"
     | "running"
     | "waiting_human"
     | "failed"
     | "canceled"
     | null;
  stage: string | null;
  status: "done" | "dead" | "queued" | "running" | "canceled";
  type:   | "media.thumbnail"
     | "media.gc"
     | "model.generate"
     | "model.render"
     | "model.review"
     | "model.publish"
     | "model.continue"
     | "model.batch"
     | "clay.generate"
     | "clay.render"
     | "clay.review"
     | "clay.publish"
     | "clay.continue"
     | "clay.recompile"
     | "clay.batch"
     | "search.index.item"
     | "search.reindex.family"
     | "ai.storage_advice"
     | "ai.memory.aggregate"
     | "export.family"
     | "notify.reminder.scan"
     | "ops.cleanup";
  updatedAt: string;
  waitingHuman: boolean;
  waitingReason:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action"
     | null;
};
```

行 → 共享 `Job` DTO。

## Parameters

### row

[`AdminJobRow`](../interfaces/AdminJobRow.md)

## Returns

### attempts

```ts
attempts: number;
```

已尝试次数。

### cancelRequestedAt

```ts
cancelRequestedAt: string | null;
```

取消请求时间（UTC，可空；Worker 在检查点消费）。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间（UTC）。

### error

```ts
error: 
  | {
  code: string;
  message: string;
  stage: string | null;
}
  | null;
```

失败信息（可空）。

#### Union Members

##### Type Literal

```ts
{
  code: string;
  message: string;
  stage: string | null;
}
```

##### code

```ts
code: string;
```

稳定错误码。

##### message

```ts
message: string;
```

可读原因。

##### stage

```ts
stage: string | null;
```

失败阶段（可空）。

***

`null`

### finishedAt

```ts
finishedAt: string | null;
```

结束时间（UTC，可空）。

### id

```ts
id: string;
```

任务 id。

### maxAttempts

```ts
maxAttempts: number;
```

最大尝试次数。

### message

```ts
message: string | null;
```

展示文案（可空）。

### progress

```ts
progress: number;
```

进度百分比 0–100。

### result

```ts
result: Record<string, unknown> | null;
```

任务结果摘要（结构由任务类型决定，可空）。

### runId

```ts
runId: string | null;
```

关联 Run id（runtime Run 无 job；可空）。

### runStatus

```ts
runStatus: 
  | "done"
  | "queued"
  | "running"
  | "waiting_human"
  | "failed"
  | "canceled"
  | null;
```

Run 状态（可空；闸门态下区分等待/继续）。

### stage

```ts
stage: string | null;
```

展示阶段（不参与状态判定，可空）。

### status

```ts
status: "done" | "dead" | "queued" | "running" | "canceled" = JobStatus;
```

任务状态。

### type

```ts
type: 
  | "media.thumbnail"
  | "media.gc"
  | "model.generate"
  | "model.render"
  | "model.review"
  | "model.publish"
  | "model.continue"
  | "model.batch"
  | "clay.generate"
  | "clay.render"
  | "clay.review"
  | "clay.publish"
  | "clay.continue"
  | "clay.recompile"
  | "clay.batch"
  | "search.index.item"
  | "search.reindex.family"
  | "ai.storage_advice"
  | "ai.memory.aggregate"
  | "export.family"
  | "notify.reminder.scan"
  | "ops.cleanup" = JobType;
```

任务类型。

### updatedAt

```ts
updatedAt: string = Timestamp;
```

更新时间（UTC）。

### waitingHuman

```ts
waitingHuman: boolean;
```

是否处于人工闸门等待（前端据此显示闸门操作）。

### waitingReason

```ts
waitingReason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action"
  | null;
```

人工闸门等待原因（可空）。
