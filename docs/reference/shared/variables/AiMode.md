# Variable: AiMode

```ts
const AiMode: ZodEnum<{
  degraded: "degraded";
  disabled: "disabled";
  draft: "draft";
}> = AiDraftMode;
```

AI 草稿模式：`draft` 正常；`disabled`/`degraded` 仅向后兼容，运行时 AI 不再返回。
