# Interface: HumanGateDecision

人工闸门决定；由上层 service 校验权限与状态后注入 Harness。

## Properties

### actorId?

```ts
readonly actorId?: string;
```

决定人标识（家庭成员或 operator）；写审计，不进入模型 Prompt。

***

### decision

```ts
readonly decision: "approved" | "rejected" | "changes_requested";
```

决定：通过 / 拒绝 / 要求修订。

***

### decisionId

```ts
readonly decisionId: string;
```

决定 ID；幂等键的一部分。

***

### issues?

```ts
readonly issues?: JsonValue;
```

结构化问题列表；要求修订时回填模型上下文。

***

### notes?

```ts
readonly notes?: string;
```

结构化意见摘要；允许进入模型上下文，不得包含密钥。
