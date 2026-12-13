# Variable: AiDraftMode

```ts
const AiDraftMode: ZodEnum<{
  degraded: "degraded";
  disabled: "disabled";
  draft: "draft";
}>;
```

AI 草稿响应模式；`draft` 正常产草稿，`disabled`/`degraded` 仅保留向后兼容（运行时不再返回）。
