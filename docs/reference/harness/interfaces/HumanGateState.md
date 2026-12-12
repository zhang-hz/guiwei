# Interface: HumanGateState

人工闸门状态；生产 Run 进入 `waiting_human` 时写入检查点。

## Remarks

`decisionId` 由上层 service 在决定事务中写入，作为 `model.continue` 幂等键的一部分；
Harness 只保存与回传，不自行决定。

## Properties

### decisionId

```ts
readonly decisionId: string | null;
```

决定 ID；未决定为 `null`。

***

### requestedAt

```ts
readonly requestedAt: string;
```

进入闸门时刻（UTC ISO-8601 字符串）。

***

### waitReason

```ts
readonly waitReason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

等待原因；写入 `runs.waiting_reason`。
