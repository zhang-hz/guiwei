# Interface: RequestHumanGateInput

请求人工闸门参数。

## Properties

### checkpoint?

```ts
readonly checkpoint?: Readonly<Record<string, unknown>>;
```

检查点（恢复继续执行所需的上下文）。

***

### data?

```ts
readonly data?: Readonly<Record<string, unknown>>;
```

附加在 human 步骤中的数据。

***

### reason

```ts
readonly reason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

等待原因；决定前端展示的闸门类型。
