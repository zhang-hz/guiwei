# Class: JobCanceledSignal

Worker 检查点检测到取消请求时抛出的内部信号。

## Remarks

不映射为 HTTP 错误；由 WorkerRuntime 捕获后把任务置 `canceled`。

## Extends

- `Error`

## Constructors

### Constructor

```ts
new JobCanceledSignal(jobId: string): JobCanceledSignal;
```

#### Parameters

##### jobId

`string`

被取消的任务 ID。

#### Returns

`JobCanceledSignal`

#### Overrides

`Error.constructor`

## Properties

### code

```ts
readonly code: "JOB_CANCELED_SIGNAL" = 'JOB_CANCELED_SIGNAL';
```

内部标识，便于 Worker 分类处理。

***

### jobId

```ts
readonly jobId: string;
```

被取消的任务 ID。
