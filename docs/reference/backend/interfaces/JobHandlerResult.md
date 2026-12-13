# Interface: JobHandlerResult

handler 返回结果。

## Properties

### result?

```ts
readonly result?: Readonly<Record<string, unknown>>;
```

任务结果摘要；写入 `done` 事件并透出给 SSE/`GET /jobs/:id`。
