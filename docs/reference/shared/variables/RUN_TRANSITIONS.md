# Variable: RUN\_TRANSITIONS

```ts
const RUN_TRANSITIONS: TransitionMap<RunStatus>;
```

Run 迁移：`queued → canceled` 仅用于生产 Run（排队期任务被取消，直接终态且不写 `run_steps`，ADR-152）；
人工闸门只在 `waiting_human` 与 `running` 之间往返；
`runtime` Run 不进入 `queued`/`waiting_human`（只允许 `running → done | failed | canceled`，由 service 校验）。
