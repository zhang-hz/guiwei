# Variable: RENDER\_TASK\_TERMINAL\_STATES

```ts
const RENDER_TASK_TERMINAL_STATES: readonly ["validated", "expired", "server_fallback", "failed", "canceled"];
```

渲染任务终态集合（可被保留清理删除的状态）。

## Remarks

与 `0018_clay_render_client_leases.sql` 的 `state` CHECK 一致；`queued`/`claimed`/
`server_fallback` 中的 `claimed` 等非终态不在其中。
