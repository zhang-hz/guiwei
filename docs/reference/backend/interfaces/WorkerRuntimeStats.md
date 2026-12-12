# Interface: WorkerRuntimeStats

Worker 运行统计。

## Properties

### failed

```ts
readonly failed: number;
```

失败/死信的任务数。

***

### processed

```ts
readonly processed: number;
```

成功完成的任务数。

***

### released

```ts
readonly released: number;
```

因停机/超时释放回队列的任务数。
