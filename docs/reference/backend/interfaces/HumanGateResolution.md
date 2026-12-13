# Interface: HumanGateResolution

人工闸门决定后的迁移计划。

## Properties

### nextStatus

```ts
readonly nextStatus: "done" | "queued" | "running" | "waiting_human" | "failed" | "canceled";
```

决策后的 Run 状态。

***

### requiresContinueJob

```ts
readonly requiresContinueJob: boolean;
```

是否需要调用方同事务入队 `model.continue` 任务。
