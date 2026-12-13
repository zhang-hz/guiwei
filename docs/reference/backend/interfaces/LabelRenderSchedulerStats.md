# Interface: LabelRenderSchedulerStats

执行统计。

## Properties

### active

```ts
readonly active: number;
```

正在执行的任务数。

***

### cancelled

```ts
readonly cancelled: number;
```

取消数。

***

### completed

```ts
readonly completed: number;
```

成功完成数。

***

### failed

```ts
readonly failed: number;
```

失败数（不含超时/取消）。

***

### queued

```ts
readonly queued: number;
```

排队中的任务数。

***

### queueRejected

```ts
readonly queueRejected: number;
```

排队超限拒绝数。

***

### timedOut

```ts
readonly timedOut: number;
```

超时数。
