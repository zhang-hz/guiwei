# Interface: LabelRenderSchedulerOptions

执行器配置。

## Properties

### maxConcurrency?

```ts
readonly maxConcurrency?: number;
```

同时执行的任务上限（默认 2；同步 CPU 阶段串行时主要限制为不排队风暴）。

***

### queueLimit?

```ts
readonly queueLimit?: number;
```

排队上限（默认 64）；超过立即失败，避免请求堆积拖垮进程。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

单任务默认超时（毫秒，默认 5000；从入队开始计时）。
