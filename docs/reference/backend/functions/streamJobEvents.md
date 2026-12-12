# Function: streamJobEvents()

```ts
function streamJobEvents(source: JobEventStreamSource, options: JobEventStreamOptions): AsyncGenerator<JobSseFrame, void, void>;
```

生成任务 SSE 帧流。

## Parameters

### source

[`JobEventStreamSource`](../interfaces/JobEventStreamSource.md)

事件与任务数据源。

### options

[`JobEventStreamOptions`](../interfaces/JobEventStreamOptions.md)

续传位置、中止信号与节流参数。

## Returns

`AsyncGenerator`\<[`JobSseFrame`](../type-aliases/JobSseFrame.md), `void`, `void`\>

## Yields

SSE 帧；终态事件之后生成器结束。
