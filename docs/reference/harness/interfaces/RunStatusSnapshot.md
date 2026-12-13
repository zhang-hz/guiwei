# Interface: RunStatusSnapshot

Run 状态快照；Harness 恢复执行前读取，判断是否允许续跑/取消。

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

归属能力 ID。

***

### kind

```ts
readonly kind: "runtime" | "production";
```

Run 类型。

***

### runId

```ts
readonly runId: string;
```

Run ID。

***

### status

```ts
readonly status: "canceled" | "queued" | "running" | "waiting_human" | "done" | "failed";
```

当前状态。
