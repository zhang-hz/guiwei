# Interface: ResolveHumanGateInput

人工闸门决定。

## Properties

### decision

```ts
readonly decision: "approved" | "rejected" | "changes_requested";
```

审查结论。

***

### needsContinue

```ts
readonly needsContinue: boolean;
```

是否继续 AI 修订（true 时 Run 回到 running 并需要入队 `model.continue`）。

***

### notes?

```ts
readonly notes?: string;
```

决定说明/结构化意见。
