# Variable: MODEL\_TARGET\_TERMINAL\_STATES

```ts
const MODEL_TARGET_TERMINAL_STATES: readonly ["done", "failed", "cancelled"];
```

可清理的终态 target 状态（`queued`/`running`/`review_pending` 为进行中，永不清理）。
