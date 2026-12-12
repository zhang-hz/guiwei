# Type Alias: LoopOutcome

```ts
type LoopOutcome = 
  | {
  kind: "done";
  output: JsonValue | null;
  outputText: string | null;
}
  | {
  failure: RunFailure;
  kind: "failed";
}
  | {
  kind: "canceled";
}
  | {
  gate: HumanGateState;
  kind: "waiting_human";
}
  | {
  kind: "paused";
};
```

循环结果；由 RunEngine 转换为 Run 状态与存储更新。
