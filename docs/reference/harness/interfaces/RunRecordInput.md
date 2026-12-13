# Interface: RunRecordInput

Run 创建记录；由 Host 的存储适配器落 `runs`。

## Properties

### capability

```ts
readonly capability: 
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "model.review"
  | "system.memory";
```

归属能力 ID；写入 `runs.capability`。

***

### createdAt

```ts
readonly createdAt: Date;
```

创建时刻（UTC）。

***

### inputSummary

```ts
readonly inputSummary: JsonValue;
```

Run 输入摘要（字段名/ID 计数等），不得包含照片字节或正文。

***

### kind

```ts
readonly kind: "runtime" | "production";
```

Run 类型：运行时或生产。

***

### profileId

```ts
readonly profileId: string;
```

Profile ID。

***

### profileVersion

```ts
readonly profileVersion: string;
```

Profile 版本；随 Run 固定。

***

### runId

```ts
readonly runId: string;
```

Run ID；由 Host 的 ID 生成器提供，保证全局唯一。

***

### status

```ts
readonly status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed";
```

初始状态：运行时为 `running`，生产为 `queued`。
