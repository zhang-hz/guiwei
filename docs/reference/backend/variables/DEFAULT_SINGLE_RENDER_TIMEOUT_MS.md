# Variable: DEFAULT\_SINGLE\_RENDER\_TIMEOUT\_MS

```ts
const DEFAULT_SINGLE_RENDER_TIMEOUT_MS: 5000 = DEFAULT_TASK_TIMEOUT_MS;
```

单件渲染默认超时（ms，从入队开始；设计单张 p95 ≤1s，超时取 5s 容忍负载）。
