# Type Alias: ClayCompileOutcome

```ts
type ClayCompileOutcome = 
  | {
  ok: true;
  result: ClayCompilePayload;
}
  | {
  issues: readonly ClayCompilerIssue[];
  ok: false;
  stage: "lint" | "eval" | "normalize" | "guards";
};
```

编译结果（失败显式返回，不抛异常以外的半成品）。
