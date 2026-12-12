# Interface: AuthThrottleFailureResult

一次失败记录的判定结果（供调用方与测试观察）。

## Properties

### locked

```ts
readonly locked: 
  | {
  retryAfterSeconds: number;
  scope: ThrottleScope;
}
  | null;
```

本次新产生的锁定；未产生锁定时 null。
