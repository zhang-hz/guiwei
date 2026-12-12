# Function: resolveGateWaitReason()

```ts
function resolveGateWaitReason(gate: 
  | ProfileGateRequirement
  | null, scopeKind: "system" | "family"): 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action"
  | null;
```

按 Run 作用域解析人工闸门等待原因。

## Parameters

### gate

  \| [`ProfileGateRequirement`](../interfaces/ProfileGateRequirement.md)
  \| `null`

Profile 声明的人工闸门；`null` 表示无需闸门。

### scopeKind

`"system"` \| `"family"`

Run 作用域类型。

## Returns

  \| `"family_preview"`
  \| `"human_approval"`
  \| `"sampling_review"`
  \| `"model_action"`
  \| `null`

等待原因；无需闸门时返回 `null`。
