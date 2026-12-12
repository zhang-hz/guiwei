# Interface: JobRetryPolicyResult

通用任务重试判定结果。

## Properties

### allowed

```ts
readonly allowed: boolean;
```

是否允许 `dead → queued` 重试。

***

### reason

```ts
readonly reason: "JOB_NOT_DEAD" | "RUN_TERMINAL" | null;
```

不允许时的稳定原因码。
