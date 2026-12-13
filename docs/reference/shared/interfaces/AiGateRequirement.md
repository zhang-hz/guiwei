# Interface: AiGateRequirement

人工闸门声明：按 Run 作用域区分等待原因（与 `runs.waiting_reason` 同源）。

## Properties

### family

```ts
readonly family: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

家庭作用域的等待原因。

***

### system

```ts
readonly system: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

系统作用域（系统目录模型）的等待原因。
