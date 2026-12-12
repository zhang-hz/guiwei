# Interface: LabelRenderTaskOptions

单任务选项。

## Properties

### signal?

```ts
readonly signal?: AbortSignal;
```

请求取消信号（客户端断开）。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

覆盖默认超时（毫秒，从入队开始计时）。
