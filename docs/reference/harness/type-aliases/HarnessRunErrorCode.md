# Type Alias: HarnessRunErrorCode

```ts
type HarnessRunErrorCode = 
  | "run_not_found"
  | "checkpoint_missing"
  | "run_terminal"
  | "run_not_waiting_human"
  | "profile_host_mismatch"
  | "invalid_request";
```

Harness 运行期错误（调用方用错 API 或状态不允许），不进入对外响应。
