# Function: mapNotificationDto()

```ts
function mapNotificationDto(
   row: NotificationRow, 
   jobTarget?: JobTargetProjectionRow, 
   occurrences?: number
): {
  body: string | null;
  createdAt: string;
  id: string;
  kind:   | "expired"
     | "system"
     | "expiring"
     | "inbox"
     | "low_stock"
     | "borrow_due"
     | "seasonal";
  readAt: string | null;
  state: "read" | "unread" | "dismissed" | "handled";
  target: {
     eventStatus?: string | null;
     id: string | null;
     jobType?: string | null;
     modelId?: string | null;
     objectName?: string | null;
     objectType?: string | null;
     occurrences?: number;
     runId?: string | null;
     type: string | null;
  };
  title: string;
};
```

行 → 共享 `Notification` DTO。

## Parameters

### row

[`NotificationRow`](../interfaces/NotificationRow.md)

通知行。

### jobTarget?

`JobTargetProjectionRow`

任务类通知的目标投影（缺省时任务字段回落 null）。

### occurrences?

`number`

同一对象的未读任务通知数（缺省时任务字段省略）。

## Returns

契约 `Notification`；任务通知携带 `runId`/`jobType`/`modelId`/`objectType`/`objectName`/
`eventStatus`/`occurrences`。

### body

```ts
body: string | null;
```

正文（可空）。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间（UTC）。

### id

```ts
id: string;
```

通知 id。

### kind

```ts
kind: 
  | "expired"
  | "system"
  | "expiring"
  | "inbox"
  | "low_stock"
  | "borrow_due"
  | "seasonal" = NotificationKind;
```

通知类型。

### readAt

```ts
readAt: string | null;
```

已读时间（UTC，可空）。

### state

```ts
state: "read" | "unread" | "dismissed" | "handled" = NotificationState;
```

通知状态。

### target

```ts
target: {
  eventStatus?: string | null;
  id: string | null;
  jobType?: string | null;
  modelId?: string | null;
  objectName?: string | null;
  objectType?: string | null;
  occurrences?: number;
  runId?: string | null;
  type: string | null;
};
```

关联对象（类型与 id 均可空）。

#### Remarks

任务类通知（`type='job'`）额外携带深链与聚合投影：`runId` 用于直达具体 Run
（`jobId ≠ runId`）；`jobType` 是真实任务类型（如 `clay.generate`），供客户端渲染任务文案
而不从标题猜测；`modelId`/`objectName` 提供“按对象聚合”所需的稳定对象身份与展示名。
非任务目标或关联行已被保留策略清理时，这些字段为 null 或省略。

#### target.eventStatus?

```ts
eventStatus?: string | null;
```

事件状态（任务通知：`done`/`dead`/`canceled`），供客户端显示最新状态而不解析标题。

#### target.id

```ts
id: string | null;
```

#### target.jobType?

```ts
jobType?: string | null;
```

真实任务类型（仅任务通知；如 `clay.generate`）。

#### target.modelId?

```ts
modelId?: string | null;
```

任务产出的对象 id（仅任务通知；模型类任务为模型 id）。

#### target.objectName?

```ts
objectName?: string | null;
```

对象展示名（仅任务通知；模型名；对象不存在时 null）。

#### target.objectType?

```ts
objectType?: string | null;
```

聚合对象类型（仅任务通知；模型类任务为 `model`，无对象时 null）。

#### target.occurrences?

```ts
occurrences?: number;
```

同一对象的未读任务通知数（按对象聚合的「×N」；无聚合时省略或 null）。

#### target.runId?

```ts
runId?: string | null;
```

生产 Run id（仅任务通知；无 Run 或已清理时 null/省略）。

#### target.type

```ts
type: string | null;
```

### title

```ts
title: string;
```

标题。
