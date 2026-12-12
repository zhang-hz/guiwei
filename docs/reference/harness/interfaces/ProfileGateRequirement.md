# Interface: ProfileGateRequirement

人工闸门声明。

## Remarks

只声明「需要人决定」与按作用域区分的等待原因；具体决定由上层 service 注入
（家庭预览确认、部署级人工审批、抽检）。系统目录模型走部署级人工审批，家庭模型走预览确认。

## Properties

### waitReasonByScope

```ts
readonly waitReasonByScope: {
  family:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action";
  system:   | "family_preview"
     | "human_approval"
     | "sampling_review"
     | "model_action";
};
```

按 Run 作用域区分的闸门等待原因；与 `runs.waiting_reason` 同源。

#### family

```ts
readonly family: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

家庭作用域的等待原因，通常为 `family_preview`。

#### system

```ts
readonly system: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action";
```

系统作用域（系统目录模型）的等待原因，通常为 `human_approval`。
