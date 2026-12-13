# Variable: BatchPreflightStatus

```ts
const BatchPreflightStatus: ZodEnum<{
  needsAdjust: "needsAdjust";
  printable: "printable";
  skipped: "skipped";
}>;
```

批量预检状态：`skipped` 优先于 `needsAdjust`，`needsAdjust` 优先于 `printable`。
