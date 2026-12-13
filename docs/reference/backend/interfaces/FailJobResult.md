# Interface: FailJobResult

失败结算结果。

## Properties

### outcome

```ts
readonly outcome: "retried" | "dead";
```

重试排队或进入死信。

***

### retryAt

```ts
readonly retryAt: Date | undefined;
```

下次执行时间（retried 时存在）。
