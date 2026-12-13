# Variable: RunKind

```ts
const RunKind: ZodEnum<{
  production: "production";
  runtime: "runtime";
}>;
```

AI 运行类型；`runs.kind`。runtime Run 只有执行状态，不写 `run_steps`、不进入人工闸门。
