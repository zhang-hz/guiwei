# Interface: OpsHostSubmitResult

提交结果。

## Properties

### requestId

```ts
readonly requestId: string;
```

内部 request id。

***

### state

```ts
readonly state: "queued" | "existing";
```

队列状态：新入队或幂等命中既有请求/结果。
