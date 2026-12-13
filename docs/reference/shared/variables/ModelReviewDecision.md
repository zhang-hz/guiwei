# Variable: ModelReviewDecision

```ts
const ModelReviewDecision: ZodEnum<{
  approved: "approved";
  changes_requested: "changes_requested";
  rejected: "rejected";
}>;
```

模型审查结论；`model_reviews.decision`。`changes_requested` 不等于发布状态，条目退回 draft。
