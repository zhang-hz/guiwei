# Variable: ModelRunCommandResponse

```ts
const ModelRunCommandResponse: ZodObject<{
  runId: ZodUUID;
  status: ZodLiteral<"running">;
}, $strict>;
```

运行命令受理响应（continue/check：202 + 运行 id 与 running 状态）。
