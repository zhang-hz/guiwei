# Variable: RunWaitReason

```ts
const RunWaitReason: ZodEnum<{
  family_preview: "family_preview";
  human_approval: "human_approval";
  model_action: "model_action";
  sampling_review: "sampling_review";
}>;
```

人工闸门等待原因；`GET /jobs/:id` 的 `waitingReason`。

`model_action` 表示模型 Run 等待用户在工作区内继续修订、重试检查或确认使用；
具体动作由 `model_workspaces.status` 区分，不使用 Run/Kind 推断。
