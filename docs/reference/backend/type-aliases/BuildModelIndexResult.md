# Type Alias: BuildModelIndexResult

```ts
type BuildModelIndexResult = 
  | {
  ok: true;
  snapshot: ModelIndexSnapshot;
}
  | {
  modelCount: number;
  ok: false;
  reason: "model_index_overflow";
};
```

构建结果：成功返回快照，规模超限返回稳定失败（不静默截断）。
