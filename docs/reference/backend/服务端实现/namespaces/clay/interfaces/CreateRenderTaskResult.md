# Interface: CreateRenderTaskResult

创建任务结果。

## Properties

### replayed

```ts
readonly replayed: boolean;
```

是否命中既有活跃任务（幂等重放）。

***

### task

```ts
readonly task: ClayRenderTaskRow | null;
```

任务行；null 表示灰度关闭/无在线客户端（调用方走服务端兜底）。
